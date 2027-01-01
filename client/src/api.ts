import { QueryClient, useMutation, useQuery, type UseMutationOptions } from "@tanstack/react-query";
import type { Answers, Geometry, Imagery, Lane, Lang, PhotoMeta, PlotState, Risk, Role, ScreeningDetails } from "@shared/domain";
import type * as S from "@shared/schema";

/** What a row looks like after a trip through JSON. */
type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;

export interface Me { user: { id: number; name: string; role: Role; lang: Lang; telegram: boolean; inviteCode: string | null } | null; station?: Json<S.Station> }
export interface Status { geo: boolean; engine: "whisp" | "local" | null; speechOut: boolean; speechIn: boolean; telegram: string | null; sms: boolean; ai: boolean }
export interface PlotView {
  id: number; label: string; place: string | null; source: string; season: string; fixes: string[]; issues: string[]; blocking: string[];
  state: PlotState; lane: Lane; farmer: { id: number; code: string; name: string | null; consent: boolean };
  hash: string; geometry: Geometry; kind: "point" | "polygon"; areaHa: number | null; areaSource: string | null;
  risk: Risk | null; engine: string | null; screenedAt: string | null; error: string | null;
  imageryStatus: string; imagery: Imagery | null; hasImage: boolean;
  appeal: { status: string; note: string | null; at: string } | null; decision: { kind: string; note: string | null; at: string } | null;
  evidenceStatus: string | null; createdAt: string;
}
export interface PlotDetail extends PlotView {
  details: ScreeningDetails | null;
  evidence: (Json<Omit<S.Evidence, "answers" | "aiReview">> & { answers: Answers | null; aiReview: import("@shared/domain").AiReview | null; photo: PhotoMeta | null; mine: boolean }) | null;
  history: { at: string; actor: string; action: string; data: Record<string, unknown> }[];
}
export type DeliveryView = Json<S.Delivery> & { farmer: { code: string; name: string | null }; lot: { id: number; code: string; status: string } | null; now: { lane: Lane; reasons: string[] } | null };
export interface Check { code: string; count?: number; items?: string[] }
export type LotView = Json<S.Lot> & { kg: number; deliveries: number; plots: number; check: { blockers: Check[]; warnings: Check[] } | null; listing: Json<S.Listing> | null };
export interface FarmerView { id: number; code: string; name: string | null; phone: string | null; consentAt: string | null; erasedAt: string | null; plots: number }
export interface PublicLot {
  code: string; token: string; lane: "A" | "B"; status: string; season: string; sealedAt: string | null; label: string | null; station: string; cooperative: string;
  region: string; woreda: string; cherryKg: number; deliveries: number; plots: number; areaHa: number; clearedByMaps: number; clearedByReview: number; whispScreened: boolean; packSha256: string | null;
}
export type PublicListing = Json<S.Listing> & { lot: PublicLot; offers: number; bestOffer: number | null };
export interface ImportReport { added: number; updated: number; farmersAdded: number; totalRows: number; rejected: { ref: string; label: string | null; issues: string[] }[]; fixes: Record<string, number>; issues: Record<string, number> }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly details?: any) { super(message); }
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const r = await fetch(`/api${url}`, {
    method, headers: body && !isForm ? { "content-type": "application/json" } : undefined, body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && url !== "/auth/login") queryClient.setQueryData(["/me"], { user: null });
    throw new ApiError(j?.message ?? "The server didn't answer properly. Try again.", r.status, j?.code ?? "server", j?.details);
  }
  return j as T;
}
export const formData = (fields: Record<string, string | Blob | null | undefined>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v != null) f.set(k, v);
  return f;
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: ({ queryKey }) => api("GET", queryKey[0] as string),
      staleTime: 5000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500),
    },
  },
});
export const useGet = <T,>(url: string, opts: { every?: number | false; enabled?: boolean } = {}) =>
  useQuery<T>({ queryKey: [url], refetchInterval: opts.every ?? false, enabled: opts.enabled });
/** One change can move plots, lots and deliveries at once, so everything on screen is fetched again. */
export function useAct<T = unknown, V = void>(fn: (v: V) => Promise<T>, opts: Omit<UseMutationOptions<T, Error, V>, "mutationFn"> = {}) {
  return useMutation<T, Error, V>({ ...opts, mutationFn: fn, onSuccess: (...a) => { void queryClient.invalidateQueries(); return opts.onSuccess?.(...a); } });
}
export const useMe = () => useGet<Me>("/me").data;
