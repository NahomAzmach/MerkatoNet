import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as h from "./helpers";

/** A stand-in for api.telegram.org that hands out queued updates and remembers what the bot sends. */
const queue: any[] = [], sent: { method: string; body: any }[] = [];
const fake = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (req.url!.startsWith("/file/")) return void res.end(h.JPEG);
  const method = req.url!.split("/").pop()!;
  const r = new Request("http://x", { method: "POST", headers: req.headers as Record<string, string>, body: new Uint8Array(Buffer.concat(chunks)) });
  const body = req.headers["content-type"]!.startsWith("multipart") ? Object.fromEntries((await r.formData()).entries()) : await r.json();
  if (method !== "getUpdates") sent.push({ method, body });
  const result = { getMe: { username: "merkato_test_bot" }, getUpdates: queue.filter((u) => u.update_id >= (body.offset ?? 0)), getFile: { file_path: "photos/a.jpg" } }[method] ?? true;
  if (method === "getUpdates" && !(result as any[]).length) await new Promise((ok) => setTimeout(ok, 20));
  res.end(JSON.stringify({ ok: true, result }));
});
let stop = () => {};
beforeAll(async () => {
  await h.openDb({ memory: true });
  await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok));
  const { config } = await import("../server/config");
  Object.assign(config.telegram, { token: "T0KEN", api: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, mode: "polling" });
  stop = await (await import("../server/bot/telegram")).startTelegram(express());
});
afterAll(async () => { stop(); await new Promise((ok) => setTimeout(ok, 100)); fake.closeAllConnections(); fake.close(); await h.closeAll(); });

let id = 1;
const message = (chat: number, m: object, type = "private") => queue.push({ update_id: id++, message: { chat: { id: chat, type }, ...m } });
const tap = (chat: number, data: string) => queue.push({ update_id: id++, callback_query: { id: "c", data, from: { id: chat }, message: { chat: { id: chat, type: "private" } } } });
const until = async (ok: () => boolean) => { for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); expect(ok()).toBe(true); };
const texts = () => sent.map((s) => s.body.text ?? s.body.caption ?? "").join("\n");

it("links a phone, records a delivery with a QR slip, and stays silent in groups", async () => {
  const { manager, clerk } = await h.station("Telegram station");
  await h.addPlots(manager, [{ farmer: "F-0001" }]);
  message(-5, { text: `/start ${clerk.user.inviteCode}` }, "group");
  message(42, { text: `/start ${clerk.user.inviteCode}` });
  await until(() => texts().includes("Telegram station"));
  expect(sent.every((s) => s.body.chat_id !== -5)).toBe(true);
  tap(42, "lang:en");
  message(42, { text: "F-0001 75" });
  tap(42, "save");
  await until(() => sent.some((s) => s.method === "sendPhoto"));
  const slip = sent.find((s) => s.method === "sendPhoto")!.body;
  expect(slip.caption).toContain("75 kg");
  expect(JSON.parse(slip.reply_markup).inline_keyboard.flat().length).toBeGreaterThan(0);
  for (const s of sent) for (const b of (typeof s.body.reply_markup === "object" ? s.body.reply_markup?.inline_keyboard ?? [] : []).flat()) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
});
