import { createHash, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Express } from "express";
import { users } from "@shared/schema";
import { config } from "../config";
import { db } from "../db";
import { loadActor } from "../core/auth";
import { handle, setPush, type Incoming, type Outgoing, type Upload } from "./engine";

const MAX_DOWNLOAD = 20 * 1024 * 1024; // Telegram's own limit for bots

interface TgFile { file_id: string; file_name?: string; file_size?: number; mime_type?: string }
interface TgMessage {
  chat: { id: number; type: string }; text?: string; caption?: string; location?: { longitude: number; latitude: number };
  document?: TgFile; voice?: TgFile; audio?: TgFile; photo?: TgFile[];
}
export interface TgUpdate { update_id: number; message?: TgMessage; callback_query?: { id: string; data?: string; from: { id: number }; message?: { chat: { id: number; type: string } } } }

const url = (method: string) => `${config.telegram.api}/bot${config.telegram.token}/${method}`;
/** Network errors can quote the request URL, and the URL contains the bot token. */
const scrub = (e: unknown) => String((e as Error)?.message ?? e).replaceAll(config.telegram.token ?? "\0", "***");

async function api<T>(method: string, body: Record<string, unknown> | FormData, timeout = 30_000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url(method), {
      method: "POST", signal: AbortSignal.timeout(timeout),
      ...(body instanceof FormData ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const j = (await r.json()) as { ok: boolean; result: T; description?: string; parameters?: { retry_after?: number } };
    if (j.ok) return j.result;
    if (r.status === 429 && attempt < 3) {
      await new Promise((ok) => setTimeout(ok, (j.parameters?.retry_after ?? 2) * 1000));
      continue;
    }
    throw new Error(`${method}: ${j.description ?? r.status}`);
  }
}

async function download(f: TgFile, fallback: string): Promise<Upload> {
  if ((f.file_size ?? 0) > MAX_DOWNLOAD) throw new Error("too_large");
  const { file_path } = await api<{ file_path: string }>("getFile", { file_id: f.file_id });
  const r = await fetch(`${config.telegram.api}/file/bot${config.telegram.token}/${file_path}`, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return { name: f.file_name ?? fallback, data: Buffer.from(await r.arrayBuffer()) };
}

async function send(chatId: number | string, messages: Outgoing[]) {
  for (const m of messages) {
    const reply_markup = m.buttons?.length
      ? { inline_keyboard: m.buttons.map((row) => row.map((b) => ({ text: b.label, callback_data: b.data }))) } : undefined;
    // A picture caption holds 1024 characters, so longer texts follow as their own message.
    if (m.image && m.text.length <= 1000) {
      const f = new FormData();
      f.set("chat_id", String(chatId));
      f.set("caption", m.text);
      if (reply_markup) f.set("reply_markup", JSON.stringify(reply_markup));
      f.set("photo", new Blob([new Uint8Array(m.image)]), "image.png");
      await api("sendPhoto", f);
    } else {
      if (m.image) {
        const f = new FormData();
        f.set("chat_id", String(chatId));
        f.set("photo", new Blob([new Uint8Array(m.image)]), "image.png");
        await api("sendPhoto", f);
      }
      await api("sendMessage", { chat_id: chatId, text: m.text.slice(0, 4096), reply_markup, link_preview_options: { is_disabled: true } });
    }
    if (m.audio) {
      const f = new FormData();
      f.set("chat_id", String(chatId));
      f.set("voice", new Blob([new Uint8Array(m.audio)], { type: "audio/ogg" }), "voice.ogg");
      await api("sendVoice", f);
    }
  }
}

const chains = new Map<number, Promise<void>>();
/** Chats run side by side, but one chat's messages stay in order even while a photo is still downloading. */
export function onUpdate(u: TgUpdate): Promise<void> {
  const id = (u.message?.chat ?? u.callback_query?.message?.chat)?.id ?? 0;
  const run = (chains.get(id) ?? Promise.resolve()).then(() => processUpdate(u)).catch((e) => console.error("[telegram]", scrub(e)));
  chains.set(id, run);
  void run.then(() => { if (chains.get(id) === run) chains.delete(id); });
  return run;
}

async function processUpdate(u: TgUpdate): Promise<void> {
  const chat = u.message?.chat ?? u.callback_query?.message?.chat;
  if (!chat) return;
  if (u.callback_query) await api("answerCallbackQuery", { callback_query_id: u.callback_query.id }).catch(() => {});
  // Farmer data must not land in a group where others can read along.
  if (chat.type !== "private") return;
  const input: Incoming = {};
  const m = u.message;
  try {
    if (u.callback_query) input.data = u.callback_query.data;
    else if (m?.photo?.length) input.photo = await download(m.photo[m.photo.length - 1], "photo.jpg");
    else if (m?.voice || m?.audio) input.voice = await download((m.voice ?? m.audio)!, "voice.ogg");
    else if (m?.document) input.file = await download(m.document, "file");
    else if (m?.location) input.location = [m.location.longitude, m.location.latitude];
    else input.text = m?.text ?? "";
  } catch (e) {
    console.error("[telegram]", scrub(e));
    await send(chat.id, [{ text: "This file could not be fetched. The limit is 20 MB." }]);
    return;
  }
  const [linked] = await db.select({ id: users.id }).from(users).where(eq(users.telegramId, String(chat.id)));
  await send(chat.id, await handle(`tg:${chat.id}`, linked ? await loadActor(linked.id) : null, input));
}

export let telegramName: string | null = null;

export async function startTelegram(app: Express): Promise<() => void> {
  if (!config.telegram.token) return () => {};
  setPush(send);
  let stopped = false;
  const connect = async () => {
    telegramName = (await api<{ username: string }>("getMe", {})).username;
    await api("setMyCommands", { commands: [{ command: "menu", description: "Menu" }, { command: "deliver", description: "Record a delivery" }, { command: "language", description: "Afaan / ቋንቋ / Language" }] });
  };
  if (config.telegram.mode === "webhook") {
    const secret = createHash("sha256").update(`webhook:${config.telegram.token}`).digest("hex");
    app.post("/telegram/webhook", (req, res) => {
      const given = Buffer.from(String(req.headers["x-telegram-bot-api-secret-token"] ?? ""));
      const want = Buffer.from(secret);
      if (given.length !== want.length || !timingSafeEqual(given, want)) return void res.sendStatus(403);
      res.sendStatus(200);
      void onUpdate(req.body);
    });
    connect().then(() => api("setWebhook", { url: `${config.publicUrl}/telegram/webhook`, secret_token: secret, allowed_updates: ["message", "callback_query"] }))
      .catch((e) => console.error("[telegram]", scrub(e)));
  } else {
    void (async () => {
      let offset = 0, connected = false;
      while (!stopped) {
        try {
          if (!connected) { await connect(); await api("deleteWebhook", {}); connected = true; console.log(`[telegram] @${telegramName} is listening`); }
          const updates = await api<TgUpdate[]>("getUpdates", { offset, timeout: 25, allowed_updates: ["message", "callback_query"] }, 40_000);
          for (const u of updates) {
            offset = u.update_id + 1;
            void onUpdate(u);
          }
        } catch (e) {
          if (stopped) break;
          console.error("[telegram]", scrub(e));
          await new Promise((ok) => setTimeout(ok, 5000));
        }
      }
    })();
  }
  return () => { stopped = true; setPush(null); };
}
