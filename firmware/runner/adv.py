"""Deterministic ble.adv decoder and verdict.

The verdict is defined only on the DUT's *primary* legacy advertising payload
(ADV_IND, ADV_SCAN_IND, ADV_NONCONN_IND, ADV_DIRECT_IND). Scan responses are kept
for display but can never satisfy the name check. Packets are attributed to the
DUT by advertiser address, never by the expected name.

Per-payload checks, first failure wins:
  1. ADV_PAYLOAD_MALFORMED  empty, >31 bytes, an AD length overrunning the buffer,
                            non-zero bytes after a zero-length terminator, or
                            more than one local-name field
  2. ADV_FLAGS_INVALID      no Flags field, or Flags data not exactly one byte
  3. ADV_NAME_MISSING       neither shortened (0x08) nor complete (0x09) name
  4. ADV_NAME_MISMATCH      no complete name equal to the expected name
  5. ADV_NAME_MATCH         complete local name equals the expected name

Across a window, every attributable primary packet is judged and the most
severe finding wins. No attributable primary packet gives INFRA_ERROR /
ADV_NOT_SEEN: an empty capture cannot establish a missing field.
"""

from __future__ import annotations

from dataclasses import dataclass, field

AD_FLAGS = 0x01
AD_SHORT_NAME = 0x08
AD_COMPLETE_NAME = 0x09
LEGACY_MAX = 31

PRIMARY_KINDS = frozenset({"ADV_IND", "ADV_SCAN_IND", "ADV_NONCONN_IND", "ADV_DIRECT_IND"})
SCAN_RSP = "SCAN_RSP"

SEVERITY = ["ADV_PAYLOAD_MALFORMED", "ADV_FLAGS_INVALID", "ADV_NAME_MISSING", "ADV_NAME_MISMATCH", "ADV_NAME_MATCH"]


class Malformed(ValueError):
    pass


def walk(payload: bytes) -> list[tuple[int, bytes]]:
    """Split a legacy AD payload into (type, data) fields."""
    if not payload:
        raise Malformed("empty payload")
    if len(payload) > LEGACY_MAX:
        raise Malformed(f"payload is {len(payload)} bytes, legacy limit is {LEGACY_MAX}")
    fields, i = [], 0
    while i < len(payload):
        length = payload[i]
        if length == 0:
            if any(payload[i:]):
                raise Malformed(f"non-zero bytes after terminator at offset {i}")
            break
        if i + 1 + length > len(payload):
            raise Malformed(f"AD field at offset {i} claims {length} bytes, {len(payload) - i - 1} remain")
        fields.append((payload[i + 1], bytes(payload[i + 2 : i + 1 + length])))
        i += 1 + length
    return fields


def judge_payload(payload: bytes, expected_name: str) -> tuple[str, str, str]:
    """Return (outcome, code, detail) for one primary payload."""
    try:
        fields = walk(payload)
    except Malformed as err:
        return "FAIL", "ADV_PAYLOAD_MALFORMED", f"Primary advertisement is malformed: {err}."
    names = [(t, d) for t, d in fields if t in (AD_SHORT_NAME, AD_COMPLETE_NAME)]
    if len(names) > 1:
        return "FAIL", "ADV_PAYLOAD_MALFORMED", "Primary advertisement contains more than one local-name field."
    flags = [d for t, d in fields if t == AD_FLAGS]
    if len(flags) != 1 or len(flags[0]) != 1:
        return "FAIL", "ADV_FLAGS_INVALID", "Primary advertisement must contain exactly one one-byte Flags field."
    if not names:
        return ("FAIL", "ADV_NAME_MISSING",
                "Primary advertisement contains flags and no local name. Include the name in the primary advertising data.")
    kind, raw = names[0]
    shown = raw.decode("utf-8", errors="replace")
    if kind == AD_COMPLETE_NAME and raw == expected_name.encode("utf-8"):
        return "PASS", "ADV_NAME_MATCH", f"Primary advertisement contains the complete local name {expected_name}."
    label = "complete" if kind == AD_COMPLETE_NAME else "shortened"
    return ("FAIL", "ADV_NAME_MISMATCH",
            f"Primary advertisement contains the {label} local name {shown!r}, which differs from the expected complete name.")


@dataclass
class Verdict:
    outcome: str
    code: str
    detail: str
    primary: list[dict] = field(default_factory=list)  # schema-shaped {offsetMs, advertiser, payloadHex}
    scan_responses: list[dict] = field(default_factory=list)


def _norm(p: dict) -> dict:
    return {"offsetMs": int(p["offsetMs"]), "advertiser": p["advertiser"].upper(), "payloadHex": p["payloadHex"].lower()}


def judge_capture(packets: list[dict], *, dut: str, expected_name: str, duration_ms: int) -> Verdict:
    """Judge one bounded window. Each packet: {kind, advertiser, offsetMs, payloadHex}."""
    dut = dut.upper()
    ours = [p for p in packets if p["advertiser"].upper() == dut and 0 <= int(p["offsetMs"]) < duration_ms]
    primary = [_norm(p) for p in ours if p["kind"] in PRIMARY_KINDS]
    scan_rsp = [_norm(p) for p in ours if p["kind"] == SCAN_RSP]
    if not primary:
        return Verdict("INFRA_ERROR", "ADV_NOT_SEEN",
                       f"No primary advertisement from {dut} inside the {duration_ms} ms window.", [], scan_rsp)
    results = [judge_payload(bytes.fromhex(p["payloadHex"]), expected_name) for p in primary]
    worst = min(results, key=lambda r: SEVERITY.index(r[1]))
    agreeing = sum(1 for r in results if r[1] == worst[1])
    detail = worst[2]
    if agreeing != len(results):
        detail += f" ({agreeing} of {len(results)} primary packets gave this finding.)"
    return Verdict(worst[0], worst[1], detail, primary, scan_rsp)
