#!/usr/bin/env python3
"""Rebuild compact public client artifacts, layouts and a cast encoding vector."""
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts"


def run(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def save(name, value):
    # Keep generated artifacts compact: one top-level field per line, source/tests remain readable.
    body = ",\n".join("  " + json.dumps(key) + ": " + json.dumps(item, separators=(",", ":")) for key, item in value.items())
    (ARTIFACTS / name).write_text("{\n" + body + "\n}\n")


# Force avoids Foundry reusing artifacts compiled before storageLayout was requested.
subprocess.run(["forge", "build", "--force"], cwd=ROOT, check=True)
ARTIFACTS.mkdir(exist_ok=True)
for name in ("TestUSD", "SessionGuard"):
    compiled = json.loads((ROOT / "out" / f"{name}.sol" / f"{name}.json").read_text())
    metadata = compiled["metadata"]
    save(f"{name}.json", {
        "contractName": name,
        "sourceName": f"src/{name}.sol",
        "compiler": metadata["compiler"],
        "evmVersion": metadata["settings"]["evmVersion"],
        "optimizer": metadata["settings"]["optimizer"],
        "abi": compiled["abi"],
        "bytecode": compiled["bytecode"]["object"],
        "deployedBytecode": compiled["deployedBytecode"]["object"],
        "immutableReferences": compiled["deployedBytecode"]["immutableReferences"],
    })
    save(f"{name}.storage-layout.json", compiled["storageLayout"])

type_string = (
    "bench402.quote.v1(uint256 chainId,address guard,bytes32 quoteId,uint256 sessionId,"
    "address buyer,bytes32 jobId,bytes32 firmwareHash,uint8 recipeId,bytes32 paramsHash,"
    "uint128 amount,uint64 expiresAt,address payee)"
)
type_hash = run("cast", "keccak", type_string)
word = lambda n: "0x" + f"{n:064x}"
quote = {
    "quoteId": word(1), "sessionId": "1", "buyer": "0x" + "22" * 20,
    "jobId": word(2), "firmwareHash": word(3), "recipeId": 1, "paramsHash": word(4),
    "amount": "20000", "expiresAt": "2000000000", "payee": "0x" + "33" * 20,
}
guard = "0x" + "11" * 20
tuple_arg = "(" + ",".join(str(value) for value in quote.values()) + ")"
encoded = run(
    "cast", "abi-encode",
    "f(bytes32,uint256,address,(bytes32,uint256,address,bytes32,bytes32,uint8,bytes32,uint128,uint64,address))",
    type_hash, "31337", guard, tuple_arg,
)
save("quote-vector.json", {
    "version": "bench402.quote.v1", "typeString": type_string, "typeHash": type_hash,
    "chainId": "31337", "guard": guard, "quote": quote,
    "abiEncoded": encoded, "quoteHash": run("cast", "keccak", encoded),
})
print("Exported TestUSD, SessionGuard, storage layouts and quote-vector.json")
