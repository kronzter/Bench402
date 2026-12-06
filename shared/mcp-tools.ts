export const PUBLIC_MCP_TOOLS = [
  {
    name: "resolve_lab",
    description:
      "Resolve the pinned ENSv2 lab profile live, verify guard/token/payee/origin policy, and inspect your isolated session.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: {
          type: "string",
          description: "Optional ENS name; must match the pinned lab name.",
        },
      },
    },
  },
  {
    name: "precheck_firmware",
    description:
      "Submit a bounded LF root-relative diff of firmware/example/main/ble_adv.c against the pinned base to the lab for controlled build admission (never flashes hardware).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["diff"],
      properties: {
        diff: {
          type: "string",
          description:
            "LF unified diff against the pinned base (empty string builds the unmodified pinned example).",
        },
        base: {
          type: "string",
          pattern: "^[0-9a-f]{40}$",
          description:
            "Optional 40-char commit hash; must match the pinned example commit.",
        },
      },
    },
  },
  {
    name: "run_on_hardware",
    description:
      "Execute one paid ble.adv / LabSensor / 5000 ms hardware run on your isolated session for an ADMITTED buildId, returning structured evidence or a resumableJobId.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["buildId"],
      properties: {
        buildId: {
          type: "string",
          description: "ADMITTED buildId from precheck_firmware.",
        },
        imageSha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
        diffSha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
        jobId: {
          type: "string",
          description:
            "Optional lowercase jobId to start or resume a prior reservation.",
        },
        wait: {
          type: "boolean",
          description: "Wait for hardware completion (default true).",
        },
      },
    },
  },
  {
    name: "get_recorded_evidence",
    description:
      "Read verified historical FAIL/refund/repair evidence independently of the bench host for offline firmware diagnosis.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  ...[
    [
      "get_session",
      "Refresh this MCP session, payments and measurements. Returns a private observer link; never starts another purchase.",
    ],
    [
      "check_run_cap",
      "Simulate a third reservation using an admitted build after two runs. No transaction is broadcast.",
    ],
    [
      "claim_timeout",
      "Claim an expired reservation belonging to this session.",
    ],
    [
      "close_session",
      "Close this session and return its unreserved TestUSD to the sponsor.",
    ],
  ].map(([name, description]) => ({
    name,
    description,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties:
        name === "claim_timeout"
          ? { runId: { type: "string", pattern: "^[0-9]+$" } }
          : name === "check_run_cap"
            ? { buildId: { type: "string" } }
            : {},
      ...(name === "claim_timeout"
        ? { required: ["runId"] }
        : name === "check_run_cap"
          ? { required: ["buildId"] }
          : {}),
    },
  })),
];
