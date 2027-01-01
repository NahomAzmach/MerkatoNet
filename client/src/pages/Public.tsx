import { Download } from "lucide-react";
import { Link, useLocation } from "wouter";
import type { Lane } from "@shared/domain";
import { LABEL_PRESCREENED } from "@shared/domain";
import type * as S from "@shared/schema";
import { api, useAct, useGet, type PublicListing, type PublicLot } from "../api";
import { useT } from "../lang";
import { PublicShell } from "../Shell";
import { Button, day, Field, kg, LANE_TEXT, LANE_WASH, LaneMark, Load, num, usd } from "../ui";
import { strings } from "./words";

const Wrap = ({ children, narrow }: { children: React.ReactNode; narrow?: boolean }) => <div className={`mx-auto px-5 py-10 ${narrow ? "max-w-2xl" : "max-w-6xl"}`}>{children}</div>;
const place = (l: PublicLot) => [l.woreda, l.region].filter(Boolean).join(", ") || "Ethiopia";
const Prescreened = () => <span className="inline-flex items-center gap-2 rounded bg-a-wash px-2.5 py-1 text-sm font-medium text-a-deep"><LaneMark lane="A" size="sm" />{LABEL_PRESCREENED}</span>;

interface Price { region: string; process: string; deals: number; low: number; mid: number; high: number }
export function Market() {
  const q = useGet<{ listings: PublicListing[]; prices: Price[] }>("/public/listings");
  return (
    <PublicShell>
      <Wrap>
        <h1 className="text-3xl sm:text-4xl">Coffee lots with their evidence</h1>
        <p className="mb-8 mt-2 max-w-2xl text-lg text-soft">Each lot was kept apart from the scale onwards. Make an offer; when the station accepts, the evidence pack opens for your due diligence.</p>
        <Load q={q}>{({ listings, prices }) => (
          <>
            {!listings.length && <div className="card p-6 text-soft">No lots are listed right now. Stations list a lot after sealing it.</div>}
            <ul className="grid gap-4 md:grid-cols-2">
              {listings.map((l) => (
                <li key={l.id} className="card flex flex-col p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="text-xl"><Link href={`/market/${l.id}`} className="hover:underline">{l.lot.station}</Link></h2><p className="text-right text-xl font-semibold">{usd(l.askUsdPerKg)}<span className="text-base font-normal text-soft"> per kg</span></p></div>
                  <p className="text-soft">{place(l.lot)}, {strings.process[l.process]}, {l.lot.season}</p>
                  <p className="mt-3">{kg(l.greenKg)} green, from {l.lot.plots} plots</p>
                  <div className="mt-4 flex flex-1 flex-wrap items-end justify-between gap-3"><Prescreened />
                    {l.status === "committed" ? <span className="text-soft">Sold</span> : <Link href={`/market/${l.id}`} className="link py-1">See lot and make an offer</Link>}</div>
                </li>
              ))}
            </ul>
            {prices.length > 0 && (
              <section className="mt-12">
                <h2 className="mb-1 text-2xl">Agreed prices</h2>
                <p className="mb-4 text-soft">US dollars per kg of green coffee, from accepted offers on this market.</p>
                <div className="card overflow-x-auto"><table className="w-full text-left"><thead className="border-b border-line text-sm text-soft"><tr>{["Region", "Process", "Deals", "Lowest", "Middle", "Highest"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
                  <tbody>{prices.map((p) => <tr key={p.region + p.process} className="border-b border-line last:border-0"><td className="px-4 py-3">{p.region || "Ethiopia"}</td><td className="px-4 py-3">{strings.process[p.process]}</td><td className="px-4 py-3">{p.deals}</td><td className="px-4 py-3">{usd(p.low)}</td><td className="px-4 py-3 font-medium">{usd(p.mid)}</td><td className="px-4 py-3">{usd(p.high)}</td></tr>)}</tbody></table></div>
              </section>
            )}
          </>
        )}</Load>
      </Wrap>
    </PublicShell>
  );
}

function LotFacts({ lot }: { lot: PublicLot }) {
  const rows: [string, React.ReactNode][] = [
    ["Lot", <span className="tagno">{lot.code}</span>], ["Washing station", [lot.station, lot.cooperative].filter(Boolean).join(", ")], ["Place", `${place(lot)}, Ethiopia`], ["Season", lot.season],
    ["Cherry received", `${kg(lot.cherryKg)} in ${lot.deliveries} deliveries`], ["Farm plots", `${lot.plots} (${num(lot.areaHa, 2)} ha)`],
    ...(lot.lane === "A" ? [["Cleared by maps", lot.clearedByMaps], ["Cleared by a person, with field evidence", lot.clearedByReview], ["Screened with", lot.whispScreened ? "FAO Whisp" : "ESA WorldCover and Hansen forest maps. Re-run in FAO Whisp before filing."]] as [string, React.ReactNode][] : []),
    ...(lot.sealedAt ? [["Sealed", day(lot.sealedAt)]] as [string, React.ReactNode][] : []),
    ...(lot.packSha256 ? [["Fingerprint of the evidence pack", <code className="break-all text-sm">{lot.packSha256}</code>]] as [string, React.ReactNode][] : []),
  ];
  return <dl className="card divide-y divide-line">{rows.map(([k, v]) => <div key={k} className="grid gap-x-4 px-5 py-3 sm:grid-cols-[14rem_1fr]"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}</dl>;
}
const Limits = () => <p className="rounded-lg bg-hold-wash px-4 py-3">This lot is pre-screened, not certified. As the EU operator you review the evidence, decide whether the risk is negligible, and file the due diligence statement.</p>;

export function ListingPage({ id }: { id: string }) {
  const q = useGet<PublicListing>(`/public/listings/${id}`);
  const [, go] = useLocation();
  const { error } = useT();
  const offer = useAct((f: Record<string, unknown>) => api<{ token: string }>("POST", `/public/listings/${id}/offers`, f), { onSuccess: (r) => go(`/offer/${r.token}`) });
  return (
    <PublicShell>
      <Wrap>
        <Load q={q}>{(l) => (
          <div className="grid gap-8 lg:grid-cols-[1fr_24rem]">
            <div className="space-y-5">
              <div><h1 className="text-3xl sm:text-4xl">{l.lot.station}</h1><p className="mt-1 text-lg text-soft">{kg(l.greenKg)} green, {strings.process[l.process].toLowerCase()}, asking {usd(l.askUsdPerKg)} per kg</p></div>
              <Prescreened />
              {l.notes && <p className="text-lg">{l.notes}</p>}
              <LotFacts lot={l.lot} />
              <Limits />
            </div>
            {l.status !== "active" ? <div className="card h-fit p-5">This lot is already promised to a buyer.</div> : (
              <form className="card h-fit space-y-4 p-5" onSubmit={(e) => {
                e.preventDefault();
                const f = Object.fromEntries(new FormData(e.currentTarget));
                offer.mutate({ ...f, kg: Number(f.kg), usdPerKg: Number(f.usdPerKg) });
              }}>
                <h2 className="text-xl">Make an offer</h2>
                {l.offers > 0 && <p className="text-soft">{l.offers} so far, highest {usd(l.bestOffer!)} per kg.</p>}
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Kilograms">{(p) => <input {...p} name="kg" type="number" inputMode="decimal" step="any" min={1} max={l.greenKg} defaultValue={l.greenKg} required className="field" />}</Field>
                  <Field label="USD per kg">{(p) => <input {...p} name="usdPerKg" type="number" inputMode="decimal" step="0.01" min="0.01" defaultValue={l.askUsdPerKg} required className="field" />}</Field>
                </div>
                <Field label="Your name">{(p) => <input {...p} name="buyerName" required autoComplete="name" className="field" />}</Field>
                <Field label="Email" hint="Only the station sees it.">{(p) => <input {...p} name="buyerEmail" type="email" required autoComplete="email" className="field" />}</Field>
                <Field label="Company">{(p) => <input {...p} name="company" required autoComplete="organization" className="field" />}</Field>
                <Field label="Country">{(p) => <input {...p} name="country" required autoComplete="country-name" className="field" />}</Field>
                <Field label="Size of your company under EU rules">{(p) => <select {...p} name="operatorSize" className="field" defaultValue="small">{Object.entries(strings.size).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
                <Field label="Message (optional)">{(p) => <textarea {...p} name="message" rows={3} maxLength={2000} className="field" />}</Field>
                {offer.error && <p role="alert" className="text-b-deep">{error(offer.error)}</p>}
                <Button type="submit" busy={offer.isPending} className="w-full">Send offer</Button>
              </form>
            )}
          </div>
        )}</Load>
      </Wrap>
    </PublicShell>
  );
}

export function OfferPage({ token }: { token: string }) {
  const q = useGet<{ offer: S.Offer; listing: S.Listing; lot: PublicLot }>(`/public/offers/${token}`, { every: 20_000 });
  return (
    <PublicShell>
      <Wrap narrow>
        <Load q={q}>{({ offer: o, lot }) => (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl">{{ open: "The station has your offer", accepted: "Your offer was accepted", declined: "Your offer was declined" }[o.status]}</h1>
              <p className="mt-2 text-lg text-soft">{kg(o.kg)} at {usd(o.usdPerKg)} per kg, {usd(o.kg * o.usdPerKg)} in total, for {lot.station}.</p>
            </div>
            {o.reply && <blockquote className="border-l-4 border-forest-mid pl-4 text-lg">{o.reply}</blockquote>}
            {o.status === "open" && <p className="card p-5">Save the address of this page. The answer appears here, and so does the evidence pack once the station accepts.</p>}
            {o.status === "accepted" && <div className="card space-y-3 p-5"><p>The pack holds every plot's location, its screening result, field evidence and the station's documents. It contains farm locations, so share it only for due diligence.</p>
              <a href={`/api/public/offers/${token}/pack`} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-forest px-4 font-medium text-white hover:bg-forest-mid"><Download className="h-5 w-5" />Download evidence pack</a></div>}
            <LotFacts lot={lot} />
            <Limits />
          </div>
        )}</Load>
      </Wrap>
    </PublicShell>
  );
}

type Receipt = { kind: "delivery"; number: string; at: string; kg: number; lane: Lane; reasons: string[]; farmerCode: string; station: string; season: string; lot: { code: string; status: string; token: string } | null } | ({ kind: "lot" } & PublicLot);
/** What someone sees after scanning the code on a bag. */
export function ReceiptPage({ token }: { token: string }) {
  const q = useGet<Receipt>(`/public/receipts/${token}`);
  const { t, reason } = useT();
  return (
    <PublicShell langs>
      <Wrap narrow>
        <Load q={q}>{(r) => r.kind === "lot" ? (
          <div className="space-y-5"><div className={`flex items-center gap-4 rounded-lg p-5 ${LANE_WASH[r.lane]}`}><LaneMark lane={r.lane} size="lg" /><div><h1 className="tagno text-2xl">{r.code}</h1><p>{r.status === "sealed" ? "Sealed" : "Still being filled"}</p></div></div>{r.label && <Prescreened />}<LotFacts lot={r} />{r.lane === "A" && <Limits />}</div>
        ) : (
          <div className="card overflow-hidden">
            <div className={`flex items-center gap-4 p-5 ${LANE_WASH[r.lane]} ${LANE_TEXT[r.lane]}`}><LaneMark lane={r.lane} size="lg" /><h1 className="text-2xl sm:text-3xl">{t(`do_${r.lane}`)}</h1></div>
            <div className="flex flex-wrap items-end justify-between gap-6 p-5">
              <div><p className="tagno text-4xl">{kg(r.kg)}</p><p className="mt-2 text-lg">{r.number}, {t("farmer")} {r.farmerCode}</p><p className="text-soft">{r.station}, {day(r.at)}</p>
                {r.lot && <p className="mt-2"><Link href={`/r/${r.lot.token}`} className="link tagno">{r.lot.code}</Link></p>}</div>
              <img src={`/api/public/receipts/${token}/qr`} width={144} height={144} alt="QR code of this slip" />
            </div>
            <ul className="border-t border-line p-5">{r.reasons.map((x) => <li key={x}>{reason(x)}</li>)}</ul>
            <div className="p-5 pt-0 print:hidden"><Button kind="secondary" onClick={() => window.print()}>{t("print")}</Button></div>
          </div>
        )}</Load>
      </Wrap>
    </PublicShell>
  );
}
