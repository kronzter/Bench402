import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { LiveBenchPanel } from "./LiveBenchPanel.tsx";
describe("own-agent observer", () => {
  it("offers simulation offline and keeps observation independent of new funding", async () => {
    history.replaceState({}, "", "/live");
    const fetcher = vi.fn(
      async (url: string | URL | Request) =>
        new Response(
          JSON.stringify(
            String(url).endsWith("/api/availability")
              ? {
                  status: "Offline",
                  liveSessionsAvailable: false,
                  reason: "Bench unavailable",
                }
              : {
                  signetSessionId: "7",
                  runCount: 1,
                  maxRuns: 2,
                  remainingAtomic: "40000",
                  measurements: [],
                  timeline: [],
                  workflowStatus: "idle",
                },
          ),
        ),
    ) as unknown as typeof fetch;
    render(
      <LiveBenchPanel judgeServiceUrl="http://judge.local" fetcher={fetcher} />,
    );
    expect(await screen.findByText("Bench offline")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Explore the simulator ↗" }),
    ).toHaveAttribute("href", "/simulator");
    fireEvent.change(screen.getByLabelText("Your observer session ID"), {
      target: { value: "a".repeat(32) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Observe ↗" }));
    await waitFor(() =>
      expect(screen.getByText("1 / 2 runs")).toBeInTheDocument(),
    );
    expect(fetcher).not.toHaveBeenCalledWith(
      expect.stringContaining("/start"),
      expect.anything(),
    );
  });
});
