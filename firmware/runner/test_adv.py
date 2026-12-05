"""Tests for the ble.adv payload decoder and verdict. Run from the repo root:

    python -m unittest discover -s firmware/runner -v
"""

import json
import pathlib
import unittest

import adv

FIXTURES = pathlib.Path(__file__).resolve().parents[2] / "schema" / "fixtures"
DUT = "C2:40:20:00:00:01"
NAME = "LabSensor"
FLAGS = "020106"
NAME_AD = "0a094c616253656e736f72"  # len 10, type 0x09, "LabSensor"


def pkt(payload_hex, kind="ADV_IND", addr=DUT, offset_ms=110):
    return {"kind": kind, "advertiser": addr, "offsetMs": offset_ms, "payloadHex": payload_hex}


class WalkTests(unittest.TestCase):
    def test_flags_only(self):
        self.assertEqual(adv.walk(bytes.fromhex(FLAGS)), [(0x01, b"\x06")])

    def test_flags_and_name(self):
        self.assertEqual(adv.walk(bytes.fromhex(FLAGS + NAME_AD)), [(0x01, b"\x06"), (0x09, b"LabSensor")])

    def test_zero_length_terminates(self):
        self.assertEqual(adv.walk(bytes.fromhex(FLAGS + "0000")), [(0x01, b"\x06")])

    def test_overrun_is_malformed(self):
        with self.assertRaises(adv.Malformed):
            adv.walk(bytes.fromhex("020106" + "0509414243"))  # claims 5 bytes, has 4

    def test_empty_payload_is_malformed(self):
        with self.assertRaises(adv.Malformed):
            adv.walk(b"")

    def test_over_legacy_length_is_malformed(self):
        with self.assertRaises(adv.Malformed):
            adv.walk(bytes(32))


class PayloadVerdictTests(unittest.TestCase):
    def test_flags_only_is_missing(self):
        self.assertEqual(adv.judge_payload(bytes.fromhex(FLAGS), NAME)[:2], ("FAIL", "ADV_NAME_MISSING"))

    def test_complete_name_matches(self):
        self.assertEqual(adv.judge_payload(bytes.fromhex(FLAGS + NAME_AD), NAME)[:2], ("PASS", "ADV_NAME_MATCH"))

    def test_other_name_mismatches(self):
        self.assertEqual(adv.judge_payload(bytes.fromhex(FLAGS + NAME_AD), "Other")[:2], ("FAIL", "ADV_NAME_MISMATCH"))

    def test_shortened_name_only_mismatches(self):
        short = "04084c6162"  # type 0x08 "Lab"
        self.assertEqual(adv.judge_payload(bytes.fromhex(FLAGS + short), NAME)[:2], ("FAIL", "ADV_NAME_MISMATCH"))

    def test_malformed_length(self):
        self.assertEqual(adv.judge_payload(bytes.fromhex("020106ff09"), NAME)[:2], ("FAIL", "ADV_PAYLOAD_MALFORMED"))

    def test_missing_flags_invalid(self):
        self.assertEqual(adv.judge_payload(bytes.fromhex(NAME_AD), NAME)[:2], ("FAIL", "ADV_FLAGS_INVALID"))

    def test_wrong_length_flags_invalid(self):
        self.assertEqual(adv.judge_payload(bytes.fromhex("03010600" + NAME_AD), NAME)[:2], ("FAIL", "ADV_FLAGS_INVALID"))

    def test_duplicate_complete_name_malformed(self):
        self.assertEqual(adv.judge_payload(bytes.fromhex(FLAGS + NAME_AD + NAME_AD), NAME)[:2], ("FAIL", "ADV_PAYLOAD_MALFORMED"))


class CaptureVerdictTests(unittest.TestCase):
    def judge(self, packets, duration_ms=5000):
        return adv.judge_capture(packets, dut=DUT, expected_name=NAME, duration_ms=duration_ms)

    def test_name_only_in_scan_response_is_missing(self):
        v = self.judge([pkt(FLAGS), pkt(NAME_AD, kind="SCAN_RSP")])
        self.assertEqual((v.outcome, v.code), ("FAIL", "ADV_NAME_MISSING"))
        self.assertEqual([p["payloadHex"] for p in v.primary], [FLAGS])
        self.assertEqual(len(v.scan_responses), 1)

    def test_empty_window_is_infra_not_missing(self):
        v = self.judge([])
        self.assertEqual((v.outcome, v.code), ("INFRA_ERROR", "ADV_NOT_SEEN"))
        self.assertEqual(v.primary, [])

    def test_other_advertisers_ignored(self):
        v = self.judge([pkt(FLAGS + NAME_AD, addr="AA:BB:CC:DD:EE:FF")])
        self.assertEqual((v.outcome, v.code), ("INFRA_ERROR", "ADV_NOT_SEEN"))

    def test_only_scan_responses_is_not_seen(self):
        v = self.judge([pkt(FLAGS + NAME_AD, kind="SCAN_RSP")])
        self.assertEqual(v.code, "ADV_NOT_SEEN")

    def test_out_of_window_ignored(self):
        v = self.judge([pkt(FLAGS + NAME_AD, offset_ms=5000)])
        self.assertEqual(v.code, "ADV_NOT_SEEN")

    def test_address_case_insensitive(self):
        v = self.judge([pkt(FLAGS + NAME_AD, addr=DUT.lower())])
        self.assertEqual(v.code, "ADV_NAME_MATCH")
        self.assertEqual(v.primary[0]["advertiser"], DUT)

    def test_mixed_packets_worst_wins(self):
        v = self.judge([pkt(FLAGS + NAME_AD), pkt(FLAGS, offset_ms=210)])
        self.assertEqual((v.outcome, v.code), ("FAIL", "ADV_NAME_MISSING"))

    def test_all_matching_passes(self):
        v = self.judge([pkt(FLAGS + NAME_AD), pkt(FLAGS + NAME_AD, offset_ms=210)])
        self.assertEqual((v.outcome, v.code), ("PASS", "ADV_NAME_MATCH"))
        self.assertEqual(len(v.primary), 2)


class FixtureReplayTests(unittest.TestCase):
    """Re-decoding each fixture's primary packets must reproduce its finding."""

    def replay(self, name):
        rec = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
        packets = [dict(p, kind="ADV_IND") for p in rec["capture"]["primaryPackets"]]
        v = adv.judge_capture(packets, dut=rec["boards"]["dutAddress"], expected_name=rec["expectedName"],
                              duration_ms=rec["capture"]["durationMs"])
        self.assertEqual((v.outcome, v.code), (rec["outcome"], rec["finding"]["code"]))

    def test_fail_fixture(self):
        self.replay("bench-fail.json")

    def test_pass_fixture(self):
        self.replay("bench-pass.json")


if __name__ == "__main__":
    unittest.main()
