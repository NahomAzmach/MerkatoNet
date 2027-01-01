import { and, eq, lt } from "drizzle-orm";
import { notifications } from "@shared/schema";
import { config } from "../config";
import { db } from "../db";

export const smsReady = () => !!(config.sms.apiKey && config.sms.username);

export async function queueSms(stationId: number, phone: string, body: string) {
  await db.insert(notifications).values({
    stationId, channel: "sms", recipient: phone, body: body.slice(0, 459), status: smsReady() ? "queued" : "not_configured",
  });
}

/** Africa's Talking: reaches a clerk whose phone has no data. */
async function sendSms(to: string, message: string): Promise<void> {
  const sandbox = config.sms.username === "sandbox";
  const url = process.env.AFRICASTALKING_API_URL ?? `https://api.${sandbox ? "sandbox." : ""}africastalking.com/version1/messaging`;
  const r = await fetch(url, {
    method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { apiKey: config.sms.apiKey!, accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: config.sms.username!, to, message, ...(config.sms.sender ? { from: config.sms.sender } : {}) }),
  });
  if (!r.ok) throw new Error(`Africa's Talking answered HTTP ${r.status}`);
  const recipient = (await r.json())?.SMSMessageData?.Recipients?.[0];
  if (!recipient || recipient.statusCode >= 200) throw new Error(recipient?.status ?? "The message was not accepted");
}

export async function flushSms() {
  if (!smsReady()) return;
  const due = await db.select().from(notifications)
    .where(and(eq(notifications.channel, "sms"), eq(notifications.status, "queued"), lt(notifications.attempts, 5))).limit(20);
  for (const n of due) {
    try {
      await sendSms(n.recipient, n.body);
      await db.update(notifications).set({ status: "sent", error: null }).where(eq(notifications.id, n.id));
    } catch (e) {
      const attempts = n.attempts + 1;
      await db.update(notifications).set({ attempts, error: (e as Error).message, status: attempts >= 5 ? "failed" : "queued" }).where(eq(notifications.id, n.id));
    }
  }
}
