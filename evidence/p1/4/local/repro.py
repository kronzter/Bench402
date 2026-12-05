"""M4 step 2 reproducibility proof: four builds of firmware/example must give one SHA-256.

A, B: clean builds in two different directories.
C:    a git repo with an uncommitted change (git describe would say -dirty).
A2:   an incremental rebuild of A after ble_adv.c is edited and reverted.
Uses the runner's own build.idf_compile (the path `bench.py build` takes).
"""
import hashlib
import json
import pathlib
import shutil
import subprocess
import sys
import time

REPO = pathlib.Path(sys.argv[1])
SCRATCH = pathlib.Path(sys.argv[2])
IDF = sys.argv[3]
sys.path.insert(0, str(REPO / "firmware" / "runner"))
import build  # noqa: E402


def copy(name: str) -> pathlib.Path:
    root = SCRATCH / name / "firmware"
    if root.parent.exists():
        shutil.rmtree(root.parent)
    shutil.copytree(REPO / "firmware" / "example", root / "example",
                    ignore=shutil.ignore_patterns("build", "sdkconfig", "sdkconfig.old"))
    shutil.copytree(REPO / "firmware" / "components", root / "components")
    return root / "example"


def run(label: str, project: pathlib.Path) -> dict:
    t = time.monotonic()
    code, log = build.idf_compile(project, IDF, timeout=900)
    secs = round(time.monotonic() - t, 1)
    (SCRATCH / f"{label}.log").write_text(log or "", encoding="utf-8")
    if code != 0:
        return {"label": label, "dir": str(project), "code": code, "seconds": secs}
    desc = json.loads((project / "build" / "project_description.json").read_text(encoding="utf-8"))
    image = project / "build" / desc["app_bin"]
    return {"label": label, "dir": str(project), "code": code, "seconds": secs, "app_bin": desc["app_bin"],
            "bytes": image.stat().st_size, "sha256": hashlib.sha256(image.read_bytes()).hexdigest()}


results = []
a = copy("A")
results.append(run("A-clean", a))
results.append(run("B-clean", copy("B-other-dir")))
c = copy("C")
git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
subprocess.run(git + ["init", "-q"], cwd=c.parent.parent, check=True)
subprocess.run(git + ["add", "."], cwd=c.parent.parent, check=True)
subprocess.run(git + ["commit", "-qm", "base"], cwd=c.parent.parent, check=True)
with (c / "README.md").open("a", encoding="utf-8") as f:
    f.write("\nlocal edit, not committed\n")
describe = subprocess.run(["git", "describe", "--always", "--dirty"], cwd=c, capture_output=True, text=True)
results.append(dict(run("C-dirty-git", c), gitDescribe=describe.stdout.strip()))
src = a / "main" / "ble_adv.c"
original = src.read_bytes()
src.write_bytes(original + b"\n/* temporary edit */\n")
results.append(run("A2-after-edit", a))  # different source: digest expected to differ
src.write_bytes(original)
results.append(run("A3-incremental-revert", a))
print(json.dumps(results, indent=1))
