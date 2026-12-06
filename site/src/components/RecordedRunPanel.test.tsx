import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BENCH_PUBLIC_DATA } from '../data/publicData.ts';
import { RecordedRunPanel } from './RecordedRunPanel.tsx';

describe('RecordedRunPanel (Task 2)', () => {
  it('renders evidence panels, separates measurement from payment, attaches tx proofs and explorer links, labels prepared repairs, and steps through recorded observations', () => {
    render(
      <RecordedRunPanel
        observations={BENCH_PUBLIC_DATA.observations}
        paidReplayComplete={BENCH_PUBLIC_DATA.paidReplayComplete}
        paidReplayNotice={BENCH_PUBLIC_DATA.paidReplayNotice}
        chainProofs={BENCH_PUBLIC_DATA.chainProofs}
      />,
    );

    expect(screen.getByText(/Provenance Boundary/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Complete single-session paid replay/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('heading', { name: /Session 7 Baseline FAIL/i })).toBeInTheDocument();
    expect(screen.getAllByText(/What the chip said/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/What the air contained/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Payment · committed/i)).toBeInTheDocument();

    const s7ReserveLink = screen.getByRole('link', { name: /Reserve \(3d362dc8…f74798\) on Signet Explorer/i });
    expect(s7ReserveLink).toHaveAttribute(
      'href',
      'https://signet.tachibtcscan.com/tx/3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798',
    );
    const s7SettleLink = screen.getByRole('link', { name: /Settle \(340afb56…b5d891\) on Signet Explorer/i });
    expect(s7SettleLink).toHaveAttribute(
      'href',
      'https://signet.tachibtcscan.com/tx/340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891',
    );
    expect(screen.getByText(/2 on-chain tx proofs/i)).toBeInTheDocument();
    expect(screen.getByText(/Block #2105005/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View closeSession\(7\) on Signet Explorer/i })).toHaveAttribute(
      'href',
      'https://signet.tachibtcscan.com/tx/827faee280d4ce4f6bea9221031200e801ffbcf668a34f5bdfde0681d2074427',
    );
    expect(screen.getByRole('link', { name: /View on Sepolia Etherscan/i })).toHaveAttribute(
      'href',
      'https://sepolia.etherscan.io/tx/0x1b86e34216c361b47dffa73c4f123332a6f65853ab0f80dd8f916c49c4c75af4',
    );

    fireEvent.click(screen.getByRole('button', { name: /M5 Infrastructure Refund/i }));
    expect(screen.getByRole('link', { name: /Open Session \(a33d4295…7b20df\) on Signet Explorer/i })).toHaveAttribute(
      'href',
      'https://signet.tachibtcscan.com/tx/a33d4295f840590c1b50a4a993da9b6a61bd48934131faf97b8c78e8617b20df',
    );
    expect(screen.getByRole('link', { name: /Refund \(b9fcdfc5…f87f2c\) on Signet Explorer/i })).toHaveAttribute(
      'href',
      'https://signet.tachibtcscan.com/tx/b9fcdfc588be063b8d55da208219c6bbd52405a7f9c768e036700e918ff87f2c',
    );

    fireEvent.click(screen.getByRole('button', { name: /Session 7 Agent Repair PASS/i }));
    expect(screen.getByRole('heading', { name: /Session 7 Agent Repair PASS/i })).toBeInTheDocument();
    expect(screen.getByText(/0201060a094c616253656e736f72/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /M4 Prepared Repair PASS/i }));
    expect(screen.getAllByText(/Prepared repair/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Hardware-only · no payment fields/i)).toBeInTheDocument();
    expect(screen.getByText(/fields\.name_is_complete = 1/i)).toBeInTheDocument();
  });
});
