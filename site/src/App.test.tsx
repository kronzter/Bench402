import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "./App.tsx";
describe("judge navigation", () => {
  beforeEach(() => history.replaceState({}, "", "/"));
  it("lands on the proposition and navigates to the interactive experiment", () => {
    render(<App />);
    expect(
      screen.getByRole("heading", { name: /Your agent writes code/ }),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(screen.getByRole("link", { name: "Try the simulator ↗" }));
    expect(location.pathname).toBe("/simulator");
    expect(
      screen.getByRole("button", { name: "Run simulated test ↗" }),
    ).toBeInTheDocument();
  });
  it("serves the exact MCP docs on a direct URL without a backend", () => {
    history.replaceState({}, "", "/docs");
    render(<App />);
    expect(
      screen.getByRole("heading", { name: "One source of truth." }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("claim_timeout").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("link", { name: "Download agent guide ↓" }),
    ).toHaveAttribute("download", "hil402-agent-guide.txt");
  });
});
