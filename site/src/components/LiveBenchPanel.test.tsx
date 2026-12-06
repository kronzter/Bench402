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

  it("renders direct Signet Explorer hyperlinks on live measurements with reserveTx and terminalTx", async () => {
    history.replaceState({}, "", "/live");
    const reserveTx = "3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798";
    const terminalTx = "340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891";
    const fetcher = vi.fn(
      async (url: string | URL | Request) =>
        new Response(
          JSON.stringify(
            String(url).endsWith("/api/availability")
              ? { status: "Available", liveSessionsAvailable: true }
              : {
                  signetSessionId: "7",
                  runCount: 1,
                  maxRuns: 2,
                  remainingAtomic: "40000",
                  measurements: [
                    {
                      jobId: "job-1",
                      runId: "4",
                      outcome: "FAIL",
                      findingCode: "ADV_NAME_MISSING",
                      findingDetail: "Missing name",
                      paymentState: "settled",
                      reserveTx,
                      terminalTx,
                    },
                  ],
                  timeline: [],
                  workflowStatus: "completed",
                },
          ),
        ),
    ) as unknown as typeof fetch;

    render(
      <LiveBenchPanel judgeServiceUrl="http://judge.local" fetcher={fetcher} />,
    );
    fireEvent.change(screen.getByLabelText("Your observer session ID"), {
      target: { value: "b".repeat(32) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Observe ↗" }));

    const reserveLink = await screen.findByRole("link", {
      name: /Reserve \(3d362dc8…f74798\) on Signet Explorer/i,
    });
    expect(reserveLink).toHaveAttribute(
      "href",
      `https://signet.tachibtcscan.com/tx/${reserveTx}`,
    );
    const settleLink = screen.getByRole("link", {
      name: /Settlement \(340afb56…b5d891\) on Signet Explorer/i,
    });
    expect(settleLink).toHaveAttribute(
      "href",
      `https://signet.tachibtcscan.com/tx/${terminalTx}`,
    );
  });
});
