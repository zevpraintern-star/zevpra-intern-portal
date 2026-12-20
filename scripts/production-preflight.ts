import { config as loadDotenv } from "dotenv";

import { parseEnv } from "../src/lib/config/env.js";

loadDotenv({ path: ".env.local" });
loadDotenv({ path: ".env" });

const source = { ...process.env, NODE_ENV: "production" };
const warnings: string[] = [];

try {
  const env = parseEnv(source);
  const appUrl = new URL(env.APP_URL);

  if (appUrl.protocol !== "https:") warnings.push("APP_URL is not HTTPS; use HTTPS for production.");
  if (!env.DIRECT_URL) throw new Error("DIRECT_URL is required for production migration commands.");
  if (!env.JOB_RUNNER_SECRET) throw new Error("JOB_RUNNER_SECRET is required for the worker or cron endpoint.");
  if (!env.EMAIL_FROM || env.EMAIL_FROM.includes("example.com")) warnings.push("EMAIL_FROM still uses the example sender; configure a verified Brevo sender.");
  if (!env.SENTRY_DSN) warnings.push("SENTRY_DSN is not configured; production errors will not be reported to Sentry.");
  if (!env.CORS_ALLOWED_ORIGINS) warnings.push("CORS_ALLOWED_ORIGINS is empty; this is correct for same-origin use, but configure trusted origins if another frontend will call the API.");
  if (env.CORS_ALLOWED_ORIGINS?.split(",").some((origin) => origin.trim() === "*")) throw new Error("CORS_ALLOWED_ORIGINS must never contain '*'.");

  console.log("Production preflight passed: required environment configuration is valid.");
  for (const warning of warnings) console.warn(`Warning: ${warning}`);
} catch (error) {
  console.error("Production preflight failed.");
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
