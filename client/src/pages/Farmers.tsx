import { useState } from "react";
import { api, useAct, useGet, useMe, type FarmerView } from "../api";
import { useT } from "../lang";
import { Button, Check, Dialog, Empty, Field, Load, Title, useFail } from "../ui";

export function Farmers() {
  const { t } = useT(), me = useMe()!, fail = useFail();
  const q = useGet<FarmerView[]>("/farmers");
  const [add, setAdd] = useState(false), [find, setFind] = useState(""), [who, setWho] = useState<{ f: FarmerView; what: "consent" | "erase" } | null>(null);
  const act = useAct((w: NonNullable<typeof who>) => w.what === "consent" ? api("POST", "/farmers/consent", { ids: [w.f.id] }) : api("DELETE", `/farmers/${w.f.id}/personal-data`), { onError: fail, onSuccess: () => setWho(null) });
  return (
    <>
      <Title aside={<Button onClick={() => setAdd(true)}>{t("add_farmer")}</Button>}>{t("nav_farmers")}</Title>
      <Load q={q}>{(all) => {
        const s = find.trim().toLowerCase(), list = all.filter((f) => !s || f.code.toLowerCase().includes(s) || f.name?.toLowerCase().includes(s));
        return !all.length ? <Empty>{t("farmers_empty")}</Empty> : <>
          <Field label={t("search")} className="mb-4 w-full sm:w-64">{(p) => <input {...p} type="search" value={find} onChange={(e) => setFind(e.target.value)} className="field" />}</Field>
          <ul className="card divide-y divide-line">{list.slice(0, 300).map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
              <span className="tagno w-24">{f.code}</span><span className="min-w-[10rem] flex-1">{f.name ?? <span className="text-soft">–</span>}{f.phone && <span className="text-soft"> {f.phone}</span>}</span>
              <span className="w-24 text-soft">{t("plots_n", { n: f.plots })}</span>
              {f.consentAt ? <span className="text-a-deep">{t("consent")}: {t("consent_yes").toLowerCase()}</span> : <Button kind="secondary" onClick={() => setWho({ f, what: "consent" })}>{t("consent_record")}</Button>}
              {me.user!.role === "manager" && (f.name || f.consentAt) && <Button kind="quiet" onClick={() => setWho({ f, what: "erase" })}>Erase personal data</Button>}
            </li>
          ))}</ul></>;
      }}</Load>
      {add && <AddFarmer onClose={() => setAdd(false)} />}
      {who && <Dialog title={`${who.f.code} ${who.f.name ?? ""}`} onClose={() => setWho(null)}>
        <p>{who.what === "consent" ? t("consent_one") : "The name, phone number and consent are deleted. The code, plots and lot history stay, because EU buyers must be able to audit them for five years. Open lots with this farmer's cherry can't be sealed until consent is recorded again."}</p>
        <div className="mt-5 flex justify-end gap-2"><Button kind="quiet" onClick={() => setWho(null)}>{t("cancel")}</Button><Button kind={who.what === "erase" ? "danger" : "primary"} busy={act.isPending} onClick={() => act.mutate(who)}>{who.what === "consent" ? t("consent_record") : "Erase personal data"}</Button></div>
      </Dialog>}
    </>
  );
}

function AddFarmer({ onClose }: { onClose: () => void }) {
  const { t, error } = useT(), [consent, setConsent] = useState(false);
  const send = useAct((f: object) => api("POST", "/farmers", f), { onSuccess: onClose });
  return <Dialog title={t("add_farmer")} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate({ ...Object.fromEntries(new FormData(e.currentTarget)), consent }); }}>
    <Check checked={consent} onChange={setConsent}>{t("consent_one")}</Check>
    {consent && <><Field label={t("name")}>{(p) => <input {...p} name="name" maxLength={120} className="field" />}</Field><Field label={t("phone")}>{(p) => <input {...p} name="phone" type="tel" maxLength={30} className="field" />}</Field></>}
    <Field label={t("code")} hint={t("code_hint")} error={send.error && error(send.error)}>{(p) => <input {...p} name="code" maxLength={40} className="field" />}</Field>
    <Button type="submit" busy={send.isPending} className="w-full">{t("add_farmer")}</Button></form></Dialog>;
}
