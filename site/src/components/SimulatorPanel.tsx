import { useEffect, useState } from "react";
import type { RecordedObservation, SimulatorScenario } from "../data/types.ts";
import { decodePrimaryAdvHex } from "../sim/bleAdv.ts";
import { BenchScene } from "./BenchScene.tsx";

const phases = [
  "Discover lab",
  "Reserve 0.02",
  "Flash firmware",
  "Capture radio",
  "Settle measurement",
];
export function SimulatorPanel({
  scenario,
  onAnnounce,
}: {
  scenario: SimulatorScenario;
  recordedRepair?: RecordedObservation;
  onAnnounce?: (s: string) => void;
}) {
  const [repaired, setRepaired] = useState(false);
  const [phase, setPhase] = useState(-1);
  const [runs, setRuns] = useState<Array<boolean>>([]);
  const [inspection, setInspection] = useState("radio");
  const [blocked, setBlocked] = useState(false);
  const running = phase >= 0 && phase < phases.length;
  const complete = phase === phases.length;
  const packet = decodePrimaryAdvHex(
    repaired ? scenario.repairedPrimaryHex : scenario.baselinePrimaryHex,
    scenario.expectedName,
  );
  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => {
      if (phase === phases.length - 1) {
        setRuns((old) => [...old, repaired]);
        onAnnounce?.(
          `Simulated ${repaired ? "PASS" : "FAIL"}. Lab paid 0.02 simulated TestUSD.`,
        );
      }
      setPhase(phase + 1);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [phase, running, repaired, onAnnounce]);
  function run() {
    if (runs.length >= 2) {
      setBlocked(true);
      return;
    }
    setPhase(0);
    setBlocked(false);
  }
  function selectBuild(next: boolean) {
    setRepaired(next);
    setPhase(-1);
  }
  return (
    <div className="experiment">
      <div className="experiment-toolbar">
        <div className="build-switch" aria-label="Firmware build">
          <button
            aria-pressed={!repaired}
            disabled={running}
            onClick={() => selectBuild(false)}
          >
            <span className="build-dot bad" /> Missing name
          </button>
          <button
            aria-pressed={repaired}
            disabled={running}
            onClick={() => selectBuild(true)}
          >
            <span className="build-dot good" /> Repaired name
          </button>
        </div>
        <span className="eyebrow">SIMULATION · NO HARDWARE OR FUNDS USED</span>
      </div>
      <div className="experiment-grid">
        <div>
          <BenchScene
            repaired={complete && repaired}
            active={running}
            onInspect={setInspection}
          />
          <div className="simulation-track">
            {phases.map((label, i) => (
              <div key={label} className={phase >= i ? "reached" : ""}>
                <span>{phase > i ? "✓" : `0${i + 1}`}</span>
                {label}
              </div>
            ))}
          </div>
        </div>
        <aside className="experiment-inspector">
          <div className="inspector-top">
            <span className="eyebrow">THE EXPERIMENT</span>
            <span
              className={`status-badge ${complete ? (repaired ? "pass" : "fail") : ""}`}
            >
              {running
                ? "MEASURING"
                : complete
                  ? repaired
                    ? "PASS"
                    : "FAIL"
                  : "READY"}
            </span>
          </div>
          <h2>
            {complete
              ? repaired
                ? "The air confirms it."
                : "The log missed it."
              : "Does the name reach the air?"}
          </h2>
          <p>
            {complete
              ? repaired
                ? "The repaired firmware puts LabSensor in the primary advertisement. Board B receives it independently."
                : "Advertising started, but the captured packet contains flags only. The expected device name never left Board A."
              : "The code compiles. The chip says it’s advertising. Buy a measurement to discover what actually happens."}
          </p>
          <div className="inspect-tabs" aria-label="Inspect evidence">
            {[
              ["radio", "Radio"],
              ["uart", "UART"],
              ["firmware", "Repair"],
            ].map(([key, label]) => (
              <button
                key={key}
                aria-pressed={inspection === key}
                onClick={() => setInspection(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="inspection-content">
            {inspection === "uart" ? (
              <>
                <span className="eyebrow">SAME LOG IN BOTH BUILDS</span>
                <pre>{scenario.uartExcerpt}</pre>
                <p>A self-report is not a radio measurement.</p>
              </>
            ) : inspection === "firmware" ? (
              <>
                <span className="eyebrow">THE MISSING ADVERTISEMENT FIELD</span>
                <pre className="patch">{scenario.repairedPatch}</pre>
                <p>The buyer fixes its code. The lab returns evidence.</p>
              </>
            ) : (
              <>
                <span className="eyebrow">
                  {complete
                    ? "SIMULATED PRIMARY PAYLOAD"
                    : "EXPECTED NAME: LABSENSOR"}
                </span>
                {complete ? (
                  <>
                    <div className="packet-bytes">
                      {packet.bytes.map((byte) => (
                        <span
                          key={byte.index}
                          className={byte.isNameValue ? "name-byte" : ""}
                          title={byte.label}
                        >
                          {byte.hex}
                        </span>
                      ))}
                    </div>
                    <p className={repaired ? "text-pass" : "text-fail"}>
                      {packet.findingCode}
                    </p>
                  </>
                ) : (
                  <div className="awaiting">
                    Run a test to inspect the captured bytes.
                    <span>Independent observation, not a console guess.</span>
                  </div>
                )}
              </>
            )}
          </div>
          <button
            className="btn btn-primary run-button"
            disabled={running}
            onClick={run}
          >
            {running
              ? `${phases[phase]}…`
              : runs.length >= 2
                ? "Try a third purchase ↗"
                : "Run simulated test ↗"}
          </button>
          {complete && !repaired && runs.length < 2 && (
            <button
              className="text-button"
              onClick={() => {
                selectBuild(true);
                setInspection("firmware");
              }}
            >
              Apply the repair & retest →
            </button>
          )}
          {blocked && (
            <p role="status" className="cap-message">
              RunCapExceeded · Two-run limit reached. No third payment or flash.
            </p>
          )}
        </aside>
      </div>
      <div className="simulation-ledger">
        <div>
          <span className="eyebrow">SIMULATED MANDATE</span>
          <strong>
            {(0.06 - runs.length * 0.02).toFixed(2)}{" "}
            <small>TestUSD remaining</small>
          </strong>
        </div>
        <div>
          <span className="eyebrow">MEASUREMENTS</span>
          <strong>
            {runs.length}
            <small> / 2 runs</small>
          </strong>
        </div>
        <div>
          <span className="eyebrow">LAB EARNED</span>
          <strong>
            {(runs.length * 0.02).toFixed(2)}
            <small> simulated TestUSD</small>
          </strong>
        </div>
        <button
          className="text-button"
          disabled={running}
          onClick={() => {
            setRuns([]);
            setPhase(-1);
            setRepaired(false);
            setBlocked(false);
          }}
        >
          Reset experiment ↺
        </button>
      </div>
      {runs.length > 0 && (
        <p className="experiment-footnote">
          {runs
            .map(
              (pass, i) =>
                `Run ${i + 1}: ${pass ? "PASS" : "FAIL"} · lab paid 0.02`,
            )
            .join("  /  ")}
          . You pay for a valid measurement, even when your firmware fails.
        </p>
      )}
    </div>
  );
}
