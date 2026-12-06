import { useCallback, useEffect, useState } from 'react';
import type { BenchAvailabilityStatus, LiveSessionSnapshot } from '../data/types.ts';
import { CopyValue } from './CopyValue.tsx';

const STORAGE_KEY_VISITOR = 'hil402.live.visitorSessionId';

interface LiveBenchPanelProps {
  judgeServiceUrl?: string;
  fetcher?: typeof fetch;
  onAnnounce?: (msg: string) => void;
}

interface AvailabilityResponse {
  status: BenchAvailabilityStatus;
  lastCheckedAt: string | null;
  hardwareDispatchAvailable: boolean | null;
  liveSessionsAvailable: boolean;
  sponsorRemainingSessions?: number;
  reason?: string;
}

function paymentLabel(state?: string): string {
  if (state === 'pending') return 'Payment pending reconciliation';
  if (state === 'settled') return 'Payment settled (RunSettled)';
  if (state === 'refunded') return 'Payment refunded (RunRefunded)';
  if (state === 'timeout_claimable') return 'Lease expired (claimTimeout available)';
  return 'Reservation active';
}

export function LiveBenchPanel({ judgeServiceUrl, fetcher = fetch, onAnnounce }: LiveBenchPanelProps) {
  const baseUrl = (judgeServiceUrl ?? import.meta.env.VITE_JUDGE_SERVICE_URL ?? '').replace(/\/+$/, '');
  const [availability, setAvailability] = useState<AvailabilityResponse>({
    status: baseUrl ? 'Unknown' : 'Offline',
    lastCheckedAt: null,
    hardwareDispatchAvailable: null,
    liveSessionsAvailable: false,
    reason: baseUrl
      ? 'Checking live availability…'
      : 'Live sessions unavailable: P2 judge service URL (VITE_JUDGE_SERVICE_URL) is not configured.',
  });
  const [session, setSession] = useState<LiveSessionSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const refreshAvailability = useCallback(async () => {
    if (!baseUrl) return;
    try {
      const res = await fetcher(`${baseUrl}/api/availability`);
      if (!res.ok) {
        setAvailability({
          status: 'Unknown',
          lastCheckedAt: new Date().toISOString(),
          hardwareDispatchAvailable: null,
          liveSessionsAvailable: false,
          reason: `Live sessions unavailable: availability endpoint returned HTTP ${res.status}`,
        });
        return;
      }
      const data = (await res.json()) as AvailabilityResponse;
      setAvailability(data);
    } catch {
      setAvailability({
        status: 'Unknown',
        lastCheckedAt: new Date().toISOString(),
        hardwareDispatchAvailable: null,
        liveSessionsAvailable: false,
        reason: 'Unknown availability: failed to reach P2 judge service.',
      });
    }
  }, [baseUrl, fetcher]);

  const fetchSession = useCallback(
    async (visitorSessionId: string) => {
      if (!baseUrl) return null;
      const res = await fetcher(`${baseUrl}/api/sessions/${visitorSessionId}`);
      if (!res.ok) {
        if (res.status === 404) {
          window.sessionStorage.removeItem(STORAGE_KEY_VISITOR);
        }
        return null;
      }
      const snap = (await res.json()) as LiveSessionSnapshot;
      setSession(snap);
      return snap;
    },
    [baseUrl, fetcher],
  );

  useEffect(() => {
    void refreshAvailability();
    const savedId = window.sessionStorage.getItem(STORAGE_KEY_VISITOR);
    if (baseUrl && savedId && /^[0-9a-f]{32}$/.test(savedId)) {
      void fetchSession(savedId);
    }
  }, [baseUrl, fetchSession, refreshAvailability]);

  useEffect(() => {
    if (!baseUrl || !session || session.workflowStatus !== 'running') return;
    const timer = window.setInterval(() => {
      void fetchSession(session.visitorSessionId);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [baseUrl, session, fetchSession]);

  async function handleStartSession() {
    if (!baseUrl) return;
    setBusy(true);
    setErrorText(null);
    try {
      let current = session;
      if (!current) {
        const createRes = await fetcher(`${baseUrl}/api/sessions`, { method: 'POST' });
        const createdBody = (await createRes.json()) as LiveSessionSnapshot & { error?: string };
        if (!createRes.ok) {
          throw new Error(createdBody.error ?? `Failed to allocate live session (${createRes.status})`);
        }
        window.sessionStorage.setItem(STORAGE_KEY_VISITOR, createdBody.visitorSessionId);
        current = createdBody;
        setSession(createdBody);
      }

      const startRes = await fetcher(`${baseUrl}/api/sessions/${current.visitorSessionId}/start`, {
        method: 'POST',
      });
      const started = (await startRes.json()) as LiveSessionSnapshot & { error?: string };
      if (!startRes.ok) {
        throw new Error(started.error ?? `Failed to start workflow (${startRes.status})`);
      }
      setSession(started);
      onAnnounce?.(`Live agent workflow ${started.workflowStatus}.`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleResetExploration() {
    if (!baseUrl || !session) return;
    setBusy(true);
    try {
      const res = await fetcher(`${baseUrl}/api/sessions/${session.visitorSessionId}/reset`, { method: 'POST' });
      if (res.ok) {
        setSession((await res.json()) as LiveSessionSnapshot);
        onAnnounce?.('Local live view reset; paid receipts and Signet mandate preserved.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseSession() {
    if (!baseUrl || !session) return;
    setBusy(true);
    try {
      const res = await fetcher(`${baseUrl}/api/sessions/${session.visitorSessionId}/close`, { method: 'POST' });
      if (res.ok) {
        setSession((await res.json()) as LiveSessionSnapshot);
        onAnnounce?.('Signet session closed.');
      }
    } finally {
      setBusy(false);
    }
  }

  const statusPillClass =
    availability.status === 'Available'
      ? 'pill-pass'
      : availability.status === 'Busy'
        ? 'pill-warn'
        : 'pill-fail';

  return (
    <div className="card" role="tabpanel" aria-label="Live bench">
      <div className="section-header" style={{ marginBottom: 12 }}>
        <div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
            <span className={`pill ${statusPillClass}`}>{availability.status}</span>
            {availability.lastCheckedAt && (
              <span className="mono" style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                Last checked {availability.lastCheckedAt}
              </span>
            )}
          </div>
          <h3 style={{ margin: '4px 0 4px' }}>Live browser coding agent</h3>
          <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>
            Allocates an anonymous 0.06 TestUSD Signet session (2-run cap, 0.02/test) and runs a headless coding agent
            inside an isolated challenge checkout.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" disabled={!baseUrl || busy} onClick={() => void refreshAvailability()}>
            Refresh availability
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!baseUrl || !availability.liveSessionsAvailable || busy}
            onClick={() => void handleStartSession()}
          >
            {session ? 'Resume / inspect live agent' : 'Start live agent session'}
          </button>
        </div>
      </div>

      {!availability.liveSessionsAvailable && (
        <div className="card" style={{ background: 'var(--bg-surface)', marginBottom: 14 }}>
          <span className="pill pill-warn">Live sessions unavailable</span>
          <p style={{ margin: '6px 0 0', color: 'var(--ink-secondary)' }}>
            {availability.reason ?? 'Live sessions unavailable right now. Use Simulator or Recorded run above.'}
          </p>
        </div>
      )}

      {errorText && (
        <div className="card" style={{ background: 'var(--fail-bg)', color: 'var(--fail-ink)', marginBottom: 14 }}>
          <strong>Live session notice:</strong> {errorText}
        </div>
      )}

      {session && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="kv-grid">
            <div className="kv-item">
              <div className="kv-label">Visitor handle</div>
              <CopyValue label="Visitor session" value={session.visitorSessionId} />
            </div>
            <div className="kv-item">
              <div className="kv-label">Signet session</div>
              <span className="mono">
                Session {session.signetSessionId ?? 'pending'} · {session.runCount} / {session.maxRuns} runs
              </span>
            </div>
            <div className="kv-item">
              <div className="kv-label">Mandate balance</div>
              <span className="mono">
                {session.remainingAtomic} atomic TestUSD remaining ({session.spentAtomic} spent)
              </span>
            </div>
            <div className="kv-item">
              <div className="kv-label">Workflow status</div>
              <span className="pill pill-sim">{session.workflowStatus}</span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleResetExploration()}>
              Start over
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleCloseSession()}>
              Close Signet session
            </button>
          </div>

          {session.timeline.length > 0 && (
            <div className="card" style={{ background: 'var(--bg-surface)' }}>
              <h4 style={{ margin: '0 0 10px' }}>Sanitized agent &amp; tool timeline</h4>
              <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8 }}>
                {session.timeline.map((ev) => (
                  <li key={ev.id}>
                    <strong>{ev.title}</strong>{' '}
                    <span className="mono" style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                      ({ev.kind} · {ev.at})
                    </span>
                    <div style={{ fontSize: '0.88rem', color: 'var(--ink-secondary)' }}>{ev.detail}</div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {session.proposedDiff && (
            <div className="instrument-panel">
              <div className="instrument-header">
                <span>Agent-proposed diff</span>
                <span className="pill pill-dark-pass">firmware/example/main/ble_adv.c</span>
              </div>
              <pre className="uart-box">{session.proposedDiff}</pre>
            </div>
          )}

          {session.measurements.length > 0 && (
            <div style={{ display: 'grid', gap: 12 }}>
              {session.measurements.map((m) => (
                <article key={m.jobId} className="card" style={{ background: 'var(--bg-surface)' }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span className={`pill ${m.outcome === 'PASS' ? 'pill-pass' : 'pill-fail'}`}>
                      {m.outcome} · {m.findingCode}
                    </span>
                    <span className="pill pill-sim">{paymentLabel(m.paymentState)}</span>
                  </div>
                  <div className="mono" style={{ fontSize: '0.82rem', marginBottom: 6 }}>
                    jobId: {m.jobId} · runId: {m.runId ?? 'n/a'} · primary: {m.primaryHex ?? 'none'}
                  </div>
                  <div style={{ fontSize: '0.88rem', color: 'var(--ink-secondary)' }}>{m.findingDetail}</div>
                </article>
              ))}
            </div>
          )}

          {session.capSimulation && (
            <div className="card" style={{ background: 'var(--bg-surface)' }}>
              <span className="pill pill-warn">2-Run Cap Verification</span>
              <p style={{ margin: '6px 0 0', fontSize: '0.9rem' }}>
                3rd-attempt quote simulated <code className="mono">{session.capSimulation.revertName}</code> (
                <code className="mono">{session.capSimulation.revertData}</code>) with{' '}
                <code className="mono">{session.remainingAtomic}</code> atomic TestUSD still available and execution
                count = {session.runCount}.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
