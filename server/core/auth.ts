import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { currentSeason, type Lang, type Role } from "@shared/domain";
import { stations, users, type Station, type User } from "@shared/schema";
import { config } from "../config";
import { db } from "../db";
import { record } from "./audit";
import { AppError } from "./errors";

const kdf = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const COOKIE = "merkatonet";
const MAX_AGE_S = 30 * 24 * 3600;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await kdf(password, salt, 32)).toString("hex")}`;
}
export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(":");
  return timingSafeEqual(await kdf(password, Buffer.from(salt, "hex"), 32), Buffer.from(key, "hex"));
}

/** The password hash is part of the signature, so a new password signs every other device out. */
const sign = (v: string, passwordHash: string | null) => createHmac("sha256", config.sessionSecret).update(`${v}|${passwordHash}`).digest("base64url");

export function startSession(res: Response, user: Pick<User, "id" | "passwordHash">) {
  const body = `${user.id}.${Math.floor(Date.now() / 1000) + MAX_AGE_S}`;
  res.cookie(COOKIE, `${body}.${sign(body, user.passwordHash)}`, {
    httpOnly: true, sameSite: "lax", secure: config.publicUrl.startsWith("https"), maxAge: MAX_AGE_S * 1000,
  });
}
export const endSession = (res: Response) => res.clearCookie(COOKIE);

async function sessionActor(req: Request): Promise<Actor | null> {
  const raw = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const m = raw?.match(/^(\d{1,9})\.(\d{1,12})\.([\w-]+)$/);
  if (!m || Number(m[2]) < Date.now() / 1000) return null;
  const actor = await loadActor(Number(m[1]));
  if (!actor) return null;
  const expected = Buffer.from(sign(`${m[1]}.${m[2]}`, actor.user.passwordHash)), given = Buffer.from(m[3]);
  return given.length === expected.length && timingSafeEqual(given, expected) ? actor : null;
}

export interface Actor { user: User; station: Station }
declare global {
  namespace Express { interface Request { actor?: Actor } }
}

export async function loadActor(userId: number): Promise<Actor | null> {
  const [row] = await db.select({ user: users, station: stations }).from(users)
    .innerJoin(stations, eq(users.stationId, stations.id)).where(and(eq(users.id, userId), eq(users.active, true)));
  return row ?? null;
}

export async function attachActor(req: Request, _res: Response, next: NextFunction) {
  req.actor = (await sessionActor(req)) ?? undefined;
  next();
}
export function requireUser(req: Request, _res: Response, next: NextFunction) {
  next(req.actor ? undefined : new AppError("Sign in first.", 401, "signed_out"));
}
export function requireManager(a: Actor) {
  if (a.user.role !== "manager") throw new AppError("Only the station manager can do this.", 403, "manager_only");
}
export const actorName = (a: Actor) => `${a.user.name} (${a.user.role} #${a.user.id})`;
export const newToken = () => randomBytes(12).toString("base64url");
export const newInvite = () => randomBytes(5).toString("hex").toUpperCase();

export async function createStation(input: {
  station: string; cooperative: string; region: string; woreda: string; name: string; username: string; password: string; lang: Lang;
}): Promise<Actor> {
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.username, input.username));
    if (taken) throw new AppError("This username is taken. Choose another.", 409, "username_taken");
    const stem = input.station.normalize("NFD").replace(/[^a-zA-Z]/g, "").slice(0, 4).toUpperCase() || "WS";
    const [station] = await tx.insert(stations).values({
      code: `${stem}-${randomBytes(2).toString("hex").toUpperCase()}`, name: input.station, cooperative: input.cooperative,
      region: input.region, woreda: input.woreda, defaultLang: input.lang, season: currentSeason(),
    }).returning();
    const [user] = await tx.insert(users).values({
      stationId: station.id, name: input.name, role: "manager", lang: input.lang, username: input.username, passwordHash, inviteCode: newInvite(),
    }).returning();
    await record(tx, station.id, `${user.name} (manager #${user.id})`, "station.created", station.code);
    return { user, station };
  });
}

export async function invite(actor: Actor, input: { name: string; role: Role; lang: Lang }): Promise<User> {
  requireManager(actor);
  return db.transaction(async (tx) => {
    const [user] = await tx.insert(users).values({ stationId: actor.station.id, ...input, inviteCode: newInvite() }).returning();
    await record(tx, actor.station.id, actorName(actor), "team.invited", `user #${user.id}`, { role: input.role });
    return user;
  });
}
