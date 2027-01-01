import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { PhotoMeta } from "@shared/domain";
import { media, type Media } from "@shared/schema";
import { config } from "../config";
import { db } from "../db";
import { AppError, notFound } from "./errors";
import { geo } from "./geo";

export const mediaPath = (file: string) => path.join(config.dataDir, "media", path.basename(file));
export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Trust the bytes, not the name or the declared type. */
export function sniff(b: Buffer): { mime: string; ext: string } | null {
  const s = b.subarray(0, 16).toString("latin1");
  if (s.startsWith("\xff\xd8\xff")) return { mime: "image/jpeg", ext: "jpg" };
  if (s.startsWith("\x89PNG")) return { mime: "image/png", ext: "png" };
  if (s.startsWith("RIFF") && s.slice(8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  if (s.startsWith("%PDF")) return { mime: "application/pdf", ext: "pdf" };
  if (s.startsWith("OggS")) return { mime: "audio/ogg", ext: "ogg" };
  if (s.startsWith("\x1aE\xdf\xa3")) return { mime: "audio/webm", ext: "webm" };
  if (s.slice(4, 8) === "ftyp") return { mime: "audio/mp4", ext: "m4a" };
  if (s.startsWith("ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { mime: "audio/mpeg", ext: "mp3" };
  if (s.startsWith("RIFF") && s.slice(8, 12) === "WAVE") return { mime: "audio/wav", ext: "wav" };
  return null;
}

export async function saveMedia(
  stationId: number | null, kind: Media["kind"], name: string, data: Buffer, extra: { category?: string } = {},
): Promise<Media> {
  const type = sniff(data);
  const wanted = { photo: "image/", imagery: "image/", voice: "audio/", document: "" }[kind];
  if (!type || !type.mime.startsWith(wanted) || (kind === "document" && type.mime.startsWith("audio/"))) {
    throw new AppError(
      kind === "document" ? "Upload a PDF or a photo of the document." : kind === "voice" ? "This is not a voice recording." : "This is not a photo.",
      400, `bad_${kind}`,
    );
  }
  const id = randomUUID();
  let meta: PhotoMeta | null = null;
  let lightFile: string | null = null;
  if (kind === "photo" || (kind === "document" && type.mime.startsWith("image/"))) {
    const p = await geo.photo(data);
    meta = { takenAt: p.taken_at, lat: p.lat, lon: p.lon, width: p.width, height: p.height };
    lightFile = `${id}-light.jpg`;
    await fs.writeFile(mediaPath(lightFile), Buffer.from(p.jpeg, "base64"));
  }
  const file = `${id}.${type.ext}`;
  await fs.writeFile(mediaPath(file), data);
  const [row] = await db.insert(media).values({
    stationId, kind, file, lightFile, name: name.slice(0, 200), mime: type.mime, size: data.length, sha256: sha256(data), meta, category: extra.category,
  }).returning();
  return row;
}

export async function getMedia(id: number): Promise<Media> {
  const [m] = await db.select().from(media).where(eq(media.id, id));
  if (!m || m.deletedAt) throw notFound("File");
  return m;
}
export const readMedia = (m: Media, light = false) => fs.readFile(mediaPath(light && m.lightFile ? m.lightFile : m.file));
