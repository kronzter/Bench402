// Local operator command. The public service and independent reader never import signer code.
import { readFile } from 'node:fs/promises';
import { createPublicClient, createWalletClient, encodeFunctionData, http, isAddress, parseAbi, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { normalize, packetToBytes } from 'viem/ens';
import { sepolia } from 'viem/chains';
import { receivingCoinType, validateProfile, resolveLab, assertPublished } from './discovery.ts';
import { ensClient } from './ens-client.ts';
const abi = parseAbi(['function setAddress(bytes name,uint256 coinType,bytes addressBytes)', 'function setText(bytes name,string key,string value)', 'function multicall(bytes[] data) returns (bytes[])']);
try {
  const [input, endpoint, receivingAddress] = process.argv.slice(2);
  if (!input || !endpoint || !receivingAddress || !isAddress(receivingAddress)) throw Error('Usage: ens:publish -- <name> <https-health-url> <lab-EVM-address>; set SEPOLIA_SIGNER_FILE locally');
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Require public HTTPS endpoint without credentials');
  const name = normalize(input);
  const profile = { service: 'bench402', benchId: 'bench402-01', recipe: 'ble.adv', chainId: 0x54434849 };
  validateProfile(profile);
  if (!process.env.SEPOLIA_SIGNER_FILE) throw Error('Set SEPOLIA_SIGNER_FILE to a local private key file; never paste its contents');
  const account = privateKeyToAccount((await readFile(process.env.SEPOLIA_SIGNER_FILE, 'utf8')).trim() as `0x${string}`);
  const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
  if (await client.getChainId() !== sepolia.id) throw Error('Wrong network: require Sepolia');
  const resolver = await client.getEnsResolver({ name });
  if (!resolver) throw Error('Name has no resolver; provision its ENSv2 Permissioned Resolver and setter roles');
  const dns = toHex(packetToBytes(name));
  const calls = [
    encodeFunctionData({ abi, functionName: 'setText', args: [dns, 'agent-endpoint[http]', endpoint] }),
    encodeFunctionData({ abi, functionName: 'setText', args: [dns, 'agent-context', JSON.stringify(profile)] }),
    encodeFunctionData({ abi, functionName: 'setAddress', args: [dns, BigInt(receivingCoinType), receivingAddress] }),
  ];
  // Simulation validates the live setter interface and permissions; v1/mirror resolvers fail closed.
  const { request } = await client.simulateContract({ account, address: resolver, abi, functionName: 'multicall', args: [calls] });
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
  const hash = await wallet.writeContract(request);
  console.log(JSON.stringify({ name, resolver, hash }));
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw Error('Record publication reverted');
  const observed = await resolveLab(name, ensClient());
  assertPublished(observed, endpoint, receivingAddress);
  console.log(JSON.stringify({ observed, name, resolver, hash, status: receipt.status, blockNumber: receipt.blockNumber.toString() }));
} catch { console.error('ENS publication failed: check arguments, Sepolia access, local signer and ENSv2 resolver setter roles. No secret or RPC detail is printed.'); process.exitCode = 1; }
