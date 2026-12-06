import { PUBLIC_MCP_TOOLS } from "../../../shared/mcp-tools.ts";
/**
 * `base` is the lab's pinned example commit (what the lab builds the diff against).
 * `checkout`, when set, is the commit to check out in a separate public challenge repo
 * whose firmware/example matches `base` byte for byte but omits the prepared repair.
 */
export function createBuyerGuide(
  repo: string,
  base: string,
  judgeUrl: string,
  checkout?: string,
) {
  const ref = checkout && checkout !== base ? checkout : base;
  const where =
    ref === base
      ? `Work only in ${repo} at commit ${base}.`
      : `Work only in ${repo} at commit ${ref}. Its firmware/example matches the lab's pinned base ${base} byte for byte, so a diff made there applies to that base.`;
  const buyerPrompt = `${where}
Resolve bench402.eth through the bench402 MCP server. Test ble.adv with expected name LabSensor and the fixed 5000 ms scan window.
Call resolve_lab and get_session. Give me the observerPath so I can watch in the website.
Call precheck_firmware with diff "" to admit the buggy baseline. Call run_on_hardware with its buildId; save the returned jobId. If interrupted, call get_session and reuse the existing jobId, never create another purchase to poll.
Inspect UART and independently captured primary advertisement bytes. A valid FAIL measurement is paid, just like PASS.
Repair only firmware/example/main/ble_adv.c. Produce an LF unified diff against the pinned base (at most 40 changed lines, 64 KiB). Call precheck_firmware with that diff, then run_on_hardware with the admitted repaired buildId.
After two runs, call check_run_cap with the repaired buildId. Report whether the refusal is a simulation or committed transaction, the firmware digests, findings, job IDs, and payment states.
Never change repositories, recipe, expected name, or payment policy. Never request signer keys or operator credentials.
If the bench is unavailable, call get_recorded_evidence, diagnose the recorded failure, prepare the repair locally and report that it awaits a fresh hardware measurement. Do not describe simulation or recorded evidence as a new run.
Use get_session to reconcile pending results; claim_timeout only when eligible; close_session returns unreserved funds to the sponsor.`;
  const clone = `git clone ${repo} hil402-challenge\ncd hil402-challenge\ngit checkout ${ref}`;
  const agentGuide = `# HIL402 buyer agent guide\n\n${buyerPrompt}\n\n## Checkout\n\n${clone}\n\n## MCP\n${judgeUrl ? `${judgeUrl}/mcp` : "Configure the published judge service URL before connecting."}\n\n## Exact tool schemas\n\n${PUBLIC_MCP_TOOLS.map((t) => `${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema, null, 2)}`).join("\n\n")}\n\nPayment: 0.06 TestUSD session, 0.02 per valid measurement, two-run cap. Testnet only. Lab failures refund or remain pending until reconciled. Keys stay in the operator signer process.\n`;

  return { buyerPrompt, clone, agentGuide };
}
