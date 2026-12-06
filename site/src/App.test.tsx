import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.tsx';

describe('HIL402 App (Task 1 shell & evidence boundary)', () => {
  it('renders the hero comparison, missing-name marker outside bytes, and navigation anchors', () => {
    render(<App />);

    expect(screen.getByRole('heading', { name: /The chip says it's fine\. The air disagrees\./i })).toBeInTheDocument();
    expect(
      screen.getByText(/Coding agents can write firmware\. HIL402 lets them pay a real lab to measure what their code does\./i),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/advertising started/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Flags present\. Device name missing\./i).length).toBeGreaterThanOrEqual(1);

    const capturedBytes = screen.getByTestId('hero-captured-bytes');
    expect(capturedBytes).toHaveTextContent('02');
    expect(capturedBytes).toHaveTextContent('01');
    expect(capturedBytes).toHaveTextContent('06');
    expect(capturedBytes).not.toHaveTextContent(/missing/i);

    const missingMarker = screen.getByTestId('hero-missing-name-marker');
    expect(missingMarker).toHaveTextContent(/Complete Local Name \(0x09\) missing/i);
    expect(capturedBytes.contains(missingMarker)).toBe(false);

    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getByRole('link', { name: 'Workbench' })).toHaveAttribute('href', '#workbench');
    expect(within(nav).getByRole('link', { name: 'Bring your own agent' })).toHaveAttribute(
      'href',
      '#bring-your-own-agent',
    );
    expect(within(nav).getByRole('link', { name: 'Docs & evidence' })).toHaveAttribute('href', '#docs-evidence');

    expect(screen.getByRole('button', { name: 'Try the simulator' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Bring your own agent' }).length).toBe(2);
    expect(screen.getByRole('button', { name: 'Watch the demo' })).toBeInTheDocument();
  });

  it('shows Recorded run visibility from first frame and opens Workbench on Simulator by default', () => {
    render(<App />);

    const simTab = screen.getByRole('tab', { name: 'Simulator' });
    const recTab = screen.getByRole('tab', { name: 'Recorded run' });
    const liveTab = screen.getByRole('tab', { name: 'Live bench' });

    expect(simTab).toHaveAttribute('aria-selected', 'true');
    expect(recTab).toHaveAttribute('aria-selected', 'false');
    expect(liveTab).toHaveAttribute('aria-selected', 'false');

    expect(screen.getByTestId('first-frame-recorded-summary')).toHaveTextContent('p2-m3-live-fail-01');

    fireEvent.click(recTab);
    expect(recTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: /M3 Paid Baseline FAIL/i })).toBeInTheDocument();
  });

  it('provides a selectable-text fallback when clipboard access fails', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard blocked'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<App />);
    const copyButtons = screen.getAllByRole('button', { name: /Copy/i });
    fireEvent.click(copyButtons[0]);

    expect(await screen.findByText(/Clipboard unavailable — select text below to copy/i)).toBeInTheDocument();
  });
});
