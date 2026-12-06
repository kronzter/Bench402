import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { SimulatorPanel } from "./SimulatorPanel.tsx";
import { BENCH_PUBLIC_DATA } from "../data/publicData.ts";
describe("two-build experiment", () => {
  it("measures FAIL and PASS, pays both and blocks the third simulated run", () => {
    vi.useFakeTimers();
    render(<SimulatorPanel scenario={BENCH_PUBLIC_DATA.simulatorScenario} />);
    function finish() {
      for (let i = 0; i < 5; i++) act(() => vi.advanceTimersByTime(500));
    }
    fireEvent.click(
      screen.getByRole("button", { name: "Run simulated test ↗" }),
    );
    finish();
    expect(screen.getByText("ADV_NAME_MISSING")).toBeInTheDocument();
    expect(screen.getByText(/Run 1: FAIL · lab paid 0.02/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Repaired name" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Run simulated test ↗" }),
    );
    finish();
    expect(screen.getByText("ADV_NAME_MATCH")).toBeInTheDocument();
    expect(screen.getByText(/Run 2: PASS · lab paid 0.02/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Try a third purchase ↗" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("RunCapExceeded");
    fireEvent.click(screen.getByRole("button", { name: "Reset experiment ↺" }));
    expect(
      screen.getByRole("button", { name: "Missing name" }),
    ).toHaveAttribute("aria-pressed", "true");
    vi.useRealTimers();
  });
});
