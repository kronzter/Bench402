import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BENCH_PUBLIC_DATA } from '../data/publicData.ts';
import { SimulatorPanel } from './SimulatorPanel.tsx';

describe('SimulatorPanel (Task 2)', () => {
  const repairedObs = BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'm4-local-repair-pass')!;

  it('keeps "Scripted walkthrough · runs in your browser" visible across steps and steps through UART -> packet -> repair -> prediction -> compare', () => {
    render(<SimulatorPanel scenario={BENCH_PUBLIC_DATA.simulatorScenario} recordedRepair={repairedObs} />);

    expect(screen.getByText('Scripted walkthrough · runs in your browser')).toBeInTheDocument();
    expect(screen.getAllByText(/1\. Read UART claim from Board A/i).length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.getAllByText(/2\. Inspect Board B primary RF capture/i).length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.getAllByText(/3\. Patch advertising builder in ble_adv\.c/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/fields\.name_is_complete = 1/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.getAllByText(/4\. Inspect predicted primary payload bytes/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('02 01 06 0a 09 4c 61 62 53 65 6e 73 6f 72')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.getAllByText(/5\. Compare against recorded hardware capture/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/Prepared repair/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Scripted walkthrough · runs in your browser')).toBeInTheDocument();
  });

  it('supports absent, matching, wrong, and oversized names in the editable packet workbench and resets cleanly', () => {
    render(<SimulatorPanel scenario={BENCH_PUBLIC_DATA.simulatorScenario} recordedRepair={repairedObs} />);

    const input = screen.getByLabelText(/Advertised device name/i);

    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getAllByText(/Simulator prediction/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('sim-finding-code')).toHaveTextContent('ADV_NAME_MISSING');
    expect(screen.getByTestId('sim-hex-output')).toHaveTextContent('02 01 06');

    fireEvent.change(input, { target: { value: 'WrongName' } });
    expect(screen.getByTestId('sim-finding-code')).toHaveTextContent('ADV_NAME_MISMATCH');

    fireEvent.change(input, { target: { value: 'LabSensor' } });
    expect(screen.getByTestId('sim-finding-code')).toHaveTextContent('ADV_NAME_MATCH');
    expect(screen.getByTestId('sim-hex-output')).toHaveTextContent('02 01 06 0a 09 4c 61 62 53 65 6e 73 6f 72');

    const highlighted = screen.getAllByTestId('sim-byte-name-value');
    expect(highlighted.map((el) => el.textContent?.slice(0, 2))).toEqual([
      '4C',
      '61',
      '62',
      '53',
      '65',
      '6E',
      '73',
      '6F',
      '72',
    ]);

    fireEvent.change(input, { target: { value: 'A'.repeat(28) } });
    expect(screen.getByTestId('sim-oversized-warning')).toHaveTextContent(/31-byte/i);

    fireEvent.click(screen.getByRole('button', { name: 'Reset simulator' }));
    expect((input as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: /1\. Read UART claim from Board A/i })).toHaveAttribute(
      'aria-current',
      'step',
    );
  });
});
