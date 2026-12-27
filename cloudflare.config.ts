import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker.mjs" with { type: "cf-worker" };

// This project config intentionally targets the development Worker only.
// Keep workers.dev, Preview URLs, custom domains, and fetch routes disabled
// until their separate release checks and approvals are complete.
export default defineConfig({
  accountId: "9546e4b34c53899fd559a106fd52170f",
  worker: {
    name: "persona-mirror-dev-api",
    entrypoint,
    compatibilityDate: "2026-12-26",
    env: {
      DB: bindings.d1({
        id: "a3f4a68f-6804-497a-8ae2-e62051468ced",
        name: "persona-mirror-dev",
      }),
    },
    triggers: [
      triggers.scheduled({ schedule: "*/5 * * * *" }),
    ],
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true },
    },
  },
});
