import { boolean, doublePrecision, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type {
  AiReview, Answers, Geometry, Imagery, Lane, Lang, PhotoMeta, Risk, Role, ScreeningDetails,
} from "./domain";

const at = (name: string) => timestamp(name, { withTimezone: true });
const created = () => at("created_at").notNull().defaultNow();

export const stations = pgTable("stations", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  cooperative: text("cooperative").notNull().default(""),
  region: text("region").notNull().default(""),
  woreda: text("woreda").notNull().default(""),
  defaultLang: text("default_lang").$type<Lang>().notNull().default("om"),
  season: text("season").notNull(),
  alertPhone: text("alert_phone"),
  createdAt: created(),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  stationId: integer("station_id").notNull().references(() => stations.id),
  name: text("name").notNull(),
  role: text("role").$type<Role>().notNull(),
  lang: text("lang").$type<Lang>().notNull().default("en"),
  username: text("username").unique(),
  passwordHash: text("password_hash"),
  telegramId: text("telegram_id").unique(),
  inviteCode: text("invite_code").unique(),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
});

export const farmers = pgTable("farmers", {
  id: serial("id").primaryKey(),
  stationId: integer("station_id").notNull().references(() => stations.id),
  code: text("code").notNull(),
  // Name and phone are only ever stored after consent is recorded (Proclamation 1321/2024).
  name: text("name"),
  phone: text("phone"),
  consentAt: at("consent_at"),
  consentBy: integer("consent_by").references(() => users.id),
  erasedAt: at("erased_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("farmer_code").on(t.stationId, t.code)]);

/** One row per piece of ground. Screening belongs to the ground, so it is reused across seasons and stations. */
export const plots = pgTable("plots", {
  hash: text("hash").primaryKey(),
  geometry: jsonb("geometry").$type<Geometry>().notNull(),
  kind: text("kind").$type<"point" | "polygon">().notNull(),
  areaHa: doublePrecision("area_ha"),
  areaSource: text("area_source"),
  status: text("status").$type<"pending" | "running" | "done" | "error">().notNull().default("pending"),
  risk: text("risk").$type<Risk>(),
  engine: text("engine"),
  details: jsonb("details").$type<ScreeningDetails>(),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: at("next_attempt_at").notNull().defaultNow(),
  screenedAt: at("screened_at"),
  imageryStatus: text("imagery_status").$type<"pending" | "running" | "done" | "error">().notNull().default("pending"),
  imageryAttempts: integer("imagery_attempts").notNull().default(0),
  imagery: jsonb("imagery").$type<Imagery>(),
  imageryMediaId: integer("imagery_media_id"),
  createdAt: created(),
});

/**
 * Farmers change washing stations between harvests, so a plot is never "owned" by a station.
 * The roster is keyed on (plot_geometry_hash, harvest_season, washing_station_id).
 */
export const registrations = pgTable("registrations", {
  id: serial("id").primaryKey(),
  plotHash: text("plot_geometry_hash").notNull().references(() => plots.hash),
  season: text("harvest_season").notNull(),
  stationId: integer("washing_station_id").notNull().references(() => stations.id),
  farmerId: integer("farmer_id").notNull().references(() => farmers.id),
  label: text("label").notNull(),
  place: text("place"),
  source: text("source").notNull(),
  fixes: jsonb("fixes").$type<string[]>().notNull().default([]),
  issues: jsonb("issues").$type<string[]>().notNull().default([]),
  blocking: jsonb("blocking").$type<string[]>().notNull().default([]),
  override: text("override").$type<"cleared" | "quarantined">(),
  overrideRisk: text("override_risk").$type<Risk>(),
  overrideNote: text("override_note"),
  overrideBy: integer("override_by").references(() => users.id),
  overrideAt: at("override_at"),
  appealNote: text("appeal_note"),
  appealAt: at("appeal_at"),
  appealStatus: text("appeal_status").$type<"open" | "upheld" | "rejected">(),
  createdBy: integer("created_by").references(() => users.id),
  notifiedState: text("notified_state"),
  createdAt: created(),
}, (t) => [
  uniqueIndex("roster_key").on(t.plotHash, t.season, t.stationId),
  index("roster_farmer").on(t.farmerId, t.season),
]);

export const media = pgTable("media", {
  id: serial("id").primaryKey(),
  stationId: integer("station_id").references(() => stations.id),
  kind: text("kind").$type<"photo" | "voice" | "document" | "imagery">().notNull(),
  file: text("file").notNull(),
  lightFile: text("light_file"),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  category: text("category"),
  meta: jsonb("meta").$type<PhotoMeta>(),
  deletedAt: at("deleted_at"),
  createdAt: created(),
});

export const evidence = pgTable("evidence", {
  id: serial("id").primaryKey(),
  registrationId: integer("registration_id").notNull().references(() => registrations.id),
  status: text("status").$type<"requested" | "submitted" | "approved" | "rejected">().notNull().default("requested"),
  lang: text("lang").$type<Lang>().notNull().default("en"),
  photoId: integer("photo_id").references(() => media.id),
  voiceId: integer("voice_id").references(() => media.id),
  statement: text("statement"),
  statementSource: text("statement_source").$type<"typed" | "asr" | "person">(),
  translation: text("translation"),
  translationSource: text("translation_source").$type<"ai" | "person">(),
  terms: jsonb("terms").$type<string[]>().notNull().default([]),
  answers: jsonb("answers").$type<Answers>(),
  aiReview: jsonb("ai_review").$type<AiReview>(),
  enriched: boolean("enriched").notNull().default(false),
  submittedBy: integer("submitted_by").references(() => users.id),
  submittedAt: at("submitted_at"),
  reviewedBy: integer("reviewed_by").references(() => users.id),
  reviewedAt: at("reviewed_at"),
  reviewNote: text("review_note"),
  createdAt: created(),
}, (t) => [index("evidence_registration").on(t.registrationId)]);

export const lots = pgTable("lots", {
  id: serial("id").primaryKey(),
  stationId: integer("station_id").notNull().references(() => stations.id),
  season: text("season").notNull(),
  lane: text("lane").$type<"A" | "B">().notNull(),
  originalLane: text("original_lane").$type<"A" | "B">().notNull(),
  code: text("code").notNull().unique(),
  status: text("status").$type<"open" | "sealed">().notNull().default("open"),
  token: text("token").notNull().unique(),
  sealedAt: at("sealed_at"),
  sealedBy: integer("sealed_by").references(() => users.id),
  packFile: text("pack_file"),
  packSha256: text("pack_sha256"),
  packSize: integer("pack_size"),
  retainUntil: at("retain_until"),
  createdAt: created(),
});

export const deliveries = pgTable("deliveries", {
  id: serial("id").primaryKey(),
  stationId: integer("station_id").notNull().references(() => stations.id),
  season: text("season").notNull(),
  farmerId: integer("farmer_id").notNull().references(() => farmers.id),
  registrationIds: jsonb("registration_ids").$type<number[]>().notNull(),
  kg: doublePrecision("kg").notNull(),
  lane: text("lane").$type<Lane>().notNull(),
  lotId: integer("lot_id").references(() => lots.id),
  reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
  warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
  token: text("token").notNull().unique(),
  recordedBy: integer("recorded_by").notNull().references(() => users.id),
  movedAt: at("moved_at"),
  createdAt: created(),
}, (t) => [index("delivery_lot").on(t.lotId), index("delivery_station").on(t.stationId, t.season)]);

export const listings = pgTable("listings", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().unique().references(() => lots.id),
  process: text("process").notNull(),
  greenKg: doublePrecision("green_kg").notNull(),
  askUsdPerKg: doublePrecision("ask_usd_per_kg").notNull(),
  notes: text("notes").notNull().default(""),
  status: text("status").$type<"active" | "committed" | "withdrawn">().notNull().default("active"),
  createdAt: created(),
});

export const offers = pgTable("offers", {
  id: serial("id").primaryKey(),
  listingId: integer("listing_id").notNull().references(() => listings.id),
  buyerName: text("buyer_name").notNull(),
  buyerEmail: text("buyer_email").notNull(),
  company: text("company").notNull(),
  country: text("country").notNull(),
  operatorSize: text("operator_size").$type<"micro" | "small" | "medium" | "large">().notNull(),
  kg: doublePrecision("kg").notNull(),
  usdPerKg: doublePrecision("usd_per_kg").notNull(),
  message: text("message").notNull().default(""),
  status: text("status").$type<"open" | "accepted" | "declined">().notNull().default("open"),
  reply: text("reply"),
  token: text("token").notNull().unique(),
  respondedAt: at("responded_at"),
  createdAt: created(),
});

export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  stationId: integer("station_id").notNull().references(() => stations.id),
  channel: text("channel").$type<"sms" | "telegram">().notNull(),
  recipient: text("recipient").notNull(),
  body: text("body").notNull(),
  status: text("status").$type<"queued" | "sent" | "failed" | "not_configured">().notNull().default("queued"),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: created(),
});

/** Append-only. Each row carries the hash of the one before, so an edit to history is detectable. */
export const audit = pgTable("audit", {
  id: serial("id").primaryKey(),
  stationId: integer("station_id").notNull().references(() => stations.id),
  at: at("at").notNull(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  subject: text("subject").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
}, (t) => [index("audit_station").on(t.stationId, t.id)]);

export const chats = pgTable("chats", {
  id: text("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  lang: text("lang").$type<Lang>().notNull().default("en"),
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export type Station = typeof stations.$inferSelect;
export type User = typeof users.$inferSelect;
export type Farmer = typeof farmers.$inferSelect;
export type Plot = typeof plots.$inferSelect;
export type Registration = typeof registrations.$inferSelect;
export type Evidence = typeof evidence.$inferSelect;
export type Media = typeof media.$inferSelect;
export type Lot = typeof lots.$inferSelect;
export type Delivery = typeof deliveries.$inferSelect;
export type Listing = typeof listings.$inferSelect;
export type Offer = typeof offers.$inferSelect;
