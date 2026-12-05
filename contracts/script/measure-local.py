#!/usr/bin/env python3
"""Deploy only to local Anvil's unlocked fixture account and print gas receipts."""
import json
from pathlib import Path
import subprocess
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:18545"
LAB = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266"


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    with urllib.request.urlopen(urllib.request.Request(URL, body, {"Content-Type": "application/json"})) as response:
        result = json.load(response)
    if "error" in result:
        raise RuntimeError(result["error"])
    return result["result"]


assert int(rpc("eth_chainId", []), 16) == 31337
assert "anvil" in rpc("web3_clientVersion", []).lower()
result = {"environment": "LOCAL_PASS", "rpc": URL, "lab": LAB, "deployments": {}}
for name in ("TestUSD", "SessionGuard"):
    artifact = json.loads((ROOT / "artifacts" / f"{name}.json").read_text())
    if name == "TestUSD":
        signature, args = "f(address)", [LAB]
    else:
        signature, args = "f(address,address,uint64)", [result["deployments"]["TestUSD"]["address"], LAB, "600"]
    constructor = subprocess.check_output(["cast", "abi-encode", signature, *args], text=True).strip()
    data = artifact["bytecode"] + constructor[2:]
    tx = rpc("eth_sendTransaction", [{"from": LAB, "data": data, "gas": "0x989680"}])
    receipt = None
    for _ in range(40):
        receipt = rpc("eth_getTransactionReceipt", [tx])
        if receipt is not None:
            break
        time.sleep(0.05)
    assert receipt and int(receipt["status"], 16) == 1
    runtime = rpc("eth_getCode", [receipt["contractAddress"], "latest"])
    result["deployments"][name] = {
        "address": receipt["contractAddress"], "transactionHash": tx,
        "gasUsed": int(receipt["gasUsed"], 16), "runtimeBytes": (len(runtime) - 2) // 2,
        "initcodeBytesIncludingConstructor": (len(data) - 2) // 2,
    }
print(json.dumps(result, indent=2))
