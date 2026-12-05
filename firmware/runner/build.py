"""Lab-side build of a buyer's repair (milestone 4, D-P1-010 / D-P1-011).

    python firmware/runner/bench.py build --base <commit> --diff <file.patch>

The buyer sends a diff against the pinned example-repo commit, never a binary. The lab checks
the diff against the controlled-repair policy, applies it in one warm workspace, builds with
ESP-IDF, checks the image and records its digest in state/admitted.json so `run` will flash it.

Record statuses:
  ADMITTED     built and admitted; imageSha256 + imagePath given. Stored, re-emitted on retry.
  REJECTED     the diff's fault (policy, does not apply, compile error, bad image).
  UNAVAILABLE  the lab's fault or transient (busy, timeout, toolchain, internal). Retry later.

Controlled-repair policy (an allowlist, because a C preprocessor can rebuild any banned word from
comments, digraphs or line splices): added lines are tokenised and may contain no preprocessor
(`#`, `%:`), trigraphs, block comments, or backslashes outside string literals. Every identifier
must appear in the pinned base file, be on SAFE_WORDS, follow `.`/`->` (a member of an existing
struct), or be a short new local name with no underscore or capitals (every ESP-IDF, ROM, NimBLE
and register API has one or the other). Integer literals are capped so raw addresses can't be
written. Residual risk inside ble_adv.c is accepted for a one-session demo (M4 plan §5 c).
"""

from __future__ import annotations

import hashlib
import json
import os
import pathlib
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import traceback

import filelock

ALLOWED_FILE = "main/ble_adv.c"
MAX_CHANGED_LINES = 40
MAX_DIFF_BYTES = 64 * 1024
MAX_LITERAL = 0xFFFF
BUILD_TIMEOUT_S = 180
EXCERPT_LINES = 15
POLICY_VERSION = 2  # part of the cache key: a policy change never replays an old verdict

SAFE_WORDS = frozenset("""
    const char int unsigned signed short long void struct static sizeof if else return for while do break
    continue switch case default bool true false NULL size_t uint8_t uint16_t int8_t int16_t
    strlen memcpy memset strncpy snprintf
""".split())
DENIED_WORDS = frozenset("""
    asm volatile goto register extern inline restrict typeof alignas alignof noreturn auto main
    gnu clang weakref alias section constructor destructor naked used weak noinline visibility cleanup ifunc
""".split())
NEW_LOCAL = re.compile(r"[a-z][a-z0-9]{0,15}")

_TOKEN = re.compile(r"""
    (?P<space>[ \t]+)
  | (?P<comment>//.*)
  | (?P<string>"(?:[^"\\\n]|\\.)*")
  | (?P<char>'(?:[^'\\\n]|\\.)+')
  | (?P<forbidden>\#|%:|/\*|\*/|\\|<:|:>|<%|%>|::)
  | (?P<number>\.?[0-9](?:[eEpP][+-]|[0-9A-Za-z_.])*)
  | (?P<ident>[A-Za-z_][A-Za-z0-9_]*)
  | (?P<punct>->|\+\+|--|<<=?|>>=?|[<>=!&|^+\-*/%]=|&&|\|\||[{}\[\]();,.?:~!<>=&|^+\-*/%])
""", re.X)
_HUNK = re.compile(r"@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@")
_INDEX = re.compile(r"index [0-9a-f]{7,64}\.\.[0-9a-f]{7,64}(?: 100644)?")
_BAD_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\x85  ]")
# One character or one escape: a multi-character constant like '\x60\x00\x80\x00' is a 32-bit literal.
_ONE_CHAR = re.compile(r"'(?:[^'\\]|\\[ntr0abfv\\'\"?]|\\x[0-9a-fA-F]{1,2}|\\[0-7]{1,3})'")


def tokens(line: str) -> list[tuple[str, str]] | str:
    """(kind, text) pairs for one line of C, or the reason it can't be read safely."""
    out, pos = [], 0
    while pos < len(line):
        m = _TOKEN.match(line, pos)
        if not m:
            return f"{line[pos:pos + 12]!r} is not allowed in a controlled repair"
        kind = m.lastgroup
        if kind == "forbidden":  # preprocessor, digraph #, block comment or line splice
            return f"{m.group()} is not allowed in a controlled repair"
        if kind not in ("space", "comment"):
            out.append((kind, m.group()))
        pos = m.end()
    return out


def base_words(source: str) -> set[str]:
    """Identifiers in the base file's code (comments and strings skipped)."""
    code = re.sub(r"/\*.*?\*/", " ", source, flags=re.S)
    words = set()
    for line in code.splitlines():
        line = re.sub(r"^\s*#.*", "", line)  # directives: header names are not vocabulary
        toks = tokens(line)
        if isinstance(toks, list):
            words.update(t for k, t in toks if k == "ident")
    return words


def check_added(code: str, vocabulary: set[str]) -> str | None:
    if "??" in code:
        return "?? (trigraph) is not allowed in a controlled repair"
    if re.search(r"\\\s*$", code):  # even inside a // comment, it would splice in the next line
        return "a backslash at the end of a line is not allowed in a controlled repair"
    toks = tokens(code)
    if isinstance(toks, str):
        return toks
    prev = None
    for kind, text in toks:
        if text == "[" and prev == "[":  # [[attribute]] can name any symbol from a string
            return "[[ (attribute) is not allowed in a controlled repair"
        if kind == "char" and not _ONE_CHAR.fullmatch(text):
            return f"character constant {text} is not allowed in a controlled repair (one character only)"
        if kind == "ident":
            member = prev in (".", "->")
            if text in DENIED_WORDS or not (member or text in vocabulary or text in SAFE_WORDS
                                             or NEW_LOCAL.fullmatch(text)):
                return f"identifier {text} is not allowed in a controlled repair"
        elif kind == "number":
            # Integers only (a float could be cast to a big integer), each at most MAX_LITERAL.
            m = re.fullmatch(r"(?:0[xX]([0-9a-fA-F]+)|([0-9]+))[uUlL]{0,3}", text)
            value = MAX_LITERAL + 1 if not m else int(m.group(1), 16) if m.group(1) else int(m.group(2))
            if value > MAX_LITERAL:
                return f"literal {text} is not allowed in a controlled repair (max {MAX_LITERAL:#x})"
        prev = text
    return None


def check_diff(text: str, base_source: str, allowed: str = ALLOWED_FILE) -> str | None:
    """None if the diff is a controlled repair, else the reason it is not. Empty diff = the base."""
    if len(text.encode("utf-8")) > MAX_DIFF_BYTES:
        return f"diff is larger than {MAX_DIFF_BYTES} bytes"
    if "\r" in text:
        return "CRLF line endings are not accepted; send the diff with LF line endings"
    if m := _BAD_CHARS.search(text):
        return f"control character {m.group()!r} is not allowed in a diff"
    vocabulary = base_words(base_source)
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    changed, i, hunks = 0, 0, 0
    while i < len(lines):
        line = lines[i]
        if line in (f"diff --git a/{allowed} b/{allowed}", f"--- a/{allowed}",
                    f"+++ b/{allowed}", "\\ No newline at end of file") or _INDEX.fullmatch(line):
            pass
        elif line.startswith(("diff --git ", "--- ", "+++ ")):
            touched = line.split(" b/", 1)[-1] if line.startswith("diff --git ") else line[4:]
            touched = touched[2:] if touched.startswith(("a/", "b/")) else touched
            return f"only {allowed} may change (diff touches {touched})"
        elif m := _HUNK.match(line):
            hunks += 1
            old_left, new_left = int(m.group(1) or 1), int(m.group(2) or 1)
            while old_left > 0 or new_left > 0:
                i += 1
                if i >= len(lines):
                    return "unified diff hunk is truncated"
                body = lines[i]
                tag = body[:1]
                if body.startswith("\\"):
                    continue
                if tag == " " or body == "":
                    old_left, new_left = old_left - 1, new_left - 1
                elif tag == "-":
                    old_left, changed = old_left - 1, changed + 1
                elif tag == "+":
                    new_left, changed = new_left - 1, changed + 1
                    if reason := check_added(body[1:], vocabulary):
                        return reason
                else:
                    return "unified diff hunk is malformed"
        else:
            return f"line not allowed in a controlled repair diff: {line[:60]!r} (send a plain unified diff)"
        i += 1
    if text.strip() and hunks == 0:
        return "not a unified diff (no @@ hunks)"
    if changed > MAX_CHANGED_LINES:
        return f"{changed} changed lines; at most {MAX_CHANGED_LINES} are allowed"
    return None


def parse_export(output: str, base_env: dict) -> dict:
    """Environment from `idf_tools.py export --format key-value` (PATH ends in %PATH% or $PATH)."""
    env = {k: v for k, v in base_env.items() if k != "MSYSTEM"}  # idf_tools refuses MSys/Mingw
    for line in output.splitlines():
        if "=" not in line:
            continue  # a bare name means "unset", only used when deactivating
        key, value = line.split("=", 1)
        if key == "PATH":
            value = value.replace("%PATH%", base_env.get("PATH", "")).replace("$PATH", base_env.get("PATH", ""))
        env[key] = value
    return env


def idf_compile(workspace: pathlib.Path, idf_path: str, timeout: int = BUILD_TIMEOUT_S) -> tuple[int | None, str]:
    """Run `idf.py build` in the workspace with the ESP-IDF environment. Code None means timed out."""
    base = dict(os.environ, IDF_PATH=idf_path)
    base.pop("MSYSTEM", None)
    tools = pathlib.Path(idf_path, "tools")
    exp = subprocess.run([sys.executable, str(tools / "idf_tools.py"), "export", "--format", "key-value"],
                         env=base, capture_output=True, text=True, timeout=60)
    if exp.returncode != 0:
        raise RuntimeError(f"idf_tools export failed: {(exp.stderr or exp.stdout).strip()[-300:]}")
    windows = os.name == "nt"
    proc = subprocess.Popen([sys.executable, str(tools / "idf.py"), "-C", str(workspace), "build"],
                            env=parse_export(exp.stdout, base), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, start_new_session=not windows,
                            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if windows else 0)
    try:
        out, _ = proc.communicate(timeout=timeout)
        return proc.returncode, out
    except subprocess.TimeoutExpired:
        # Kill ninja and the compilers too, so nothing writes into build/ after the lock is released.
        if windows:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
        out, _ = proc.communicate()
        return None, out or ""


def _excerpt(log: str, workspace: pathlib.Path) -> str:
    for p in {str(workspace), str(workspace).replace("\\", "/"), str(workspace.resolve()),
              str(workspace.resolve()).replace("\\", "/")}:
        log = log.replace(p, "/IDF_PROJECT")
    lines = log.splitlines()
    errors = [ln for ln in lines if re.search(r"\berror\b", ln, re.I)]
    return "\n".join((errors or lines)[-EXCERPT_LINES:])[-2000:]


def _git(workspace: pathlib.Path, *args, stdin: bytes | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(workspace), *args], input=stdin, capture_output=True)


def write_json(path: pathlib.Path, obj: dict) -> None:
    """Atomic: readers never see half a file, and concurrent writers never share a temp file."""
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(json.dumps(obj, separators=(",", ":")) + "\n")
    os.replace(tmp, path)


def build(base: str, diff: bytes, *, state_dir: pathlib.Path, pinned: str | None, workspace: pathlib.Path,
          compile_fn, check_image, project_dir: str = "") -> dict:
    """Return one build record. check_image(path) -> sha256 or raises (bench.Rejected).

    project_dir is the ESP-IDF project inside the repo (e.g. firmware/example); "" is the repo root.
    """
    rec = {"version": 1, "command": "build", "base": base, "diffSha256": hashlib.sha256(diff).hexdigest()}

    def answer(status: str, code: str | None = None, detail: str = "", **extra) -> dict:
        out = dict(rec, status=status, **extra)
        if code:
            out["reason"] = {"code": code, "detail": detail}
        return out

    try:
        return _build(base, diff, rec, answer, state_dir, pinned, workspace, compile_fn, check_image, project_dir)
    except Exception:  # a lab fault never reaches the buyer as a traceback or as their diff's fault
        traceback.print_exc()
        return answer("UNAVAILABLE", "LAB_INTERNAL", "The lab hit an internal error; nothing was admitted.")


def _build(base, diff, rec, answer, state_dir, pinned, workspace, compile_fn, check_image, project_dir) -> dict:
    sub = project_dir.strip("/")
    allowed = f"{sub}/{ALLOWED_FILE}" if sub else ALLOWED_FILE
    project = workspace / sub
    if not pinned or not (workspace / ".git").exists():
        return answer("UNAVAILABLE", "LAB_NOT_CONFIGURED", "The lab has no example repo checked out to build from.")
    if base != pinned:
        return answer("REJECTED", "BASE_NOT_PINNED", f"Build against the lab's pinned base commit {pinned}.")
    out_dir = state_dir / "builds" / f"p{POLICY_VERSION}-{base[:12]}-{rec['diffSha256']}"
    if replay := _replay(out_dir, state_dir):
        return replay
    shown = _git(workspace, "show", f"{base}:{allowed}")
    if shown.returncode != 0:
        return answer("UNAVAILABLE", "LAB_NOT_CONFIGURED", f"The pinned base has no {allowed}.")
    try:
        text = diff.decode("utf-8")
    except UnicodeDecodeError:
        text = None
    reason = "diff is not UTF-8 text" if text is None else check_diff(text, shown.stdout.decode("utf-8"), allowed)
    if reason:  # free to recompute, so not stored: a flood of bad diffs cannot fill the disk
        return answer("REJECTED", "DIFF_POLICY", reason)
    try:
        lock = filelock.FileLock(str(state_dir / "build.lock"), timeout=0)
        lock.acquire()
    except filelock.Timeout:
        return answer("UNAVAILABLE", "BUILD_BUSY", "Another build is running; retry shortly.")
    try:
        if replay := _replay(out_dir, state_dir):
            return replay
        # A new pinned base may change sdkconfig.defaults, and an existing sdkconfig would win over it.
        marker = state_dir / "build-work.base"
        if (_read(marker) or "").strip() != base:
            (project / "sdkconfig").unlink(missing_ok=True)
            shutil.rmtree(project / "build", ignore_errors=True)
            marker.write_text(base + "\n", encoding="utf-8")
        # Back to the exact base; keep the build directory, downloaded components (pinned by the
        # committed dependencies.lock) and the sdkconfig generated from the
        # unchangeable sdkconfig.defaults, so a rebuild is incremental.
        for args in (("checkout", "-q", "--force", "--detach", base), ("clean", "-q", "-fdx", "-e", "build/", "-e", "sdkconfig",
                                                                   "-e", "managed_components/")):
            proc = _git(workspace, *args)
            if proc.returncode != 0:
                return answer("UNAVAILABLE", "LAB_NOT_CONFIGURED",
                              f"git {args[0]} failed: {proc.stderr.decode('utf-8', 'replace').strip()[-300:]}")
        if diff.strip():
            proc = _git(workspace, "apply", "--check", "-", stdin=diff)
            if proc.returncode != 0:
                return _store(out_dir, diff, "", answer("REJECTED", "DIFF_DOES_NOT_APPLY",
                                                        proc.stderr.decode("utf-8", "replace").strip()[-500:]))
            _git(workspace, "apply", "-", stdin=diff).check_returncode()
            # Second line of defence behind check_diff: ask git what actually changed.
            status = _git(workspace, "status", "--porcelain=v1", "-z", "--untracked-files=all")
            touched = sorted(e[3:] for e in status.stdout.decode("utf-8", "replace").split("\0") if e)
            if status.returncode != 0 or touched not in ([], [allowed]):
                return answer("REJECTED", "DIFF_POLICY", f"only {allowed} may change "
                                                         f"(diff touched {', '.join(touched)})")
        try:
            code, log = compile_fn(project)
        except Exception as exc:  # toolchain missing or broken: the lab's fault, not the diff's
            return answer("UNAVAILABLE", "BUILD_ENV", f"{type(exc).__name__}: {str(exc)[-300:]}")
        if code is None:
            return answer("UNAVAILABLE", "BUILD_TIMEOUT", "The lab build timed out; nothing was admitted.")
        if code != 0:
            return _store(out_dir, diff, log, answer("REJECTED", "COMPILE_ERROR", _excerpt(log, workspace)))
        desc = json.loads((project / "build" / "project_description.json").read_text(encoding="utf-8"))
        out_dir.mkdir(parents=True, exist_ok=True)
        image = out_dir / "app.bin"
        shutil.copyfile(project / "build" / desc["app_bin"], image)
        try:
            sha = check_image(image)
        except Exception as exc:  # bench.Rejected or anything else: the image is not flashable
            image.unlink()
            return _store(out_dir, diff, log, answer("REJECTED", "IMAGE_INVALID", str(exc)[-500:]))
        admitted_path = state_dir / "admitted.json"
        # A corrupt list raises here (LAB_INTERNAL) rather than being overwritten and losing admissions.
        admitted = json.loads(admitted_path.read_text(encoding="utf-8")) if admitted_path.exists() else {}
        admitted[sha] = {"label": "lab build of a controlled repair", "file": str(image), "base": base,
                         "diffSha256": rec["diffSha256"]}
        write_json(admitted_path, admitted)
        return _store(out_dir, diff, log, answer("ADMITTED", imageSha256=sha, imagePath=str(image)))
    finally:
        lock.release()


def _replay(out_dir: pathlib.Path, state_dir: pathlib.Path) -> dict | None:
    """The stored record, unless it is ADMITTED but its image or admission has since been lost."""
    stored = out_dir / "result.json"
    if not stored.is_file():
        return None
    rec = json.loads(stored.read_text(encoding="utf-8"))
    if rec["status"] == "ADMITTED":
        admitted_path = state_dir / "admitted.json"
        admitted = json.loads(admitted_path.read_text(encoding="utf-8")) if admitted_path.is_file() else {}
        image = pathlib.Path(rec["imagePath"])
        if rec["imageSha256"] not in admitted or not image.is_file() or \
                hashlib.sha256(image.read_bytes()).hexdigest() != rec["imageSha256"]:
            return None
    return rec


def _store(out_dir: pathlib.Path, diff: bytes, log: str, rec: dict) -> dict:
    """Keep the diff and log as evidence; the record makes a retry answer without rebuilding."""
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "diff.patch").write_bytes(diff)
    if log:
        (out_dir / "build.log").write_text(log, encoding="utf-8")
    write_json(out_dir / "result.json", rec)
    return rec


def count(state_dir: pathlib.Path, since_epoch: float) -> dict:
    """Jobs that flashed Board A, claimed at or after `since` (request.json mtime)."""
    found = []
    root = state_dir / "jobs"
    for d in root.iterdir() if root.is_dir() else []:
        try:
            claimed = (d / "request.json").stat().st_mtime
        except OSError:
            continue
        if claimed < since_epoch:
            continue
        phases = _read(d / "phases.log") or ""
        result = _load(d / "result.json")
        if "FLASHED" in phases.split() or result.get("flashedSha256"):
            found.append((claimed, {"jobId": d.name, "imageSha256": _load(d / "request.json").get("imageSha256"),
                                    "outcome": result.get("outcome")}))
    jobs = [j for _, j in sorted(found, key=lambda x: (x[0], x[1]["jobId"]))]
    return {"version": 1, "command": "count", "count": len(jobs), "jobs": jobs}


def _read(path: pathlib.Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, ValueError):  # missing, or torn / not UTF-8
        return None


def _load(path: pathlib.Path) -> dict:
    """A record being written right now (or torn by a crash) reads as empty, never as an error."""
    try:
        obj = json.loads(_read(path) or "{}")
    except ValueError:
        return {}
    return obj if isinstance(obj, dict) else {}
