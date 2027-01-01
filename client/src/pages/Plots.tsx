import clsx from "clsx";
import { LocateFixed, MapPin, Upload } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import type { Lane } from "@shared/domain";
import { FIXES, issueText } from "@shared/messages";
import { api, ApiError, formData, useAct, useGet, type FarmerView, type ImportReport, type PlotView } from "../api";
import { position } from "../device";
import { useT } from "../lang";
import { PinMap } from "../map";
import { Button, Check, Dialog, Empty, Field, LaneMark, Load, num, StateTag, Title, useFail, useToast } from "../ui";

type Show = Lane | "all" | "review";
export function Plots() {
  const { t } = useT(), params = new URLSearchParams(useSearch()), [, go] = useLocation();
  const q = useGet<PlotView[]>("/plots", { every: 6000 });
  const [show, setShow] = useState<Show>(params.get("show") === "review" ? "review" : "all"), [find, setFind] = useState("");
  const [open, setOpen] = useState<"upload" | "map" | null>(params.get("do") === "upload" ? "upload" : null);
  const close = () => { setOpen(null); if (params.get("do")) go("/plots", { replace: true }); };
  const fits = (p: PlotView, s: Show) => s === "all" || (s === "review" ? p.state === "evidence_submitted" || (p.state === "under_appeal" && p.evidenceStatus === "submitted") : p.lane === s);
  return (
    <>
      <Title aside={<><Button kind="secondary" onClick={() => setOpen("map")}><MapPin className="h-5 w-5" />{t("map_plot")}</Button><Button onClick={() => setOpen("upload")}><Upload className="h-5 w-5" />{t("upload_list")}</Button></>}>{t("nav_plots")}</Title>
      <Load q={q}>{(all) => {
        const text = find.trim().toLowerCase();
        const list = all.filter((p) => fits(p, show) && (!text || [p.label, p.farmer.code, p.farmer.name, p.place].some((v) => v?.toLowerCase().includes(text))));
        return !all.length ? <Empty>{t("first_body")}</Empty> : (
          <>
            <div className="mb-4 flex flex-wrap items-end gap-4">
              <Field label={t("search")} className="w-full sm:w-64">{(p) => <input {...p} type="search" value={find} onChange={(e) => setFind(e.target.value)} className="field" />}</Field>
              <div role="group" aria-label={t("status")} className="flex flex-wrap gap-2">{(["all", "A", "HOLD", "B", "review"] as Show[]).map((s) => {
                const n = all.filter((p) => fits(p, s)).length;
                return <button key={s} aria-pressed={show === s} onClick={() => setShow(s)} className={clsx("inline-flex min-h-11 items-center gap-2 rounded-md border px-3", show === s ? "border-forest bg-forest text-white" : "border-[#93a39a] bg-white hover:bg-forest-light")}>
                  {s !== "all" && s !== "review" && <LaneMark lane={s} size="sm" />}{s === "all" ? t("all") : s === "review" ? t("st_evidence_submitted") : t(`lane_${s}`)} {n}</button>;
              })}</div>
            </div>
            {!list.length ? <Empty>{t("no_match")}</Empty> : (
              <div className="card overflow-hidden">
                <ul className="divide-y divide-line">{list.map((p) => (
                  <li key={p.id}><Link href={`/plots/${p.id}`} className="block space-y-1 px-4 py-3 hover:bg-mist md:grid md:grid-cols-[1.2fr_15rem_1.2fr_6rem] md:items-center md:gap-4 md:space-y-0">
                    <span className="flex items-start justify-between gap-3 md:contents"><span className="font-semibold">{p.label}</span><StateTag state={p.state} /></span>
                    <span className="flex justify-between gap-3 text-soft md:contents"><span>{p.farmer.code} {p.farmer.name}</span><span className="whitespace-nowrap">{p.areaHa ? t("ha", { n: num(p.areaHa, 2) }) : ""}</span></span>
                  </Link></li>
                ))}</ul>
              </div>
            )}
          </>
        );
      }}</Load>
      {open === "upload" && <UploadDialog onClose={close} />}
      {open === "map" && <MapDialog onClose={close} />}
    </>
  );
}

function UploadDialog({ onClose }: { onClose: () => void }) {
  const { t, error } = useT();
  const [file, setFile] = useState<File | null>(null), [consent, setConsent] = useState(false), [zone, setZone] = useState("37");
  const send = useAct((z: string | null) => api<ImportReport>("POST", "/plots/import", formData({ file, consent: String(consent), utmZone: z })));
  const needsZone = send.error instanceof ApiError && send.error.code === "utm_zone_required";
  const r = send.data;
  if (r) return (
    <Dialog title={t("import_result", { n: r.added + r.updated })} onClose={onClose}>
      <div className="space-y-5">
        {Object.keys(r.fixes).length > 0 && <section><h3 className="mb-1">{t("repaired")}</h3><ul className="space-y-1 text-soft">{Object.entries(r.fixes).map(([k, n]) => <li key={k}>{n} × {FIXES[k] ?? k.replace(/_/g, " ")}</li>)}</ul></section>}
        {Object.keys(r.issues).length > 0 && <section><h3 className="mb-1">{t("open_notes")}</h3><ul className="space-y-1 text-soft">{Object.entries(r.issues).map(([k, n]) => <li key={k}>{n} × {issueText(k)}</li>)}</ul></section>}
        {r.rejected.length > 0 && <section><h3 className="mb-1">{t("rejected")}</h3><ul className="max-h-52 space-y-1 overflow-y-auto text-soft">{r.rejected.map((x) => <li key={x.ref + x.label}><b className="font-medium text-ink">{x.label ?? x.ref}</b>: {x.issues.map(issueText).join(", ")}</li>)}</ul></section>}
        <Button onClick={onClose} className="w-full">{t("close")}</Button>
      </div>
    </Dialog>
  );
  return (
    <Dialog title={t("upload_list")} onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); send.mutate(needsZone ? zone : null); }}>
        <Field label={t("file")} hint={t("file_hint")}>{(p) => <input {...p} type="file" required accept=".csv,.tsv,.txt,.xlsx,.xlsm,.kml,.kmz,.json,.geojson" onChange={(e) => { setFile(e.target.files?.[0] ?? null); send.reset(); }} className="field file:mr-3 file:rounded file:border-0 file:bg-forest-light file:px-3 file:py-1.5 file:font-medium" />}</Field>
        <Check checked={consent} onChange={setConsent} hint={t("consent_list_hint")}>{t("consent_list")}</Check>
        {needsZone ? <Field label={t("utm_zone")} hint={t("utm_hint")}>{(p) => <select {...p} value={zone} onChange={(e) => setZone(e.target.value)} className="field">{["36", "37", "38"].map((z) => <option key={z}>{z}</option>)}</select>}</Field>
          : send.error && <p role="alert" className="rounded-md bg-b-wash px-3 py-2.5 text-b-deep">{error(send.error)}</p>}
        <Button type="submit" busy={send.isPending} disabled={!file} className="w-full">{t("upload_list")}</Button>
      </form>
    </Dialog>
  );
}

/** Also used to correct the location of a plot that is already listed. */
export function MapDialog({ onClose, fix }: { onClose: () => void; fix?: PlotView }) {
  const { t } = useT(), fail = useFail(), toast = useToast();
  const farmers = useGet<FarmerView[]>("/farmers", { enabled: !fix });
  const [farmer, setFarmer] = useState(fix ? String(fix.farmer.id) : ""), [label, setLabel] = useState(""), [area, setArea] = useState(fix?.areaHa && fix.areaSource !== "measured" ? String(fix.areaHa) : ""), [pins, setPins] = useState<[number, number][]>([]);
  const save = useAct((_: void) => api("POST", "/plots/map", { farmerId: Number(farmer), pins, label: fix?.label ?? label, ...(Number(area.replace(",", ".")) > 0 ? { areaHa: Number(area.replace(",", ".")) } : {}) }),
    { onError: fail, onSuccess: () => { toast(t("plot_mapped")); onClose(); } });
  return (
    <Dialog wide title={fix ? `${t("fix_location")}: ${fix.label}` : t("map_plot")} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {fix ? <p>{t("fix_location_help")}</p> : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("farmer")}>{(p) => <select {...p} required value={farmer} onChange={(e) => setFarmer(e.target.value)} className="field"><option value="" />{farmers.data?.map((f) => <option key={f.id} value={f.id}>{f.code} {f.name}</option>)}</select>}</Field>
            <Field label={t("plot_name")}>{(p) => <input {...p} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} className="field" />}</Field>
          </div>
        )}
        <p>{t("map_help")}</p>
        <PinMap pins={pins} onPin={(p) => setPins([...pins, p])} className="h-72 rounded-lg border border-line sm:h-80" />
        <div className="flex flex-wrap items-center gap-2">
          <Button kind="secondary" onClick={() => position().then((p) => setPins((x) => [...x, p]), () => toast(t("gps_failed"), true))}><LocateFixed className="h-5 w-5" />{t("use_gps")}</Button>
          <Button kind="quiet" disabled={!pins.length} onClick={() => setPins(pins.slice(0, -1))}>{t("undo")}</Button><span role="status" className="text-soft">{t("corners_n", { n: pins.length })}</span>
        </div>
        {pins.length < 3 && <Field label={t("plot_size")}>{(p) => <input {...p} inputMode="decimal" required value={area} onChange={(e) => setArea(e.target.value)} className="field sm:w-48" />}</Field>}
        <Button type="submit" busy={save.isPending} disabled={!farmer || !pins.length || pins.length === 2} className="w-full">{t("save")}</Button>
      </form>
    </Dialog>
  );
}
