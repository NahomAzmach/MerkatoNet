import { createServer } from "node:http";
import express from "express";
import { config } from "./config";
import { openDb, shutdownDb } from "./db";
import { pushResults } from "./bot/engine";
import { startTelegram } from "./bot/telegram";
import { startGeoService } from "./core/geo";
import { onResults, resumeJobs, startJobs } from "./core/jobs";
import { registerRoutes } from "./routes";
import { serveWeb } from "./web";

await openDb();
await resumeJobs();
const geoProcess = startGeoService();

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY));
app.use((_req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "SAMEORIGIN" });
  next();
});
app.use("/telegram", express.json({ limit: "1mb" }));
const stopTelegram = await startTelegram(app);
onResults(pushResults);
registerRoutes(app);

const server = createServer(app);
await serveWeb(app, server);
const stopJobs = startJobs();
server.listen(config.port, "0.0.0.0", () => console.log(`MerkatoNet is running at ${config.publicUrl}`));

let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  stopJobs();
  stopTelegram();
  geoProcess?.kill();
  server.closeAllConnections();
  server.close();
  await shutdownDb();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
