import { useEffect, useState } from "react";
import { BENCH_PUBLIC_DATA as data } from "./data/publicData.ts";
import { BenchScene } from "./components/BenchScene.tsx";
import { SimulatorPanel } from "./components/SimulatorPanel.tsx";
import { LiveBenchPanel } from "./components/LiveBenchPanel.tsx";
import { DocsPage, AgentSetup } from "./components/DocsPage.tsx";
import { RecordedRunPanel } from "./components/RecordedRunPanel.tsx";
import "./styles.css";

const pages = ["Home", "Simulator", "Live", "Docs"] as const;
type Page = (typeof pages)[number];
function currentPage(): Page {
  const path = window.location.pathname.split("/")[1].toLowerCase();
  return pages.find((p) => p.toLowerCase() === path) ?? "Home";
}
export function App() {
  const [page, setPage] = useState<Page>(currentPage);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const pop = () => setPage(currentPage());
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    document.title = `${page === "Home" ? "Hardware truth for coding agents" : page} · Bench402`;
  }, [page]);
  function navigate(next: Page) {
    history.pushState({}, "", next === "Home" ? "/" : `/${next.toLowerCase()}`);
    setPage(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const link = (next: Page, label: string, className = "") => (
    <a
      className={className}
      href={next === "Home" ? "/" : `/${next.toLowerCase()}`}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
          e.preventDefault();
          navigate(next);
        }
      }}
    >
      {label}
    </a>
  );
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="nav-shell">
          <a
            className="brand"
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate("Home");
            }}
          >
            <span className="brand-icon">
              b<span>↗</span>
            </span>
            Bench402<span className="brand-tag">HARDWARE, ON DEMAND</span>
          </a>
          <nav aria-label="Primary navigation">
            {pages.map((next) => (
              <a
                key={next}
                aria-current={page === next ? "page" : undefined}
                href={next === "Home" ? "/" : `/${next.toLowerCase()}`}
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
                    e.preventDefault();
                    navigate(next);
                  }
                }}
              >
                {next}
              </a>
            ))}
          </nav>
          <a
            className="nav-repo"
            href="https://github.com/kronzter/Bench402"
            target="_blank"
            rel="noreferrer"
          >
            GitHub ↗
          </a>
        </div>
      </header>
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
      <main id="main" key={page} className="page-enter">
        {page === "Home" && (
          <>
            <section className="hero">
              <div className="hero-dots" />
              <div className="hero-content">
                <span className="hero-kicker">
                  <span className="tiny-light" /> AGENT TO AGENT. CODE TO
                  SILICON.
                </span>
                <h1>
                  Your agent writes code.
                  <br />
                  Ours tests it <em>on silicon.</em>
                </h1>
                <p className="hero-description">
                  A coding agent pays a lab agent to test firmware on real
                  hardware.
                  <br className="desktop-break" /> Independent radio evidence. A
                  code fix. Another test. All through MCP.
                </p>
                <div className="hero-actions">
                  {link("Simulator", "Try the simulator ↗", "btn btn-primary")}
                  {link("Live", "Connect your agent →", "btn btn-secondary")}
                </div>
                <div className="hero-meta">
                  <span>Discover via ENS</span>
                  <span>Pay on Tachi Signet</span>
                  <span>Measure on ESP32-S3</span>
                </div>
              </div>
              <div className="hero-bench">
                <BenchScene active />
                <div className="hero-bench-bottom">
                  <span className="eyebrow">
                    THE LOG SAYS SUCCESS. THE AIR TELLS THE TRUTH.
                  </span>
                  {link("Simulator", "See the difference →")}
                </div>
              </div>
            </section>
            <section className="container story-section">
              <div>
                <span className="eyebrow">COMPILED ≠ VERIFIED</span>
                <h2>
                  A perfect log.
                  <br />
                  An invisible bug.
                </h2>
              </div>
              <div>
                <p className="large-copy">
                  Firmware can compile, boot, and print “advertising started”
                  while sending the wrong thing over the air.
                </p>
                <p>
                  Our lab flashes the buyer’s firmware onto Board A. Board B
                  captures the actual radio packet. The buyer agent gets a
                  finding it can act on, repairs its repository, and buys the
                  same test again.
                </p>
                {link(
                  "Simulator",
                  "Experience the failure and the fix ↗",
                  "text-button",
                )}
              </div>
            </section>
            <section className="container process-section">
              <div className="section-heading">
                <span className="eyebrow">ONE LOOP. REAL CONSEQUENCES.</span>
                <h2>From a repo to a measured answer.</h2>
              </div>
              <div className="process-grid">
                {[
                  [
                    "01",
                    "Find the lab",
                    "Your coding agent resolves bench402.eth and verifies the service and payment destination.",
                  ],
                  [
                    "02",
                    "Buy a measurement",
                    "A 402 quote reserves 0.02 TestUSD in escrow. Payment is verified before the bench is touched.",
                  ],
                  [
                    "03",
                    "Fix what’s real",
                    "The lab returns independent RF evidence. Your agent fixes the firmware and retests.",
                  ],
                ].map(([n, title, description]) => (
                  <article key={n}>
                    <span className="step-number">{n}</span>
                    <h3>{title}</h3>
                    <p>{description}</p>
                  </article>
                ))}
              </div>
              <div className="payment-note">
                <span>↗</span>
                <p>
                  <strong>A failed test is still a useful measurement.</strong>{" "}
                  Valid PASS and FAIL pay the lab. Lab failures receive a refund
                  or remain pending until reconciled.
                </p>
              </div>
            </section>
            <section className="bottom-cta">
              <span className="eyebrow">GIVE YOUR AGENT A BENCH</span>
              <h2>
                The next test
                <br />
                is on real hardware.
              </h2>
              <div className="hero-actions">
                {link("Live", "Connect your agent ↗", "btn btn-primary")}
                {link("Docs", "Read the MCP docs →", "btn btn-secondary")}
              </div>
              <span className="mono">
                bench402.eth / ble.adv / 0.02 TestUSD
              </span>
            </section>
          </>
        )}
        {page === "Simulator" && (
          <section className="container page-section">
            <div className="page-heading">
              <span className="eyebrow">THE BENCH, EXPLAINED BY DOING</span>
              <h1>
                Same log.
                <br />
                <em>Different reality.</em>
              </h1>
              <p>
                One missing field. One repair. Run both builds to see what your
                agent would discover on the physical bench.
              </p>
            </div>
            <SimulatorPanel
              scenario={data.simulatorScenario}
              onAnnounce={setAnnouncement}
            />
            <div className="next-page">
              Ready for the real thing?{" "}
              {link("Live", "Connect your coding agent ↗")}
            </div>
          </section>
        )}
        {page === "Live" && (
          <section className="container page-section">
            <div className="page-heading">
              <span className="eyebrow">YOUR AGENT. OUR PHYSICAL BENCH.</span>
              <h1>
                Put your code
                <br />
                <em>on the bench.</em>
              </h1>
              <p>
                Connect your own coding agent. It discovers the lab, buys a
                measurement, and repairs the pinned firmware using real radio
                evidence.
              </p>
            </div>
            <LiveBenchPanel onAnnounce={setAnnouncement} />
            <AgentSetup />
            <details className="recorded-section">
              <summary>
                Inspect previous hardware measurements{" "}
                <span>Recorded evidence ↗</span>
              </summary>
              <RecordedRunPanel
                observations={data.observations}
                paidReplayComplete={data.paidReplayComplete}
                paidReplayNotice={data.paidReplayNotice}
                chainProofs={data.chainProofs}
              />
            </details>
          </section>
        )}
        {page === "Docs" && <DocsPage />}
      </main>
      <footer className="footer">
        <div className="container footer-inner">
          <div className="brand">
            Bench402{" "}
            <span className="footer-tag">
              Hardware truth for coding agents.
            </span>
          </div>
          <span>One bench · One recipe · Independent evidence</span>
          <a href="https://github.com/kronzter/Bench402">Source ↗</a>
        </div>
      </footer>
    </>
  );
}
export default App;
