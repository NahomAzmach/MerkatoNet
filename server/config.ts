import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const envFile = path.resolve(".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

// A flag as well as the variable, because Windows shells can't set a variable inside an npm script.
if (process.argv.includes("--production")) process.env.NODE_ENV = "production";

const env = (k: string) => process.env[k]?.trim() || undefined;

const dataDir = path.resolve(env("DATA_DIR") ?? "data");
fs.mkdirSync(path.join(dataDir, "media"), { recursive: true });
fs.mkdirSync(path.join(dataDir, "packs"), { recursive: true });

/** Sessions must survive a restart, so an unset secret is generated once and kept next to the data. */
function sessionSecret(): string {
  const given = env("SESSION_SECRET");
  if (given) return given;
  const file = path.join(dataDir, "session-secret");
  if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
  return fs.readFileSync(file, "utf8").trim();
}

export const config = {
  production: process.env.NODE_ENV === "production",
  port: Number(env("PORT") ?? 5000),
  publicUrl: (env("PUBLIC_URL") ?? `http://localhost:${env("PORT") ?? 5000}`).replace(/\/$/, ""),
  dataDir,
  databaseUrl: env("DATABASE_URL"),
  sessionSecret: sessionSecret(),
  geoUrl: env("GEO_URL")?.replace(/\/$/, ""),
  telegram: {
    token: env("TELEGRAM_BOT_TOKEN"),
    api: (env("TELEGRAM_API_URL") ?? "https://api.telegram.org").replace(/\/$/, ""),
    /** "polling" needs no public address; "webhook" needs PUBLIC_URL to be https. */
    mode: env("TELEGRAM_MODE") ?? "polling",
  },
  sms: {
    username: env("AFRICASTALKING_USERNAME"),
    apiKey: env("AFRICASTALKING_API_KEY"),
    sender: env("AFRICASTALKING_SENDER"),
  },
  ai: {
    /** Off unless chosen: switching it on sends field photos and statements outside Ethiopia. */
    enabled: env("AI_ASSIST") === "on",
    model: env("AI_MODEL") ?? "claude-opus-5-6",
  },
};
