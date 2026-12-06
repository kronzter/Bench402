import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BENCH_PUBLIC_DATA } from '../data/publicData.ts';
import { RecordedRunPanel } from './RecordedRunPanel.tsx';

describe('RecordedRunPanel (Task 2)', () => {
  it('renders evidence panels, separates measurement from payment, labels prepared repairs, and steps through recorded observations', () => {
    render(
      <RecordedRunPanel
        observations={BENCH_PUBLIC_DATA.observations}
        paidReplayComplete={BENCH_PUBLIC_DATA.paidReplayComplete}
        paidReplayNotice={BENCH_PUBLIC_DATA.paidReplayNotice}
      />,
    );

    expect(screen.getByText(/Provenance Boundary/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Complete single-session paid replay/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('heading', { name: /Session 7 Baseline FAIL/i })).toBeInTheDocument();
    expect(screen.getAllByText(/What the chip said/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/What the air contained/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Payment · committed/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Session 7 Agent Repair PASS/i }));
    expect(screen.getByRole('heading', { name: /Session 7 Agent Repair PASS/i })).toBeInTheDocument();
    expect(screen.getByText(/0201060a094c616253656e736f72/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /M4 Prepared Repair PASS/i }));
    expect(screen.getAllByText(/Prepared repair/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Hardware-only · no payment fields/i)).toBeInTheDocument();
    expect(screen.getByText(/fields\.name_is_complete = 1/i)).toBeInTheDocument();
  });
});
