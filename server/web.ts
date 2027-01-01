import fs from "node:fs";
import type { Server } from "node:http";
import path from "node:path";
import express, { type Express } from "express";
import { config } from "./config";

/** Development: Vite with live reload. Production: the built files. */
export async function serveWeb(app: Express, server: Server) {
  if (config.production) {
    const dist = path.resolve("dist/public");
    if (!fs.existsSync(dist)) throw new Error("dist/public is missing. Run `npm run build` first.");
    app.use(express.static(dist, { index: false, maxAge: "1h" }));
    app.get("*", (_req, res) => void res.sendFile(path.join(dist, "index.html")));
    return;
  }
  const { createServer } = await import("vite");
  const vite = await createServer({ server: { middlewareMode: true, hmr: { server } }, appType: "spa" });
  app.use(vite.middlewares);
}
