import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createBuyerGuide } from "./src/data/agentGuide.ts";
import { BENCH_PUBLIC_DATA } from "./src/data/publicData.ts";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "VITE_");
  const { agentGuide } = createBuyerGuide(
    env.VITE_CHALLENGE_REPO_URL || "https://github.com/kronzter/Bench402",
    BENCH_PUBLIC_DATA.identity.pinnedBaseCommit,
    (env.VITE_JUDGE_SERVICE_URL || "").replace(/\/+$/, ""),
    env.VITE_CHALLENGE_COMMIT || undefined,
  );
  return {
    plugins: [
      react(),
      {
        name: "buyer-agent-documentation",
        configureServer(server) {
          server.middlewares.use("/agent-guide.txt", (_req, res) => {
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(agentGuide);
          });
        },
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "agent-guide.txt",
            source: agentGuide,
          });
        },
      },
    ],
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
    },
  };
});
