import { createHash } from "node:crypto";
import { asc, desc, eq, sql } from "drizzle-orm";
import { audit } from "@shared/schema";
import { db, type Tx } from "../db";

const GENESIS = "0".repeat(64);

/** JSON with sorted keys: the database does not keep key order, and the hash must not depend on it. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => stableJson(x === undefined ? null : x)).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stableJson(x)}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

const digest = (prev: string, r: { stationId: number; at: Date; actor: string; action: string; subject: string; data: unknown }) =>
  createHash("sha256")
    .update(stableJson([prev, r.stationId, r.at.toISOString(), r.actor, r.action, r.subject, r.data]))
    .digest("hex");

/** Must be called inside the transaction that makes the change, so the log can't disagree with the data. */
export async function record(
  tx: Tx, stationId: number, actor: string, action: string, subject: string, data: Record<string, unknown> = {},
) {
  await tx.execute(sql`select pg_advisory_xact_lock(7301, ${stationId}::int)`);
  const [last] = await tx.select({ hash: audit.hash }).from(audit).where(eq(audit.stationId, stationId)).orderBy(desc(audit.id)).limit(1);
  const row = { stationId, at: new Date(), actor, action, subject, data: JSON.parse(stableJson(data)) };
  const prevHash = last?.hash ?? GENESIS;
  await tx.insert(audit).values({ ...row, prevHash, hash: digest(prevHash, row) });
}

export async function verifyChain(stationId: number): Promise<{ ok: boolean; entries: number; brokenAt?: number; head: string }> {
  const rows = await db.select().from(audit).where(eq(audit.stationId, stationId)).orderBy(asc(audit.id));
  let prev = GENESIS;
  for (const r of rows) {
    if (r.prevHash !== prev || digest(prev, r) !== r.hash) return { ok: false, entries: rows.length, brokenAt: r.id, head: prev };
    prev = r.hash;
  }
  return { ok: true, entries: rows.length, head: prev };
}
