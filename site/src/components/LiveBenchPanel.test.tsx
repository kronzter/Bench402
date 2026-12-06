import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveBenchPanel } from './LiveBenchPanel.tsx';

describe('LiveBenchPanel (Task 3 & 4)', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('displays Live sessions unavailable when bench is Available but sponsorship/capacity is missing', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'Available',
          lastCheckedAt: '2026-12-06T07:10:00.000Z',
          hardwareDispatchAvailable: true,
          liveSessionsAvailable: false,
          sponsorRemainingSessions: 0,
          reason: 'Live sessions unavailable: sponsored allowance exhausted',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    render(<LiveBenchPanel judgeServiceUrl="https://judge.example.test" fetcher={fetcher as unknown as typeof fetch} />);

    expect(await screen.findByText('Available')).toBeInTheDocument();
    expect(screen.getByText('Live sessions unavailable')).toBeInTheDocument();
    expect(screen.getByText(/sponsored allowance exhausted/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start live agent session' })).toBeDisabled();
  });

  it('starts a session, polls timeline/measurements/diff/pending payment, and reattaches across reload without launching a second agent', async () => {
    const snapshot = {
      kind: 'live',
      visitorSessionId: 'a'.repeat(32),
      signetSessionId: '12',
      availability: {
        status: 'Available',
        lastCheckedAt: '2026-12-06T07:12:00.000Z',
        hardwareDispatchAvailable: true,
        liveSessionsAvailable: true,
      },
      workflowStatus: 'completed',
      remainingAtomic: '20000',
      spentAtomic: '40000',
      runCount: 2,
      maxRuns: 2,
      proposedDiff: 'diff --git a/firmware/example/main/ble_adv.c b/firmware/example/main/ble_adv.c\n+fields.name_is_complete = 1;\n',
      timeline: [
        {
          id: 't1',
          at: '2026-12-06T07:12:05.000Z',
          kind: 'tool',
          title: 'Build REJECTED',
          detail: 'DIFF_POLICY: only firmware/example/main/ble_adv.c may change',
        },
      ],
      measurements: [
        {
          jobId: 'p2-m5-01',
          runId: '1',
          outcome: 'FAIL',
          findingCode: 'ADV_NAME_MISSING',
          findingDetail: 'Missing local name',
          primaryHex: '020106',
          paymentState: 'settled',
        },
        {
          jobId: 'p2-m5-02',
          runId: '2',
          outcome: 'PASS',
          findingCode: 'ADV_NAME_MATCH',
          findingDetail: 'Matched LabSensor',
          primaryHex: '0201060a094c616253656e736f72',
          paymentState: 'pending',
        },
      ],
      capSimulation: {
        revertData: '0xcd270357',
        revertName: 'RunCapExceeded',
      },
    };

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/availability')) {
        return new Response(
          JSON.stringify({
            status: 'Available',
            lastCheckedAt: '2026-12-06T07:12:00.000Z',
            hardwareDispatchAvailable: true,
            liveSessionsAvailable: true,
            sponsorRemainingSessions: 2,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/sessions') && init?.method === 'POST') {
        return new Response(JSON.stringify({ ...snapshot, workflowStatus: 'idle', measurements: [], timeline: [] }), {
          status: 201,
        });
      }
      if (url.endsWith(`/api/sessions/${'a'.repeat(32)}/start`) && init?.method === 'POST') {
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }
      if (url.endsWith(`/api/sessions/${'a'.repeat(32)}`)) {
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }
      throw Error(`Unexpected fetch ${url}`);
    });

    const { unmount } = render(
      <LiveBenchPanel judgeServiceUrl="https://judge.example.test" fetcher={fetcher as unknown as typeof fetch} />,
    );

    const startBtn = await screen.findByRole('button', { name: 'Start live agent session' });
    fireEvent.click(startBtn);

    expect(await screen.findByText(/DIFF_POLICY/i)).toBeInTheDocument();
    expect(screen.getByText(/fields\.name_is_complete = 1/i)).toBeInTheDocument();
    expect(screen.getByText(/0xcd270357/)).toBeInTheDocument();
    expect(screen.getByText(/Payment pending reconciliation/i)).toBeInTheDocument();

    // Unmount and remount (simulating browser reload / reconnect): must reattach via GET without calling POST /start again
    unmount();
    const callsBeforeRemount = fetcher.mock.calls.length;
    render(<LiveBenchPanel judgeServiceUrl="https://judge.example.test" fetcher={fetcher as unknown as typeof fetch} />);

    await waitFor(() => {
      expect(screen.getByText(/p2-m5-02/)).toBeInTheDocument();
    });
    const newPostStartCalls = fetcher.mock.calls
      .slice(callsBeforeRemount)
      .filter((c) => String(c[0]).endsWith('/start'));
    expect(newPostStartCalls).toHaveLength(0);
  });
});
