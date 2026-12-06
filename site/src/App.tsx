import { useEffect, useRef, useState } from 'react';
import { BENCH_PUBLIC_DATA } from './data/publicData.ts';
import { HeroSection } from './components/HeroSection.tsx';
import { EvidenceDisclosure } from './components/EvidenceDisclosure.tsx';
import { CopyValue } from './components/CopyValue.tsx';
import './styles.css';

export type WorkbenchMode = 'simulator' | 'recorded' | 'live';

const STORAGE_KEY_MODE = 'hil402.workbench.mode';

function readInitialMode(): WorkbenchMode {
  try {
    const saved = window.sessionStorage.getItem(STORAGE_KEY_MODE);
    if (saved === 'simulator' || saved === 'recorded' || saved === 'live') {
      return saved;
    }
  } catch {
    // Ignore storage restriction
  }
  return 'simulator';
}

export function App() {
  const [mode, setMode] = useState<WorkbenchMode>(readInitialMode);
  const [announcement, setAnnouncement] = useState('');
  const [demoModalOpen, setDemoModalOpen] = useState(false);
  const demoButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeModalBtnRef = useRef<HTMLButtonElement | null>(null);

  const paidFailObservation =
    BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'm3-paid-fail') ??
    BENCH_PUBLIC_DATA.observations[0];

  function selectMode(next: WorkbenchMode, reason?: string) {
    setMode(next);
    try {
      window.sessionStorage.setItem(STORAGE_KEY_MODE, next);
    } catch {
      // Ignore storage restriction
    }
    setAnnouncement(reason ?? `Workbench switched to ${next} mode.`);
  }

  function jumpToWorkbench(next: WorkbenchMode) {
    selectMode(next);
    document.getElementById('workbench')?.scrollIntoView({ behavior: 'smooth' });
  }

  useEffect(() => {
    if (!demoModalOpen) return;
    closeModalBtnRef.current?.focus();
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setDemoModalOpen(false);
        demoButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [demoModalOpen]);

  return (
    <div>
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      <header className="topbar">
        <div className="container topbar-inner">
          <a className="brand" href="#top">
            <span className="brand-mark">HIL402</span>
            <span>bench402.eth</span>
          </a>
          <nav className="nav-links" aria-label="Primary navigation">
            <a href="#workbench">Workbench</a>
            <a href="#bring-your-own-agent">Bring your own agent</a>
            <a href="#docs-evidence">Docs &amp; evidence</a>
          </nav>
        </div>
      </header>

      <main id="top">
        <HeroSection
          identity={BENCH_PUBLIC_DATA.identity}
          paidFailObservation={paidFailObservation}
          onTrySimulator={() => jumpToWorkbench('simulator')}
          onInspectRecorded={() => jumpToWorkbench('recorded')}
          onOpenDemoModal={() => setDemoModalOpen(true)}
          demoButtonRef={demoButtonRef}
        />

        <section id="workbench" className="section" aria-labelledby="workbench-heading">
          <div className="container">
            <div className="section-header">
              <div>
                <h2 id="workbench-heading" className="section-title">
                  Workbench
                </h2>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-secondary)' }}>
                  Explore packets locally, inspect recorded bench runs, or start a bounded live agent session.
                </p>
              </div>

              <div className="tablist" role="tablist" aria-label="Workbench mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'simulator'}
                  className="tab-btn"
                  onClick={() => selectMode('simulator')}
                >
                  Simulator
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'recorded'}
                  className="tab-btn"
                  onClick={() => selectMode('recorded')}
                >
                  Recorded run
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'live'}
                  className="tab-btn"
                  onClick={() => selectMode('live')}
                >
                  Live bench
                </button>
              </div>
            </div>

            {mode === 'simulator' && (
              <div className="card" role="tabpanel" aria-label="Simulator">
                <div className="section-header" style={{ marginBottom: 12 }}>
                  <div>
                    <span className="pill pill-sim">Scripted walkthrough · runs in your browser</span>
                    <h3 style={{ margin: '8px 0 4px' }}>{BENCH_PUBLIC_DATA.simulatorScenario.title}</h3>
                    <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>
                      Browser-local prediction only. No hardware, purchase, or model call is required.
                    </p>
                  </div>
                </div>
                <div className="grid-2">
                  <div className="instrument-panel">
                    <div className="instrument-header">
                      <span>What the chip said</span>
                      <span className="pill pill-dark-pass">UART claim</span>
                    </div>
                    <pre className="uart-box">{BENCH_PUBLIC_DATA.simulatorScenario.uartExcerpt}</pre>
                  </div>
                  <div className="instrument-panel">
                    <div className="instrument-header">
                      <span>What the air contained</span>
                      <span className="pill pill-dark-fail">Baseline · 02 01 06</span>
                    </div>
                    <pre className="uart-box">
                      {`Primary PDU: ${BENCH_PUBLIC_DATA.simulatorScenario.baselinePrimaryHex}\nFinding: Flags present. Device name missing.`}
                    </pre>
                  </div>
                </div>
              </div>
            )}

            {mode === 'recorded' && (
              <div role="tabpanel" aria-label="Recorded run">
                <div className="card" style={{ marginBottom: 16 }}>
                  <span className="pill pill-warn">Provenance Boundary</span>
                  <p style={{ margin: '8px 0 0' }}>{BENCH_PUBLIC_DATA.paidReplayNotice}</p>
                </div>

                <div style={{ display: 'grid', gap: 14 }}>
                  {BENCH_PUBLIC_DATA.observations.map((obs) => (
                    <article key={obs.id} className="card">
                      <div className="section-header" style={{ marginBottom: 10 }}>
                        <div>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                            <span
                              className={`pill ${
                                obs.record.outcome === 'PASS'
                                  ? 'pill-pass'
                                  : obs.record.outcome === 'FAIL'
                                    ? 'pill-fail'
                                    : 'pill-warn'
                              }`}
                            >
                              {obs.record.outcome} · {obs.record.finding.code}
                            </span>
                            <span className="pill pill-sim">{obs.environment}</span>
                            {obs.isPreparedRepair && <span className="pill pill-warn">Prepared repair</span>}
                          </div>
                          <h3 style={{ margin: 0 }}>{obs.label}</h3>
                        </div>
                      </div>

                      {obs.summary && <p style={{ margin: '0 0 10px', color: 'var(--ink-secondary)' }}>{obs.summary}</p>}

                      <div className="grid-2">
                        <div className="instrument-panel">
                          <div className="instrument-header">
                            <span>What the chip said</span>
                          </div>
                          <pre className="uart-box">
                            {obs.record.uart?.excerpt.split('\n').slice(-4).join('\n') ?? 'No UART excerpt'}
                          </pre>
                        </div>
                        <div className="instrument-panel">
                          <div className="instrument-header">
                            <span>What the air contained</span>
                          </div>
                          <pre className="uart-box">
                            {obs.record.capture?.primaryPackets[0]
                              ? `${obs.record.capture.primaryPackets[0].payloadHex} (${obs.record.capture.primaryPackets.length} packets · ${obs.record.finding.detail})`
                              : `No capture (${obs.record.finding.detail})`}
                          </pre>
                        </div>
                      </div>

                      <EvidenceDisclosure observation={obs} />
                    </article>
                  ))}
                </div>
              </div>
            )}

            {mode === 'live' && (
              <div className="card" role="tabpanel" aria-label="Live bench">
                <span className="pill pill-warn">Live service status</span>
                <h3 style={{ margin: '8px 0 6px' }}>Live bench sessions</h3>
                <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>
                  Live browser agent sessions connect to the P2 judge service when configured. Simulator and Recorded run
                  remain usable even while offline.
                </p>
              </div>
            )}
          </div>
        </section>

        <section id="bring-your-own-agent" className="section" aria-labelledby="byoa-heading">
          <div className="container">
            <h2 id="byoa-heading" className="section-title">
              Bring your own agent
            </h2>
            <p style={{ color: 'var(--ink-secondary)' }}>
              Connect Claude Code, Gemini CLI, or Codex to the bounded HIL402 MCP server and resolve{' '}
              <code className="mono">{BENCH_PUBLIC_DATA.identity.ensName}</code> live.
            </p>
            <div className="card">
              <div className="kv-label">ENSv2 Target</div>
              <CopyValue label="ENS name" value={BENCH_PUBLIC_DATA.identity.ensName} />
            </div>
          </div>
        </section>

        <section id="docs-evidence" className="section" aria-labelledby="docs-heading">
          <div className="container">
            <h2 id="docs-heading" className="section-title">
              Docs &amp; evidence
            </h2>
            <div className="kv-grid">
              <div className="kv-item">
                <div className="kv-label">ENSv2 Name (Sepolia)</div>
                <CopyValue label="Sepolia ENS" value={BENCH_PUBLIC_DATA.identity.ensName} />
              </div>
              <div className="kv-item">
                <div className="kv-label">SessionGuard (Signet {BENCH_PUBLIC_DATA.identity.signetChainId})</div>
                <CopyValue label="SessionGuard" value={BENCH_PUBLIC_DATA.identity.sessionGuardContract} />
              </div>
              <div className="kv-item">
                <div className="kv-label">TestUSD Token</div>
                <CopyValue label="TestUSD" value={BENCH_PUBLIC_DATA.identity.testUsdContract} />
              </div>
              <div className="kv-item">
                <div className="kv-label">Pinned Example Base Commit</div>
                <CopyValue label="Pinned base" value={BENCH_PUBLIC_DATA.identity.pinnedBaseCommit} />
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="container">
          HIL402 · Bench <span className="mono">{BENCH_PUBLIC_DATA.identity.benchId}</span> · Public static console
          (zero private keys or operator credentials bundled).
        </div>
      </footer>

      {demoModalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setDemoModalOpen(false)}>
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="demo-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="section-header" style={{ marginBottom: 12 }}>
              <h3 id="demo-modal-title" style={{ margin: 0 }}>
                2–4 Minute Demo Walkthrough
              </h3>
              <button
                ref={closeModalBtnRef}
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setDemoModalOpen(false);
                  demoButtonRef.current?.focus();
                }}
              >
                Close
              </button>
            </div>
            <p style={{ color: 'var(--ink-secondary)' }}>
              Recording slot reserved for M5 rehearsal (0:00–0:30 boards &amp; ENS resolve, 0:30–1:20 402 quote &amp;
              paid FAIL, 1:20–2:20 agent diff &amp; paid PASS, 2:20–3:00 RunCapExceeded &amp; bench count).
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setDemoModalOpen(false);
                jumpToWorkbench('recorded');
              }}
            >
              Inspect live M3 receipts now
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
