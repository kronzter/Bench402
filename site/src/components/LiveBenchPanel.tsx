import { PacketByteGrid } from "./PacketByteGrid.tsx";
import { decodePrimaryAdvHex } from "../sim/bleAdv.ts";
import { shortHash, signetTxUrl } from "../data/explorers.ts";
import { useCallback, useEffect, useState } from "react";
import type { LiveSessionSnapshot } from "../data/types.ts";

interface Availability {
  status: string;
  reason?: string;
  lastCheckedAt?: string;
  liveSessionsAvailable?: boolean;
}
export function LiveBenchPanel({
  judgeServiceUrl,
  fetcher = fetch,
  onAnnounce,
}: {
  judgeServiceUrl?: string;
  fetcher?: typeof fetch;
  onAnnounce?: (s: string) => void;
}) {
  const base = (
    judgeServiceUrl ??
    import.meta.env.VITE_JUDGE_SERVICE_URL ??
    ""
  ).replace(/\/+$/, "");
  const [availability, setAvailability] = useState<Availability>({
    status: "Unknown",
    reason: base
      ? "Checking the physical bench…"
      : "Live service is not configured.",
  });
  const [session, setSession] = useState<LiveSessionSnapshot | null>(null);
  const [handle, setHandle] = useState(
    () => new URLSearchParams(window.location.search).get("session") ?? "",
  );
  const [watching, setWatching] = useState(
    () => new URLSearchParams(window.location.search).get("session") ?? "",
  );
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    if (!base) return;
    try {
      const r = await fetcher(`${base}/api/availability`, {
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw Error("Availability service unavailable");
      setAvailability(await r.json());
    } catch {
      setAvailability({
        status: "Unknown",
        reason:
          "Could not reach the live service. Try the simulator while the bench reconnects.",
      });
    }
  }, [base, fetcher]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 20000);
    return () => clearInterval(timer);
  }, [refresh]);
  useEffect(() => {
    if (!base || !/^[0-9a-f]{32}$/.test(watching)) return;
    let alive = true;
    let timer: number;
    async function poll() {
      try {
        const r = await fetcher(`${base}/api/sessions/${watching}`, {
          signal: AbortSignal.timeout(15000),
        });
        const body = await r.json();
        if (!r.ok) throw Error(body.error || "Session not found");
        if (alive) {
          setSession(body);
          setError("");
        }
      } catch (e) {
        if (alive)
          setError(
            e instanceof Error ? e.message : "Could not refresh session",
          );
      }
      if (alive) timer = window.setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [base, watching, fetcher]);
  function observe() {
    if (!/^[0-9a-f]{32}$/.test(handle)) {
      setError(
        "Use the 32-character observer session ID returned by get_session.",
      );
      return;
    }
    setWatching(handle);
    history.replaceState({}, "", `/live?session=${handle}`);
    onAnnounce?.("Watching your agent session.");
  }
  return (
    <section className="live-console">
      <div className="availability-strip">
        <div>
          <span className={`status-orb ${availability.status.toLowerCase()}`} />
          <strong>
            {availability.status === "Available"
              ? "Bench online"
              : `Bench ${availability.status.toLowerCase()}`}
          </strong>
          <span>
            {availability.reason ||
              (availability.status === "Busy"
                ? "One job at a time. Your current session remains inspectable."
                : "Two boards. Real radio measurements.")}
          </span>
        </div>
        <button className="text-button" onClick={() => void refresh()}>
          Refresh ↻
        </button>
      </div>
      {availability.status !== "Available" && (
        <div className="offline-message">
          <p>
            The experiment is always available. Physical runs resume when the
            bench is ready.
          </p>
          <a className="btn btn-secondary" href="/simulator">
            Explore the simulator ↗
          </a>
        </div>
      )}
      <div className="observer-heading">
        <div>
          <span className="eyebrow">SESSION OBSERVER</span>
          <h2>Watch your agent work.</h2>
          <p>
            Connect MCP below, then open the observer link returned by{" "}
            <code>get_session</code>.
          </p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            observe();
          }}
        >
          <label htmlFor="session-id">Your observer session ID</label>
          <div>
            <input
              id="session-id"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="Paste your session ID"
              autoComplete="off"
              spellCheck={false}
            />
            <button className="btn btn-primary" disabled={!base}>
              Observe ↗
            </button>
          </div>
        </form>
      </div>
      {error && (
        <p role="alert" className="text-fail">
          {error}
        </p>
      )}
      {session ? (
        <>
          <div className="live-budget">
            <span>
              Session <code>{session.signetSessionId || "pending"}</code>
            </span>
            <span>
              {session.runCount} / {session.maxRuns} runs
            </span>
            <span>
              {(Number(session.remainingAtomic) / 1e6).toFixed(2)} TestUSD
              available
            </span>
            <span>{session.workflowStatus}</span>
          </div>
          {session.proposedDiff && (
            <details className="live-diff">
              <summary>Inspect the buyer’s firmware repair</summary>
              <pre className="patch">{session.proposedDiff}</pre>
            </details>
          )}
          <div className="live-results">
            {session.measurements.map((m) => (
              <article className="measurement-card" key={m.jobId}>
                <div className="inspector-top">
                  <span
                    className={`status-badge ${m.outcome === "PASS" ? "pass" : "fail"}`}
                  >
                    {m.outcome}
                  </span>
                  <span className="payment-label">
                    Payment: {m.paymentState || "pending"}
                  </span>
                </div>
                <h3>{m.findingCode}</h3>
                <p>{m.findingDetail}</p>
                {(m.reserveTx || m.terminalTx) && (
                  <div className="tx-links-row" aria-label="Live measurement transaction links">
                    {m.reserveTx && (
                      <a
                        className="btn btn-sm tx-explorer-link"
                        href={signetTxUrl(m.reserveTx)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Reserve ({shortHash(m.reserveTx, 8, 6)}) on Signet Explorer ↗
                      </a>
                    )}
                    {m.terminalTx && (
                      <a
                        className="btn btn-sm tx-explorer-link"
                        href={signetTxUrl(m.terminalTx)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {m.paymentState === "refunded" ? "Refund" : "Settlement"} (
                        {shortHash(m.terminalTx, 8, 6)}) on Signet Explorer ↗
                      </a>
                    )}
                  </div>
                )}
                <div className="two-readouts">
                  <div>
                    <span className="eyebrow">BOARD A · UART</span>
                    <pre>{m.uartExcerpt || "Awaiting UART evidence"}</pre>
                  </div>
                  <div>
                    <span className="eyebrow">BOARD B · PRIMARY RADIO</span>
                    {m.primaryHex ? (
                      <PacketByteGrid
                        inspection={decodePrimaryAdvHex(
                          m.primaryHex,
                          "LabSensor",
                        )}
                        expectedName="LabSensor"
                      />
                    ) : (
                      <p>Awaiting attributable capture</p>
                    )}
                  </div>
                </div>
                <details>
                  <summary>Inspect identifiers & payment references</summary>
                  <pre>{JSON.stringify(m, null, 2)}</pre>
                </details>
              </article>
            ))}
          </div>
          <div className="live-timeline" aria-live="polite">
            {session.timeline.length ? (
              session.timeline.map((t) => (
                <div key={t.id}>
                  <span className="timeline-dot" />
                  <div>
                    <strong>{t.title}</strong>
                    <p>{t.detail}</p>
                  </div>
                </div>
              ))
            ) : (
              <p>Your agent’s first tool call will appear here.</p>
            )}
          </div>
          {session.capSimulation && (
            <p className="cap-message">
              Third purchase simulation: {session.capSimulation.revertName} ·{" "}
              {session.capSimulation.revertData}. No broadcast.
            </p>
          )}
        </>
      ) : (
        <div className="observer-empty">
          <span className="observer-symbol">⌁</span>
          <p>
            Your agent takes the actions.
            <br />
            <strong>This is where you see the evidence.</strong>
          </p>
          <span className="eyebrow">DISCOVER → MEASURE → REPAIR → RETEST</span>
        </div>
      )}
    </section>
  );
}
