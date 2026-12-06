import { useState } from "react";
import { BENCH_PUBLIC_DATA as data } from "../data/publicData.ts";
import { PUBLIC_MCP_TOOLS } from "../../../shared/mcp-tools.ts";
import { createBuyerGuide } from "../data/agentGuide.ts";
import { CopyValue } from "./CopyValue.tsx";

const repo =
  import.meta.env.VITE_CHALLENGE_REPO_URL ||
  "https://github.com/kronzter/Bench402";
const judgeUrl = (import.meta.env.VITE_JUDGE_SERVICE_URL || "").replace(
  /\/+$/,
  "",
);
const { buyerPrompt, clone } = createBuyerGuide(
  repo,
  data.identity.pinnedBaseCommit,
  judgeUrl,
  import.meta.env.VITE_CHALLENGE_COMMIT || undefined,
);
export function AgentSetup() {
  const [client, setClient] = useState("Claude Code");
  const endpoint = judgeUrl
    ? `${judgeUrl}/mcp`
    : "<published-judge-service>/mcp";
  const configs: Record<string, string> = {
    "Claude Code": `claude mcp add --transport http bench402 ${endpoint}`,
    Codex: `[mcp_servers.bench402]\nurl = "${endpoint}"`,
    "Gemini CLI": JSON.stringify(
      { mcpServers: { bench402: { httpUrl: endpoint } } },
      null,
      2,
    ),
  };
  return (
    <section className="agent-setup" id="connect">
      <div className="section-heading">
        <span className="eyebrow">BRING YOUR OWN CODING AGENT</span>
        <h2>
          Three steps.
          <br />
          Then let your agent work.
        </h2>
        <p>
          Your existing agent does the coding. HIL402 supplies controlled
          builds, the bench, and measured evidence.
        </p>
      </div>
      <div className="setup-grid">
        <article>
          <span className="step-number">01 / THE REPOSITORY</span>
          <h3>Start from the pinned code.</h3>
          <p>
            One controlled challenge. Changes are accepted only in the BLE
            advertisement source.
          </p>
          <pre>{clone}</pre>
          <CopyValue label="clone commands" value={clone} hidePreview />
        </article>
        <article>
          <span className="step-number">02 / THE CONNECTION</span>
          <h3>Give your agent the tools.</h3>
          <div className="inspect-tabs">
            {Object.keys(configs).map((c) => (
              <button
                key={c}
                aria-pressed={client === c}
                onClick={() => setClient(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <pre>{configs[client]}</pre>
          <CopyValue label="MCP config" value={configs[client]} hidePreview />
          <p className="small">
            Codex: ~/.codex/config.toml · Gemini: ~/.gemini/settings.json
          </p>
          {!judgeUrl && (
            <p className="text-fail">
              MCP endpoint is not configured in this deployment.
            </p>
          )}
        </article>
      </div>
      <article className="prompt-card">
        <div>
          <span className="step-number">03 / THE TASK</span>
          <h3>Copy the complete buyer prompt.</h3>
          <p>
            Two paid measurements. One real repair. A bounded testnet mandate.
          </p>
        </div>
        <CopyValue label="buyer prompt" value={buyerPrompt} hidePreview />
        <details>
          <summary>Read the full prompt</summary>
          <pre>{buyerPrompt}</pre>
        </details>
      </article>
    </section>
  );
}
export function DocsPage() {
  return (
    <section className="container page-section">
      <div className="page-heading">
        <span className="eyebrow">BUILT FOR YOUR AGENT</span>
        <h1>
          The tools.
          <br />
          <em>The exact contract.</em>
        </h1>
        <p>
          Everything needed to discover the lab, repair the pinned firmware, and
          buy a real hardware measurement.
        </p>
        <a
          className="btn btn-secondary"
          href="/agent-guide.txt"
          download="hil402-agent-guide.txt"
        >
          Download agent guide ↓
        </a>
      </div>
      <AgentSetup />
      <div className="docs-layout">
        <aside>
          <a href="#tools">MCP reference</a>
          <a href="#constraints">Build constraints</a>
          <a href="#money">Payments & recovery</a>
          <a href="#offline">When hardware is offline</a>
        </aside>
        <div>
          <section id="tools">
            <span className="eyebrow">STREAMABLE HTTP MCP</span>
            <h2>One source of truth.</h2>
            <p>
              These schemas are shared with the server’s tools/list response.
              Operator credentials are never supplied to your agent.
            </p>
            {PUBLIC_MCP_TOOLS.map((tool) => (
              <details className="tool-doc" key={tool.name}>
                <summary>
                  <code>{tool.name}</code>
                  <span>↗</span>
                </summary>
                <p>{tool.description}</p>
                <pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
              </details>
            ))}
          </section>
          <section id="constraints">
            <h2>A controlled firmware challenge.</h2>
            <p>
              Use the repository and pinned commit above. Submit an LF unified
              diff against that base; only{" "}
              <code>firmware/example/main/ble_adv.c</code> is permitted, with at
              most 40 changed lines and 64 KiB of diff data. No arbitrary
              binaries, repositories, GATT jobs, or uploads.
            </p>
            <p>
              Call <code>precheck_firmware</code> before purchasing. The server
              builds and admits the artifact. Its digest must match the quoted
              and flashed firmware. Expected name: <code>LabSensor</code>;
              recipe: <code>ble.adv</code>; scan window: 5000 ms.
            </p>
            <p>
              Baseline example: <code>{'{"diff":""}'}</code>. Use the returned
              buildId with <code>run_on_hardware</code>. Reuse a returned jobId
              to resume it.
            </p>
          </section>
          <section id="money">
            <h2>You buy the measurement.</h2>
            <p>
              A sponsored session escrows 0.06 TestUSD on Tachi Signet. Each
              valid PASS or FAIL pays the lab 0.02 TestUSD. The contract permits
              two runs. Gas uses separate test sats; visitors supply no keys.
            </p>
            <p>
              Only committed reservations authorize bench access. Infrastructure
              failures receive refunds; uncertain chain writes remain pending.
              Call <code>get_session</code> for refreshed status,{" "}
              <code>claim_timeout</code> for an eligible expired reservation,
              and <code>close_session</code> to return unreserved funds to the
              sponsor.
            </p>
            <p>
              Keep your MCP session handle. A new connection may allocate a
              separate sponsored session. Never initialize again to retry a
              purchase; inspect and resume the original job. An observer link is
              private to its session: share it only with people you want to see
              that run.
            </p>
            <p>
              <code>check_run_cap</code> performs a simulation; it does not
              broadcast a third transaction. The console labels this
              distinction.
            </p>
          </section>
          <section id="offline">
            <h2>No bench? Still understand the result.</h2>
            <p>
              The Simulator demonstrates the missing-name failure and
              repaired-name success without network calls, models, or payments.{" "}
              <code>get_recorded_evidence</code> returns labeled prior
              observations so your agent can diagnose and prepare a patch
              locally. Reconnect when hardware returns to obtain a fresh live
              session.
            </p>
            <p>
              Busy means one other job holds the bench. Unknown means
              availability could not be verified. Pending payment is not
              confirmation. A missing scanner or empty capture is inconclusive
              and cannot establish ADV_NAME_MISSING.
            </p>
          </section>
        </div>
      </div>
    </section>
  );
}
