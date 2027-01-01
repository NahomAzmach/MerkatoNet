export type Lang = "en" | "am" | "om";
export type Role = "manager" | "clerk";
export type Risk = "low" | "high" | "more_info_needed";
/** A = EU-ready lot, HOLD = kept apart until someone decides, B = domestic / non-EU lot. */
export type Lane = "A" | "HOLD" | "B";
export type YesNo = "yes" | "no" | "unsure";

export type Geometry =
  | { type: "Point"; coordinates: [number, number] }
  | { type: "Polygon"; coordinates: [number, number][][] };

export interface Answers {
  /** Was this coffee already here before 2021? */
  coffeeBefore2021: YesNo;
  /** Were shade or forest trees cut on this plot since 2021? */
  treesCut: YesNo;
  /** Does the farmer hold a right to use this land (certificate, or recognised by the kebele)? */
  landRight: YesNo;
}

export interface ScreeningDetails {
  indicators: Record<string, string>;
  stats: Record<string, unknown>;
  engineVersion: string;
  token?: string;
}

export interface Imagery {
  status: "ok" | "no_clear_scene";
  before_date?: string;
  after_date?: string;
  before_scene?: string;
  after_scene?: string;
  ndvi_before?: number;
  ndvi_after?: number;
  ndvi_change?: number;
  ndvi_relative_change?: number;
  canopy_signal?: "stable" | "possible_thinning";
  source?: string;
}

export interface PhotoMeta {
  takenAt: string | null;
  lat: number | null;
  lon: number | null;
  width?: number;
  height?: number;
  /** Distance from the photo position to the plot, when the photo carries one. */
  distanceM?: number | null;
}

export interface AiReview {
  coffeeVisible: YesNo;
  shadeCanopyVisible: YesNo;
  concerns: string[];
  contradictions: string[];
  model: string;
}

export type PlotState =
  | "checking" | "check_failed" | "cleared" | "cleared_by_review"
  | "needs_evidence" | "evidence_submitted" | "flagged" | "quarantined" | "under_appeal" | "fix_geometry";

export const LABEL_PRESCREENED = "Pre-Screened — Ready for Operator Review";

/** What is known about a plot, reduced to one state. The order of the rules is the policy. */
export function plotState(
  reg: { blocking: string[]; override: string | null; overrideRisk: Risk | null; appealStatus?: string | null },
  plot: { status: string; risk: Risk | null },
  evidenceStatus?: string | null,
): PlotState {
  const appealed = reg.appealStatus === "open";
  if (reg.override === "quarantined") return appealed ? "under_appeal" : "quarantined";
  // No review can stand in for missing geolocation: it is a legal requirement, not a judgement.
  if (reg.blocking.length) return "fix_geometry";
  if (plot.status === "error") return "check_failed";
  if (plot.status !== "done" || !plot.risk) return "checking";
  // A review made when the maps were only inconclusive doesn't cover loss found later.
  if (reg.override === "cleared" && (plot.risk !== "high" || reg.overrideRisk === "high")) return "cleared_by_review";
  if (plot.risk === "low") return "cleared";
  // An appeal keeps the cherry apart instead of sending it to Lot B before a person has looked.
  if (plot.risk === "high") return appealed ? "under_appeal" : "flagged";
  return evidenceStatus === "submitted" ? "evidence_submitted" : "needs_evidence";
}

export const LANE_OF: Record<PlotState, Lane> = {
  cleared: "A", cleared_by_review: "A",
  checking: "HOLD", check_failed: "HOLD", needs_evidence: "HOLD", evidence_submitted: "HOLD", fix_geometry: "HOLD",
  under_appeal: "HOLD",
  flagged: "B", quarantined: "B",
};

/** A delivery is only as clean as its worst plot. Cherry from a farmer with no mapped plot waits. */
export function laneFor(states: PlotState[]): { lane: Lane; reasons: string[] } {
  if (!states.length) return { lane: "HOLD", reasons: ["unmapped"] };
  const lanes = states.map((s) => LANE_OF[s]);
  const lane: Lane = lanes.includes("B") ? "B" : lanes.includes("HOLD") ? "HOLD" : "A";
  const reasons = [...new Set(states.filter((s) => LANE_OF[s] === lane))];
  return { lane, reasons };
}

/**
 * More cherry than the land can plausibly grow usually means someone else's coffee is being
 * delivered under this farmer's plot. Typical smallholder yields are far below this ceiling.
 */
export const MAX_CHERRY_KG_PER_HA = 12_000;

export function currentSeason(d = new Date()): string {
  const y = d.getUTCMonth() >= 8 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${y}/${String((y + 1) % 100).padStart(2, "0")}`;
}

export const DOCUMENT_CATEGORIES = [
  "cooperative_registration", "land_use", "export_licence", "labour_environment", "tax_trade", "other",
] as const;
