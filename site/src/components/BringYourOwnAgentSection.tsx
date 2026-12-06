import { useState } from 'react';
import { CopyValue } from './CopyValue.tsx';

interface BringYourOwnAgentSectionProps {
  ensName: string;
  pinnedBase: string;
  mcpEndpoint?: string;
  challengeRepoUrl?: string;
}

type ClientTab = 'claude' | 'gemini' | 'codex';

export function BringYourOwnAgentSection({
  ensName,
  pinnedBase,
  mcpEndpoint,
  challengeRepoUrl,
}: BringYourOwnAgentSectionProps) {
  const [client, setClient] = useState<ClientTab>('claude');

  const resolvedMcp =
    mcpEndpoint ??
    (import.meta.env.VITE_JUDGE_SERVICE_URL
      ? `${import.meta.env.VITE_JUDGE_SERVICE_URL.replace(/\/+$/, '')}/mcp`
      : 'https://judge.bench402.dev/mcp');

  const resolvedRepo =
    challengeRepoUrl ??
    import.meta.env.VITE_CHALLENGE_REPO_URL ??
    'https://github.com/kronzter/bench402';

  const setupConfigs: Record<ClientTab, { label: string; fileHint: string; snippet: string }> = {
    claude: {
      label: 'Claude Code',
      fileHint: 'CLI command or project .mcp.json',
      snippet: `claude mcp add --transport http bench402 ${resolvedMcp}`,
    },
    gemini: {
      label: 'Gemini CLI',
      fileHint: '~/.gemini/settings.json',
      snippet: JSON.stringify(
        {
          mcpServers: {
            bench402: {
              httpUrl: resolvedMcp,
            },
          },
        },
        null,
        2,
      ),
    },
    codex: {
      label: 'Codex',
      fileHint: '~/.codex/config.toml',
      snippet: `[mcp_servers.bench402]\nurl = "${resolvedMcp}"`,
    },
  };

  const sharedPrompt = [
    `Work in the challenge checkout (${resolvedRepo} at base ${pinnedBase}) and resolve ${ensName} via the bench402 MCP server.`,
    '1. Call resolve_lab, then precheck_firmware with diff "" and run_on_hardware to capture a baseline ble.adv measurement expecting "LabSensor".',
    '2. Inspect the finding (compare UART vs primary RF bytes).',
    '3. Edit only firmware/example/main/ble_adv.c (LF endings, <= 40 changed lines), generate an LF unified diff, call precheck_firmware, and retest via run_on_hardware.',
    '4. Stop once the 2-run / 0.06 TestUSD spending limit is reached and summarize job IDs, digests, and settlement states.',
    '5. If the physical bench is offline, call get_recorded_evidence to diagnose the labeled recorded failure (p2-m3-live-fail-01), apply your fix locally in firmware/example/main/ble_adv.c, and output a concise resume prompt identifying the patch awaiting fresh measurement.',
  ].join('\n');

  const activeConfig = setupConfigs[client];

  return (
    <section id="bring-your-own-agent" className="section" aria-labelledby="byoa-heading">
      <div className="container">
        <div className="section-header">
          <div>
            <h2 id="byoa-heading" className="section-title">
              Bring your own agent
            </h2>
            <p style={{ margin: '4px 0 0', color: 'var(--ink-secondary)' }}>
              Connect Claude Code, Gemini CLI, or Codex over public Streamable HTTP MCP and run the exact same bounded
              buyer workflow.
            </p>
          </div>
          <div className="tablist" role="tablist" aria-label="MCP client setups">
            <button
              type="button"
              role="tab"
              aria-selected={client === 'claude'}
              className="tab-btn"
              onClick={() => setClient('claude')}
            >
              Claude Code
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={client === 'gemini'}
              className="tab-btn"
              onClick={() => setClient('gemini')}
            >
              Gemini CLI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={client === 'codex'}
              className="tab-btn"
              onClick={() => setClient('codex')}
            >
              Codex
            </button>
          </div>
        </div>

        <div className="grid-2">
          <div className="card">
            <div className="kv-label">
              {activeConfig.label} setup ({activeConfig.fileHint})
            </div>
            <pre className="uart-box" style={{ marginTop: 8, marginBottom: 10 }}>
              {activeConfig.snippet}
            </pre>
            <CopyValue label={`${activeConfig.label} config`} value={activeConfig.snippet} hidePreview />
            <div style={{ marginTop: 12, fontSize: '0.84rem', color: 'var(--ink-secondary)' }}>
              Challenge checkout: <code className="mono">{resolvedRepo}</code> @{' '}
              <code className="mono">{pinnedBase.slice(0, 12)}…</code>
            </div>
          </div>

          <div className="card">
            <div className="kv-label">Shared judge prompt</div>
            <pre className="uart-box" data-testid="byoa-shared-prompt" style={{ marginTop: 8, marginBottom: 10 }}>
              {sharedPrompt}
            </pre>
            <CopyValue label="Shared judge prompt" value={sharedPrompt} hidePreview />
          </div>
        </div>
      </div>
    </section>
  );
}
