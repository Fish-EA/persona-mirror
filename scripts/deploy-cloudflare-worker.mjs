import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const EXPECTED_ACCOUNT_ID = "9546e4b34c53899fd559a106fd52170f";
const EXPECTED_WORKER_NAME = "persona-mirror-dev-api";
const API_BASE = `https://api.cloudflare.com/client/v4/accounts/${EXPECTED_ACCOUNT_ID}`;
const BUILD_ROOT = path.resolve(".cloudflare/output/v1");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read ${path.relative(process.cwd(), filePath)}: ${error.message}`);
  }
}

async function cloudflareRequest(method, route, body) {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  assert(token, "CLOUDFLARE_API_TOKEN is not configured in GitHub Actions Secrets.");

  const headers = { Authorization: `Bearer ${token}` };
  const options = { method, headers };
  if (body instanceof FormData) {
    options.body = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  const response = await fetch(`${API_BASE}${route}`, options);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Cloudflare API returned non-JSON HTTP ${response.status} for ${method} ${route}.`);
  }
  if (!response.ok || payload?.success === false) {
    const details = (payload?.errors ?? []).map((item) => `${item.code}: ${item.message}`).join("; ");
    throw new Error(`Cloudflare API ${method} ${route} failed (HTTP ${response.status})${details ? `: ${details}` : ""}`);
  }
  return payload.result;
}

async function main() {
  const buildConfig = await readJson(path.join(BUILD_ROOT, "config.json"));
  const workerConfig = await readJson(path.join(BUILD_ROOT, "workers/default/worker.config.json"));
  const mainModule = workerConfig.manifest?.mainModule;

  assert(buildConfig.settings?.accountId === EXPECTED_ACCOUNT_ID, "Build Output targets an unexpected Cloudflare account.");
  assert(workerConfig.name === EXPECTED_WORKER_NAME, "Build Output targets an unexpected Worker.");
  assert(workerConfig.workersDev === true, "Build Output must keep the temporary workers.dev hostname enabled.");
  assert(workerConfig.previewUrls === false, "Build Output must keep Preview URLs disabled.");
  assert(workerConfig.manifest?.type === "complete", "Worker Build Output manifest is not complete.");
  assert(mainModule === "worker.js", "Unexpected Worker main module.");

  const workerFile = path.join(BUILD_ROOT, "workers/default/bundle", mainModule);
  const workerBytes = await readFile(workerFile);
  assert(workerBytes.byteLength > 100_000, "Worker bundle is unexpectedly small; refusing deployment.");

  const envEntries = Object.entries(workerConfig.env ?? {});
  const d1Bindings = envEntries.filter(([, binding]) => binding?.type === "d1");
  const secretNames = envEntries
    .filter(([, binding]) => binding?.type === "secret")
    .map(([name]) => name)
    .sort();
  const unsupported = envEntries.filter(([, binding]) => !["d1", "secret"].includes(binding?.type));

  assert(d1Bindings.length === 1, "Expected exactly one configured D1 binding.");
  assert(
    d1Bindings[0][0] === "DB" && d1Bindings[0][1].id === "a3f4a68f-6804-497a-8ae2-e62051468ced",
    "D1 binding does not match the existing development database.",
  );
  assert(secretNames.length === 9, "Expected the nine existing Worker secret bindings; refusing an incomplete secret-preservation deploy.");
  assert(
    unsupported.length === 0,
    `Unsupported Worker binding types in deploy script: ${unsupported.map(([name, binding]) => `${name}:${binding?.type}`).join(", ")}`,
  );

  const schedules = (workerConfig.triggers ?? [])
    .filter((trigger) => trigger.type === "scheduled")
    .map((trigger) => trigger.schedule)
    .sort();
  assert(
    JSON.stringify(schedules) === JSON.stringify(["*/5 * * * *"]),
    "Expected the existing five-minute Cron schedule.",
  );

  if (!process.env.CLOUDFLARE_API_TOKEN?.trim()) {
    console.log("Deployment skipped: CLOUDFLARE_API_TOKEN is not set. CI/build checks still completed.");
    return;
  }

  const scriptBase = `/workers/scripts/${EXPECTED_WORKER_NAME}`;
  const liveSettings = await cloudflareRequest("GET", `${scriptBase}/settings`);
  const liveBindings = liveSettings?.bindings ?? [];
  const liveD1 = liveBindings.find((binding) => binding.name === "DB" && binding.type === "d1");
  assert(
    (liveD1?.database_id ?? liveD1?.id) === d1Bindings[0][1].id,
    "The live DB binding does not match the checked-in D1 database; refusing deployment.",
  );

  const missingSecrets = secretNames.filter((name) =>
    !liveBindings.some((binding) => binding.name === name && binding.type === "secret_text"),
  );
  assert(missingSecrets.length === 0, `Remote Worker is missing expected secret bindings: ${missingSecrets.join(", ")}`);

  const subdomain = await cloudflareRequest("GET", `${scriptBase}/subdomain`);
  assert(subdomain?.enabled === true, "The temporary workers.dev entry is not enabled; refusing deployment.");
  assert(subdomain?.previews_enabled === false, "Preview URLs must remain disabled; refusing deployment.");

  const liveSchedulesResult = await cloudflareRequest("GET", `${scriptBase}/schedules`);
  const liveSchedules = (liveSchedulesResult?.schedules ?? []).map((item) => item.cron).sort();
  assert(
    JSON.stringify(liveSchedules) === JSON.stringify(schedules),
    "The live Cron schedule differs from the checked-in five-minute schedule; refusing deployment.",
  );

  const currentDeployments = await cloudflareRequest("GET", `${scriptBase}/deployments?page=1&per_page=1`);
  const previousDeployment = currentDeployments?.deployments?.[0];
  const commitSha = process.env.GITHUB_SHA ?? "local-build";

  const metadata = {
    main_module: mainModule,
    compatibility_date: workerConfig.compatibilityDate,
    compatibility_flags: workerConfig.compatibilityFlags ?? [],
    usage_model: "standard",
    bindings: [{
      type: "d1",
      name: "DB",
      database_id: d1Bindings[0][1].id,
    }],
    // Preserve existing remote Secret values; never read or upload them.
    keep_bindings: ["secret_text"],
    annotations: {
      "workers/message": `GitHub Actions development deploy ${commitSha.slice(0, 12)}`,
      "workers/commit_sha": commitSha,
      "workers/repository_url": "https://github.com/Fish-EA/persona-mirror",
    },
  };

  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append(mainModule, new Blob([workerBytes], { type: "application/javascript+module" }), mainModule);

  const sourceMapPath = path.join(BUILD_ROOT, "workers/default/bundle/worker.js.map");
  try {
    const sourceMapBytes = await readFile(sourceMapPath);
    form.append(
      "worker.js.map",
      new Blob([sourceMapBytes], { type: "application/source-map" }),
      "worker.js.map",
    );
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  console.log(`Uploading ${workerBytes.byteLength.toLocaleString("en-US")} bytes for ${EXPECTED_WORKER_NAME} (${commitSha.slice(0, 12)}).`);
  const uploaded = await cloudflareRequest("POST", `${scriptBase}/versions`, form);
  assert(uploaded?.id, "Cloudflare did not return a Worker Version ID.");
  console.log(`Uploaded Worker Version ${uploaded.number ?? "?"}: ${uploaded.id}.`);

  const uploadedVersion = await cloudflareRequest("GET", `${scriptBase}/versions/${uploaded.id}`);
  const uploadedBindings = uploadedVersion?.resources?.bindings ?? [];
  const uploadedDb = uploadedBindings.find((binding) => binding.name === "DB" && binding.type === "d1");
  assert(
    (uploadedDb?.database_id ?? uploadedDb?.id) === d1Bindings[0][1].id,
    "Uploaded version is missing the expected D1 binding; old traffic remains active.",
  );
  const missingUploadedSecrets = secretNames.filter((name) =>
    !uploadedBindings.some((binding) => binding.name === name && binding.type === "secret_text"),
  );
  assert(
    missingUploadedSecrets.length === 0,
    `Uploaded version did not preserve secret bindings: ${missingUploadedSecrets.join(", ")}. Old traffic remains active.`,
  );

  const deployment = await cloudflareRequest("POST", `${scriptBase}/deployments`, {
    strategy: "percentage",
    versions: [{ version_id: uploaded.id, percentage: 100 }],
    annotations: { "workers/message": `Deploy ${commitSha.slice(0, 12)} from GitHub Actions` },
  });
  assert(deployment?.id, "Cloudflare did not return a deployment ID.");

  const activeDeployments = await cloudflareRequest("GET", `${scriptBase}/deployments?page=1&per_page=1`);
  const active = activeDeployments?.deployments?.[0];
  assert(active?.id === deployment.id, "The latest Worker deployment does not match the new deployment.");
  assert(
    active?.versions?.length === 1 &&
      active.versions[0].version_id === uploaded.id &&
      active.versions[0].percentage === 100,
    "The new Worker version is not receiving exactly 100% of development traffic.",
  );

  const subdomainAfter = await cloudflareRequest("GET", `${scriptBase}/subdomain`);
  assert(
    subdomainAfter?.enabled === true && subdomainAfter?.previews_enabled === false,
    "workers.dev / Preview settings changed unexpectedly.",
  );
  const schedulesAfterResult = await cloudflareRequest("GET", `${scriptBase}/schedules`);
  const schedulesAfter = (schedulesAfterResult?.schedules ?? []).map((item) => item.cron).sort();
  assert(
    JSON.stringify(schedulesAfter) === JSON.stringify(schedules),
    "Cron schedules changed unexpectedly after deployment.",
  );

  console.log(`Deployment ${deployment.id} is active: Worker Version ${uploaded.id} receives 100% of development traffic.`);
  console.log(`Verified ${secretNames.length} existing secret bindings by name/type only; no secret values were read.`);
  console.log("Verified D1 binding, five-minute Cron, workers.dev enabled, and Preview URLs disabled.");
  console.log(`Previous active deployment: ${previousDeployment?.id ?? "not found"}.`);
}

main().catch((error) => {
  console.error(`Development Worker deployment failed safely: ${error.message}`);
  process.exitCode = 1;
});
