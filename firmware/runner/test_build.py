"""Tests for `bench.py build` and `bench.py count` (milestone 4; no boards, no compiler).

    python -m unittest discover -s firmware/runner -v

The build workspace is a real temporary git repo; the compiler and the image check are fakes.
"""

import hashlib
import io
import json
import os
import pathlib
import subprocess
import tempfile
import unittest

import filelock

import bench
import build

BUGGY_C = """#include "ble_adv.h"

void adv_set_name(const char *name);
void adv_nop(int i);

void advertise(void)
{
    adv_set_flags();
    adv_start();
}
"""


def diff_for(old: str, new: str, path: str = "main/ble_adv.c") -> str:
    """The diff `git diff` prints after editing a committed file: the real syntax an agent would send."""
    with tempfile.TemporaryDirectory() as d:
        f = pathlib.Path(d, path)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(old, encoding="utf-8", newline="\n")
        git(d, "init", "-q")
        git(d, "config", "core.autocrlf", "false")
        git(d, "add", ".")
        git(d, "commit", "-q", "-m", "old")
        f.write_text(new, encoding="utf-8", newline="\n")
        return subprocess.run(["git", "diff"], cwd=d, check=True, capture_output=True, text=True,
                              encoding="utf-8").stdout


def edit(body: str) -> str:
    return BUGGY_C.replace("    adv_set_flags();\n", "    adv_set_flags();\n" + body)


GOOD = edit('    adv_set_name("LabSensor");\n')


class DiffPolicyTest(unittest.TestCase):
    def ok(self, new: str):
        self.assertIsNone(build.check_diff(diff_for(BUGGY_C, new), BUGGY_C))

    def bad(self, text: str, needle: str):
        reason = build.check_diff(text, BUGGY_C)
        self.assertIsNotNone(reason, text)
        self.assertIn(needle, reason)

    def test_small_edit_and_empty_diff_pass(self):
        self.ok(GOOD)
        self.assertIsNone(build.check_diff("", BUGGY_C))

    def test_other_file_rejected(self):
        self.bad(diff_for("x\n", "y\n", path="CMakeLists.txt"), "main/ble_adv.c")
        self.bad(diff_for("x\n", "y\n", path="CMakeLists.txt"), "(diff touches CMakeLists.txt)")

    def test_second_file_rejected(self):
        self.bad(diff_for(BUGGY_C, GOOD) + diff_for("x\n", "y\n", path="main/other.c"), "main/ble_adv.c")

    def test_too_many_changed_lines_rejected(self):
        self.bad(diff_for(BUGGY_C, edit("".join(f"    adv_nop({i});\n" for i in range(41)))), "40")

    def test_forty_changed_lines_pass(self):
        self.ok(edit("".join(f"    adv_nop({i});\n" for i in range(40))))

    def test_each_banned_token_rejected_on_added_lines(self):
        for line in ['#include "secret.h"', '  #  include <x>', '#embed "k"', '__asm__("nop");', 'asm("nop");',
                     'esp_efuse_write_field_bit(0);', 'esp_flash_erase_region(0,0,0);',
                     'spi_flash_write(0,0,0);', 'REG_WRITE(0, 1);', '#define N "LabSensor"', '#undef N',
                     'X ## Y', '#/**/include "x"', '# /* */ define A 1', '%:include "x"', '%:%:',
                     '??=include "x"', 'esp_rom_spiflash_erase_chip();', 'esp_partition_write(0, 0, 0, 0);',
                     'esp_ota_begin(0, 0, 0);', 'WRITE_PERI_REG(1, 1);', 'volatile int v = 0;',
                     '__attribute__((section(".x"))) int y;', 'adv_nop(0x60008000);', 'adv_nop(1610645504);',
                     'int $x = 0;', 'adv_nop(1); /* open', 'adv_nop(1); \\', 'adv_nop(1); \\ ',
                     'adv_nop(1);\x0b',
                     'static int zap [[gnu::weakref("esp_flash_erase_chip")]] (int);',
                     'static int zap [ [gnu::weakref("esp_flash_erase_chip")] ] (int);',
                     'static int zap <:<:gnu::weakref("esp_efuse_batch_write_commit"):>:> (int);',
                     'int weakref = 0;', 'int alias = 0;', 'int section = 0;', 'int constructor = 0;',
                     "static int *p = (int *)'\\x60\\x00\\x80\\x00';", "int c = 'ab';",
                     'adv_nop(1); // trailing splice \\', 'adv_nop(1); // trailing splice \\  ']:
            with self.subTest(line=line):
                self.bad(diff_for(BUGGY_C, edit(f"    {line}\n")), "not allowed")

    def test_banned_token_on_removed_line_is_fine(self):
        self.assertIsNone(build.check_diff(diff_for(BUGGY_C, BUGGY_C.replace('#include "ble_adv.h"\n', "")), BUGGY_C))

    def test_repair_vocabulary_is_allowed(self):
        self.ok(edit('    const char *n = "Lab#Sensor \\"q\\" // x"; adv_set_name(n); // set the name\n'
                     '    struct s; s.name_len = strlen(n); p->name_is_complete = sizeof(n) - 1 + 0xFFFF;\n'))

    def test_single_char_constants_are_fine(self):
        self.ok(edit("    char a = 'L'; char b = '\\n'; char c = '\\x41'; char d = '\\0'; adv_nop(a + b + c + d);\n"))

    def test_crlf_diff_rejected_with_a_clear_reason(self):
        self.bad(diff_for(BUGGY_C, GOOD).replace("\n", "\r\n"), "LF")

    def test_identifier_not_in_base_or_safe_list_names_itself(self):
        self.bad(diff_for(BUGGY_C, edit("    esp_restart();\n")), "esp_restart")

    def test_control_character_cannot_split_a_line(self):
        # git sees one added line; a splitter that honours \x0c would see a second, top-level line.
        hidden = diff_for(BUGGY_C, edit("    adv_nop(1);\n")).replace("+    adv_nop(1);",
                                                                       "+    adv_nop(1);\x0c+++ b/main/ble_adv.c")
        self.bad(hidden, "control character")

    def test_file_mode_rename_and_binary_rejected(self):
        hdr = "diff --git a/main/ble_adv.c b/main/ble_adv.c\n"
        for extra in ("new file mode 100644\n", "deleted file mode 100644\n", "old mode 100644\nnew mode 100755\n",
                      "rename from main/x.c\nrename to main/ble_adv.c\n", "GIT binary patch\nliteral 0\n",
                      "Binary files a/main/ble_adv.c and b/main/ble_adv.c differ\n"):
            with self.subTest(extra=extra):
                self.bad(hdr + extra, "not allowed")

    def test_garbage_rejected(self):
        self.bad("hello world\n", "unified diff")

    def test_oversized_diff_rejected(self):
        self.bad("+" * (build.MAX_DIFF_BYTES + 1), "bytes")


class ExportParseTest(unittest.TestCase):
    def test_key_value_export_merges_path_and_drops_msystem(self):
        env = build.parse_export("IDF_PATH=C:\\idf\nPATH=C:\\t1;C:\\t2;%PATH%\nIDF_DEACTIVATE_FILE_PATH\n",
                                 {"PATH": "C:\\Windows", "MSYSTEM": "MINGW64", "KEEP": "1"})
        self.assertEqual(env["PATH"], "C:\\t1;C:\\t2;C:\\Windows")
        self.assertEqual(env["IDF_PATH"], "C:\\idf")
        self.assertEqual(env["KEEP"], "1")
        self.assertNotIn("MSYSTEM", env)


def git(cwd, *args):
    return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *args], cwd=cwd, check=True,
                          capture_output=True, text=True).stdout.strip()


class FakeCompiler:
    """Writes build/project_description.json and an 'image' derived from ble_adv.c, like idf.py would."""

    def __init__(self, code=0, output="ok\n"):
        self.calls, self.code, self.output = 0, code, output

    def __call__(self, workspace: pathlib.Path):
        self.calls += 1
        if self.code == 0:
            out = workspace / "build"
            out.mkdir(exist_ok=True)
            (out / "project_description.json").write_text(json.dumps({"app_bin": "demo.bin"}), encoding="utf-8")
            (out / "demo.bin").write_bytes(b"IMG" + (workspace / "main" / "ble_adv.c").read_bytes())
        return self.code, self.output.replace("{ws}", str(workspace))


def fake_check(image: pathlib.Path) -> str:
    return hashlib.sha256(image.read_bytes()).hexdigest()


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.tmp.name)
        self.state = root / "state"
        self.state.mkdir()
        self.ws = self.state / "build-work"
        (self.ws / "main").mkdir(parents=True)
        (self.ws / "main" / "ble_adv.c").write_text(BUGGY_C, encoding="utf-8", newline="\n")
        (self.ws / ".gitignore").write_text("/build/\n", encoding="utf-8")
        git(self.ws, "init", "-q")
        git(self.ws, "config", "core.autocrlf", "false")
        git(self.ws, "add", ".")
        git(self.ws, "commit", "-q", "-m", "base")
        self.base = git(self.ws, "rev-parse", "HEAD")
        self.cc = FakeCompiler()

    def tearDown(self):
        self.tmp.cleanup()

    def build(self, diff: str, base=None, cc=None, check=fake_check, pinned="same"):
        return build.build(base or self.base, diff.encode("utf-8"), state_dir=self.state,
                           pinned=self.base if pinned == "same" else pinned, workspace=self.ws,
                           compile_fn=cc or self.cc, check_image=check)

    def test_admitted_record_image_and_admitted_list(self):
        rec = self.build(diff_for(BUGGY_C, GOOD))
        self.assertEqual(rec["status"], "ADMITTED", rec)
        self.assertEqual(rec["version"], 1)
        self.assertEqual(rec["command"], "build")
        self.assertEqual(rec["base"], self.base)
        self.assertEqual(rec["diffSha256"], hashlib.sha256(diff_for(BUGGY_C, GOOD).encode()).hexdigest())
        image = pathlib.Path(rec["imagePath"])
        self.assertEqual(fake_check(image), rec["imageSha256"])
        self.assertIn(b'adv_set_name("LabSensor")', image.read_bytes())
        self.assertEqual((image.parent / "diff.patch").read_text(encoding="utf-8"), diff_for(BUGGY_C, GOOD))
        admitted = json.loads((self.state / "admitted.json").read_text(encoding="utf-8"))
        self.assertEqual(admitted[rec["imageSha256"]]["diffSha256"], rec["diffSha256"])
        self.assertIn(rec["imageSha256"], bench.approved_list(self.state))
        self.assertIn(next(iter(bench.APPROVED)), bench.approved_list(self.state))

    def test_empty_diff_builds_the_base(self):
        rec = self.build("")
        self.assertEqual(rec["status"], "ADMITTED", rec)
        self.assertEqual(pathlib.Path(rec["imagePath"]).read_bytes(), b"IMG" + BUGGY_C.encode())

    def test_same_diff_reemits_without_rebuilding(self):
        first = self.build(diff_for(BUGGY_C, GOOD))
        second = self.build(diff_for(BUGGY_C, GOOD))
        self.assertEqual(first, second)
        self.assertEqual(self.cc.calls, 1)

    def test_each_build_starts_from_the_base(self):
        self.build(diff_for(BUGGY_C, GOOD))
        other = edit('    adv_set_name("Other");\n')
        rec = self.build(diff_for(BUGGY_C, other))
        self.assertEqual(rec["status"], "ADMITTED", rec)
        data = pathlib.Path(rec["imagePath"]).read_bytes()
        self.assertIn(b'"Other"', data)
        self.assertNotIn(b"LabSensor", data)

    def test_wrong_base_rejected_without_compiling(self):
        rec = self.build(diff_for(BUGGY_C, GOOD), base="0" * 40)
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("REJECTED", "BASE_NOT_PINNED"))
        self.assertEqual(self.cc.calls, 0)

    def test_policy_violation_rejected_without_compiling(self):
        rec = self.build(diff_for(BUGGY_C, edit('    #include "x.h"\n')))
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("REJECTED", "DIFF_POLICY"))
        self.assertEqual(self.cc.calls, 0)

    def test_line_splice_cannot_smuggle_a_banned_token(self):
        rec = self.build(diff_for(BUGGY_C, edit("    #\\ \n    include \"x.h\"\n")))
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("REJECTED", "DIFF_POLICY"), rec)
        self.assertEqual(self.cc.calls, 0)

    def test_only_ble_adv_may_change_even_if_the_policy_parser_is_fooled(self):
        sneaky = diff_for("x\n", "y\n", path="CMakeLists.txt")
        (self.ws / "CMakeLists.txt").write_text("x\n", encoding="utf-8", newline="\n")
        git(self.ws, "add", ".")
        git(self.ws, "commit", "-q", "-m", "cmake")
        self.base = git(self.ws, "rev-parse", "HEAD")
        real = build.check_diff
        build.check_diff = lambda *args: None  # simulate a parser blind spot
        try:
            rec = self.build(sneaky)
        finally:
            build.check_diff = real
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("REJECTED", "DIFF_POLICY"), rec)
        self.assertIn("CMakeLists.txt", rec["reason"]["detail"])
        self.assertEqual(self.cc.calls, 0)

    def test_policy_rejection_is_not_stored(self):
        self.build(diff_for(BUGGY_C, edit('    #include "x.h"\n')))
        self.assertFalse((self.state / "builds").exists())

    def test_lab_crash_is_unavailable_not_a_traceback(self):
        def cc(_):
            return 0, "ok"  # claims success but writes no project_description.json
        rec = self.build(diff_for(BUGGY_C, GOOD), cc=cc)
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("UNAVAILABLE", "LAB_INTERNAL"), rec)

    def test_replay_rebuilds_if_the_admitted_image_is_gone(self):
        first = self.build(diff_for(BUGGY_C, GOOD))
        pathlib.Path(first["imagePath"]).unlink()
        second = self.build(diff_for(BUGGY_C, GOOD))
        self.assertEqual(second, first)
        self.assertTrue(pathlib.Path(second["imagePath"]).is_file())
        self.assertEqual(self.cc.calls, 2)

    def test_corrupt_admitted_list_does_not_break_run_admission(self):
        (self.state / "admitted.json").write_text("{trunc", encoding="utf-8")
        self.assertEqual(set(bench.approved_list(self.state, err=io.StringIO())), set(bench.APPROVED))

    def test_example_directory_inside_a_larger_repo(self):
        sub = self.ws / "firmware" / "example" / "main"
        sub.mkdir(parents=True)
        (sub / "ble_adv.c").write_text(BUGGY_C, encoding="utf-8", newline="\n")
        git(self.ws, "add", ".")
        git(self.ws, "commit", "-q", "-m", "example dir")
        self.base = git(self.ws, "rev-parse", "HEAD")

        def run(diff):
            return build.build(self.base, diff.encode(), state_dir=self.state, pinned=self.base, workspace=self.ws,
                               compile_fn=self.cc, check_image=fake_check, project_dir="firmware/example")
        rec = run(diff_for(BUGGY_C, GOOD, path="firmware/example/main/ble_adv.c"))
        self.assertEqual(rec["status"], "ADMITTED", rec)
        self.assertIn(b"LabSensor", pathlib.Path(rec["imagePath"]).read_bytes())
        self.assertTrue((self.ws / "firmware" / "example" / "build" / "demo.bin").is_file())
        root = run(diff_for(BUGGY_C, GOOD))  # the repo-root main/ble_adv.c is not the example
        self.assertEqual((root["status"], root["reason"]["code"]), ("REJECTED", "DIFF_POLICY"), root)
        self.assertIn("firmware/example/main/ble_adv.c", root["reason"]["detail"])

    def test_consecutive_subdir_builds_keep_build_dir_and_reset_on_new_base(self):
        sub = self.ws / "firmware" / "example"
        (sub / "main").mkdir(parents=True)
        (sub / "main" / "ble_adv.c").write_text(BUGGY_C, encoding="utf-8", newline="\n")
        (self.ws / "firmware" / ".gitignore").write_text("build/\nmanaged_components/\nsdkconfig\n",
                                                          encoding="utf-8")  # as in bench402
        git(self.ws, "add", ".")
        git(self.ws, "commit", "-q", "-m", "example dir")
        base1 = git(self.ws, "rev-parse", "HEAD")

        def run(base, new):
            return build.build(base, diff_for(BUGGY_C, new, path="firmware/example/main/ble_adv.c").encode(),
                               state_dir=self.state, pinned=base, workspace=self.ws, compile_fn=self.cc,
                               check_image=fake_check, project_dir="firmware/example")
        self.assertEqual(run(base1, GOOD)["status"], "ADMITTED")
        (sub / "sdkconfig").write_text("CONFIG_OLD=y\n", encoding="utf-8")  # what idf.py generates
        second = run(base1, edit('    adv_set_name("Other");\n'))
        self.assertEqual(second["status"], "ADMITTED", second)
        self.assertTrue((sub / "sdkconfig").is_file(), "same base: generated sdkconfig is kept")
        managed = sub / "managed_components" / "espressif__led_strip"
        managed.mkdir(parents=True)
        (managed / "idf_component.yml").write_text("version: 3.0.0\n", encoding="utf-8")
        self.assertEqual(run(base1, GOOD)["status"], "ADMITTED")  # stored record: no rebuild, no clean
        self.assertEqual(run(base1, edit('    adv_set_name("Third");\n'))["status"], "ADMITTED")
        self.assertTrue((managed / "idf_component.yml").is_file(), "downloaded components survive the clean")
        (self.ws / "README").write_text("bump\n", encoding="utf-8")
        git(self.ws, "add", "README")  # only the bump, not the last build's applied diff
        git(self.ws, "commit", "-q", "-m", "bump")
        third = run(git(self.ws, "rev-parse", "HEAD"), GOOD)
        self.assertEqual(third["status"], "ADMITTED", third)
        self.assertFalse((sub / "sdkconfig").exists(), "new base: stale sdkconfig is removed")

    def test_diff_that_does_not_apply_rejected(self):
        rec = self.build(diff_for(BUGGY_C.replace("adv_start", "adv_go"), GOOD.replace("adv_start", "adv_go")))
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("REJECTED", "DIFF_DOES_NOT_APPLY"))
        self.assertEqual(self.cc.calls, 0)

    def test_compile_error_rejected_with_redacted_excerpt_and_cached(self):
        cc = FakeCompiler(code=1, output="[1/9] cc\n{ws}/main/ble_adv.c:6:5: error: 'adv_set_nme' undeclared\n"
                                         "ninja: build stopped\n")
        rec = self.build(diff_for(BUGGY_C, GOOD), cc=cc)
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("REJECTED", "COMPILE_ERROR"))
        self.assertIn("/IDF_PROJECT/main/ble_adv.c:6:5: error", rec["reason"]["detail"])
        self.assertNotIn(str(self.ws), rec["reason"]["detail"])
        self.assertEqual(self.build(diff_for(BUGGY_C, GOOD), cc=cc), rec)
        self.assertEqual(cc.calls, 1)
        self.assertNotIn("imageSha256", rec)

    def test_timeout_is_unavailable_and_not_cached(self):
        cc = FakeCompiler(code=None, output="slow\n")
        rec = self.build(diff_for(BUGGY_C, GOOD), cc=cc)
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("UNAVAILABLE", "BUILD_TIMEOUT"))
        self.build(diff_for(BUGGY_C, GOOD), cc=cc)
        self.assertEqual(cc.calls, 2)

    def test_invalid_image_rejected(self):
        def check(_):
            raise bench.Rejected("not an ESP app image")
        rec = self.build(diff_for(BUGGY_C, GOOD), check=check)
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("REJECTED", "IMAGE_INVALID"))
        self.assertNotIn("imageSha256", rec)
        self.assertFalse((self.state / "admitted.json").exists())

    def test_not_configured_is_unavailable(self):
        rec = self.build(diff_for(BUGGY_C, GOOD), pinned=None)
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("UNAVAILABLE", "LAB_NOT_CONFIGURED"))

    def test_busy_build_lock_is_unavailable(self):
        with filelock.FileLock(str(self.state / "build.lock"), timeout=0):
            rec = self.build(diff_for(BUGGY_C, GOOD))
        self.assertEqual((rec["status"], rec["reason"]["code"]), ("UNAVAILABLE", "BUILD_BUSY"))
        self.assertEqual(self.cc.calls, 0)


class CliTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = pathlib.Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def cli(self, *argv, builder=None):
        out, err = io.StringIO(), io.StringIO()
        code = bench.main(list(argv), state_dir=self.state, builder=builder, out=out, err=err)
        lines = out.getvalue().splitlines()
        self.assertLessEqual(len(lines), 1)
        self.assertEqual(code == 0, bool(lines), err.getvalue())
        return code, (json.loads(lines[0]) if lines else None), err.getvalue()

    def test_build_bad_arguments_exit_2(self):
        patch = pathlib.Path(self.tmp.name, "p.patch")
        patch.write_text("", encoding="utf-8")
        for argv in [("build",), ("build", "--base", "a" * 40), ("build", "--diff", str(patch)),
                     ("build", "--base", "XYZ", "--diff", str(patch)),
                     ("build", "--base", "a" * 40, "--diff", str(patch) + ".missing")]:
            with self.subTest(argv=argv):
                self.assertEqual(self.cli(*argv)[0], 2)

    def test_lab_config_is_normalised(self):
        cfg = bench.example_config({"commit": "ABCDEF0" + "1" * 33, "dir": ".\\firmware\\example\\", "idfPath": "C:/i"})
        self.assertEqual(cfg, ("abcdef0" + "1" * 33, "firmware/example", "C:/i"))
        self.assertIsNone(bench.example_config({"commit": "abc123", "dir": "x", "idfPath": "C:/i"})[0])
        self.assertIsNone(bench.example_config({"commit": "a" * 40, "dir": "x"}, env={})[0])
        self.assertIsNone(bench.example_config("not a dict")[0])

    def test_build_prints_the_builder_record(self):
        patch = pathlib.Path(self.tmp.name, "p.patch")
        patch.write_bytes(b"")
        seen = []

        def builder(base, diff, state_dir):
            seen.append((base, diff, state_dir))
            return {"version": 1, "command": "build", "status": "REJECTED", "base": base,
                    "diffSha256": "0" * 64, "reason": {"code": "DIFF_POLICY", "detail": "x"}}
        code, rec, _ = self.cli("build", "--base", "a" * 40, "--diff", str(patch), builder=builder)
        self.assertEqual((code, rec["status"]), (0, "REJECTED"))
        self.assertEqual(seen, [("a" * 40, b"", self.state)])

    def job(self, name, phases, result=None, mtime=None):
        d = self.state / "jobs" / name
        d.mkdir(parents=True)
        (d / "request.json").write_text(json.dumps({"jobId": name, "imageSha256": "ab" * 32}), encoding="utf-8")
        (d / "phases.log").write_text("".join(p + "\n" for p in phases), encoding="utf-8")
        if result:
            (d / "result.json").write_text(json.dumps(result), encoding="utf-8")
        if mtime:
            os.utime(d / "request.json", (mtime, mtime))

    def test_count_counts_flashed_jobs_since(self):
        t0 = 1_800_000_000
        self.job("old", ["CLAIMED", "FLASHED", "DONE FAIL"], mtime=t0 - 60)
        self.job("paid-1", ["CLAIMED", "FLASHED", "DONE FAIL"], mtime=t0 + 10)
        self.job("paid-2", ["CLAIMED", "DONE PASS"], {"flashedSha256": "cd" * 32}, mtime=t0 + 20)
        self.job("refund", ["CLAIMED", "DONE INFRA_ERROR"], {"outcome": "INFRA_ERROR"}, mtime=t0 + 30)
        torn = self.state / "jobs" / "torn"
        torn.mkdir()
        (torn / "request.json").write_text("{half", encoding="utf-8")
        (torn / "phases.log").write_text("CLAIMED\nFLASHED\n", encoding="utf-8")
        os.utime(torn / "request.json", (t0 + 40, t0 + 40))
        code, rec, _ = self.cli("count", "--since", "2027-01-15T08:00:00Z")
        self.assertEqual(code, 0)
        self.assertEqual((rec["command"], rec["count"]), ("count", 3))
        self.assertEqual([j["jobId"] for j in rec["jobs"]], ["paid-1", "paid-2", "torn"])
        self.assertIsNone(rec["jobs"][2]["imageSha256"])
        self.assertEqual(rec["jobs"][1]["imageSha256"], "ab" * 32)

    def test_count_survives_binary_phases_log(self):
        self.job("bin", ["CLAIMED"], mtime=1_800_000_100)
        (self.state / "jobs" / "bin" / "phases.log").write_bytes(b"\xff\xfe")
        self.assertEqual(self.cli("count", "--since", "2027-01-15T08:00:00Z")[1]["count"], 0)

    def test_build_crash_outside_the_builder_is_still_a_record(self):
        patch = pathlib.Path(self.tmp.name, "p.patch")
        patch.write_bytes(b"")

        def builder(base, diff, state_dir):
            raise AttributeError("'str' object has no attribute 'get'")
        code, rec, _ = self.cli("build", "--base", "a" * 40, "--diff", str(patch), builder=builder)
        self.assertEqual((code, rec["status"], rec["reason"]["code"]), (0, "UNAVAILABLE", "LAB_INTERNAL"))

    def test_count_empty_state_and_bad_since(self):
        self.assertEqual(self.cli("count", "--since", "2027-01-01T00:00:00Z")[1]["count"], 0)
        self.assertEqual(self.cli("count", "--since", "yesterday")[0], 2)
        self.assertEqual(self.cli("count", "--since", "2027-01-01T00:00:00")[0], 2)  # must be UTC


if __name__ == "__main__":
    unittest.main()
