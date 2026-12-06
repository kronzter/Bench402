import { useState } from "react";

export function BenchScene({
  repaired = false,
  active = false,
  onInspect,
}: {
  repaired?: boolean;
  active?: boolean;
  onInspect?: (part: string) => void;
}) {
  const [part, setPart] = useState("");
  function inspect(next: string) {
    setPart(next);
    onInspect?.(next);
  }
  return (
    <div
      className={`bench-scene ${active ? "is-active" : ""} ${repaired ? "is-repaired" : ""}`}
    >
      <div className="scene-caption">
        <span className="tiny-light" /> TWO CHIPS. ONE INDEPENDENT TRUTH.
        <span>ESP32–S3</span>
      </div>
      <div className="bench-stage">
        <button
          className="pcb pcb-a"
          onClick={() => inspect("firmware")}
          aria-label="Inspect Board A firmware"
        >
          <span className="board-id">
            A <small>DEVICE UNDER TEST</small>
          </span>
          <span className="antenna" />
          <span className="chip">
            <span>ESPRESSIF</span>
            <b>ESP32-S3</b>
            <small>BUYER FIRMWARE</small>
          </span>
          <span className="board-led" />
          <span className="usb" />
        </button>
        <div className="air">
          <span className="air-label">2.4 GHz · BLE</span>
          <i />
          <i />
          <i />
          <span className="air-packet">
            {repaired ? "LabSensor" : "02 01 06"}
          </span>
        </div>
        <button
          className="pcb pcb-b"
          onClick={() => inspect("radio")}
          aria-label="Inspect Board B radio measurement"
        >
          <span className="board-id">
            B <small>INDEPENDENT SCANNER</small>
          </span>
          <span className="antenna" />
          <span className="chip">
            <span>ESPRESSIF</span>
            <b>ESP32-S3</b>
            <small>TRUSTED INSTRUMENT</small>
          </span>
          <span className="board-led" />
          <span className="usb" />
        </button>
      </div>
      <div className="scene-readouts">
        <button onClick={() => inspect("uart")}>
          <span className="mono">A / SERIAL CONSOLE</span>
          <strong>
            <span className="ok-dot" /> advertising started
          </strong>
        </button>
        <button onClick={() => inspect("radio")}>
          <span className="mono">B / OVER THE AIR</span>
          <strong className={repaired ? "text-pass" : "text-fail"}>
            {repaired ? "✓ LabSensor received" : "✕ Device name missing"}
          </strong>
        </button>
      </div>
      {part && !onInspect && (
        <p className="scene-note" role="status">
          {part === "uart"
            ? "The device reports that advertising started. Its own log cannot verify the radio payload."
            : part === "firmware"
              ? "Board A runs the coding agent’s firmware. The missing name field is the bug."
              : "Board B listens independently. A captured packet can prove that the expected name is absent."}
        </p>
      )}
    </div>
  );
}
