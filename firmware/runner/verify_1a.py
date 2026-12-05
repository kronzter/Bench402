"""1A pair check, kept so the commands in evidence/p1/1a/README.md still work.

    python firmware/runner/verify_1a.py evidence/p1/1a/bench-fail.json evidence/p1/1a/bench-pass.json
"""

import sys

import verify

if __name__ == "__main__":
    sys.exit(verify.main(sys.argv[1:], pair=True))
