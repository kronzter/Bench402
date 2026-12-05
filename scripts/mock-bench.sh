#!/bin/sh
set -eu

usage() {
    echo 'Usage: mock-bench.sh health | run --job <id> --recipe ble.adv --image <buggy.bin|fixed.bin> --expected-name <name>' >&2
    exit 2
}

case "${1-}" in
    health)
        [ "$#" -eq 1 ] || usage
        echo '{"version":1,"source":"fixture","command":"health","status":"READY","benchId":"bench402-fixture-01"}'
        exit 0
        ;;
    run) shift ;;
    *) usage ;;
esac

job='' recipe='' image='' expected=''
while [ "$#" -gt 0 ]; do
    [ "$#" -ge 2 ] && [ -n "$2" ] || usage
    case "$1" in
        --job)           [ -z "$job" ]      || usage; job=$2 ;;
        --recipe)        [ -z "$recipe" ]   || usage; recipe=$2 ;;
        --image)         [ -z "$image" ]    || usage; image=$2 ;;
        --expected-name) [ -z "$expected" ] || usage; expected=$2 ;;
        *) usage ;;
    esac
    shift 2
done
[ "$recipe" = ble.adv ] && [ -n "$expected" ] || usage
case "$job" in
    ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) usage ;;
esac
[ "${#job}" -le 128 ] || usage
case "${image##*/}" in
    buggy.bin)  fixture=bench-fail.json ;;
    fixed.bin)  fixture=bench-pass.json ;;
    *) usage ;;
esac

fixture_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/../schema/fixtures" && pwd)
exec python3 - "$fixture_dir/$fixture" "$job" "$expected" <<'PY'
import json
import sys

path, job, expected = sys.argv[1:]
with open(path, encoding="utf-8") as source:
    result = json.load(source)
if result["outcome"] == "PASS" and expected != result["expectedName"]:
    result["outcome"] = "FAIL"
    result["finding"] = {
        "code": "ADV_NAME_MISMATCH",
        "detail": "Primary advertisement contains LabSensor, which differs from the expected name.",
    }
result.update(jobId=job, expectedName=expected)
print(json.dumps(result))
PY
