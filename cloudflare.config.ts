import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker.mjs" with { type: "cf-worker" };

// This project config intentionally targets the development Worker only.
// The temporary development workers.dev entry is enabled for Owner-only testing.
// Preview URLs, custom domains, and fetch routes remain disabled.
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
      ADMIN_OWNER_EMAIL: bindings.secret(),
      ADMIN_EMAIL_ALLOWLIST: bindings.secret(),
      SOULPRINT_API_KEY: bindings.secret(),
      STORAGE_PROVIDER: bindings.secret(),
      STORAGE_BUCKET: bindings.secret(),
      STORAGE_ENDPOINT: bindings.secret(),
      STORAGE_REGION: bindings.secret(),
      STORAGE_ACCESS_KEY_ID: bindings.secret(),
      STORAGE_SECRET_ACCESS_KEY: bindings.secret(),
    },
    triggers: [
      triggers.scheduled({ schedule: "*/5 * * * *" }),
    ],
    workersDev: true,
    previewUrls: false,
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true },
    },
  },
});
