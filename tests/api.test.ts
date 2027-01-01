import fs from "node:fs";
import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as h from "./helpers";

let server: Server, client: () => h.Client;
beforeAll(async () => { await h.openDb({ memory: true }); ({ server, client } = await h.startApi()); });
afterAll(async () => { server.close(); await h.closeAll(); });

const signup = async (username: string) => {
  const c = client();
  expect((await c.call("POST", "/auth/signup", { station: "Laga Buna", region: "Guji", name: "Boss", username, password: "long enough", lang: "en" })).status).toBe(200);
  const { body } = await c.call("GET", "/me");
  return { c, actor: (await h.auth.loadActor(body.user.id))! };
};
const join = async (manager: h.Client, username: string) => {
  const { body } = await manager.call("POST", "/team", { name: "Scout", role: "clerk", lang: "am" });
  const c = client();
  expect((await c.call("POST", "/auth/join", { code: body.inviteCode, username, password: "long enough" })).status).toBe(200);
  return { c, code: body.inviteCode };
};
const upload = (fields: Record<string, string | Buffer>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, typeof v === "string" ? v : new Blob([new Uint8Array(v)]), ...(typeof v === "string" ? [] : ["ፋይል.pdf"]) as []);
  return f;
};

describe("accounts", () => {
  it("signs in, refuses wrong passwords, and uses an invite once", async () => {
    const { c } = await signup("boss1");
    expect((await client().call("POST", "/auth/login", { username: "boss1", password: "wrong" })).status).toBe(401);
    expect((await client().call("POST", "/auth/login", { username: " BOSS1", password: "long enough" })).status).toBe(200);
    const { c: clerk, code } = await join(c, "scout1");
    expect((await client().call("POST", "/auth/join", { code, username: "thief", password: "long enough" })).status).toBe(404);
    expect((await clerk.call("PATCH", "/station", { name: "Mine" })).status).toBe(403);
    expect((await clerk.call("GET", "/team")).body.every((u: any) => u.inviteCode === null)).toBe(true);
  });
  it("signs old devices out after a password reset or removal", async () => {
    const { c } = await signup("boss2");
    const { c: clerk } = await join(c, "scout2");
    const id = (await clerk.call("GET", "/me")).body.user.id;
    const { body } = await c.call("POST", `/team/${id}/code`);
    const phone = client();
    await phone.call("POST", "/auth/join", { code: body.inviteCode, username: "scout2b", password: "another long one" });
    expect((await clerk.call("GET", "/me")).body.user).toBeNull();
    expect((await phone.call("GET", "/me")).body.user.id).toBe(id);
    await c.call("POST", `/team/${id}/deactivate`);
    expect((await phone.call("GET", "/plots")).status).toBe(401);
  });
  it("rejects a forged cookie", async () => {
    const { actor } = await signup("boss3");
    const c = client();
    c.cookie = `merkatonet=${actor.user.id}.9999999999.AAAA`;
    expect((await c.call("GET", "/plots")).status).toBe(401);
  });
});

describe("one station can't see another", () => {
  it("answers 404 for every kind of record", async () => {
    const one = await signup("iso1"), two = await signup("iso2");
    const [p] = await h.addPlots(one.actor, [{ farmer: "F-1", risk: "more_info_needed" }]);
    const row = await h.giveEvidence(one.actor, p.reg.id);
    await h.ledger.recordDelivery(one.actor, { farmerId: p.farmer.id, kg: 10 });
    const [q] = await h.addPlots(one.actor, [{ farmer: "F-2" }]);
    const d = await h.ledger.recordDelivery(one.actor, { farmerId: q.farmer.id, kg: 10 });
    for (const url of [`/plots/${p.reg.id}`, `/plots/${p.reg.id}/imagery`, `/media/${row.evidence!.photoId}`, `/lots/${d.lot!.id}/pack`]) {
      expect((await two.c.call("GET", url)).status, url).toBe(404);
    }
    expect((await two.c.call("POST", `/deliveries/${d.delivery.id}/move`, { to: "B" })).status).toBe(404);
    expect((await two.c.call("POST", `/plots/${p.reg.id}/quarantine`, { on: true, note: "because I can" })).status).toBe(404);
    expect((await two.c.call("GET", "/plots")).body).toEqual([]);
    expect((await one.c.raw("GET", `/media/${row.evidence!.photoId}?light=1`)).headers.get("content-type")).toBe("image/jpeg");
  });
});

describe("from sealed lot to buyer", () => {
  it("builds a pack, lists it, and opens it only to the accepted buyer", async () => {
    const { c, actor } = await signup("seller");
    const { c: clerk } = await join(c, "sellerclerk");
    const clerkActor = (await h.auth.loadActor((await clerk.call("GET", "/me")).body.user.id))!;
    expect((await c.call("POST", "/documents", upload({ file: h.PDF, category: "land_use" }))).status).toBe(200);
    expect((await c.call("POST", "/documents", upload({ file: Buffer.from("MZ virus"), category: "land_use" }))).status).toBe(400);

    const [low, asked] = await h.addPlots(clerkActor, [{ farmer: "F-1", label: "=HYPERLINK(1)" }, { farmer: "F-2", risk: "more_info_needed" }]);
    await h.giveEvidence(clerkActor, asked.reg.id);
    await c.call("POST", `/plots/${asked.reg.id}/review`, { decision: "approve", note: "Old shade coffee on site." });
    await clerk.call("POST", "/deliveries", { farmerId: low.farmer.id, kg: 300 });
    await clerk.call("POST", "/deliveries", { farmerId: asked.farmer.id, kg: 100 });
    const [lot] = (await c.call("GET", "/lots")).body;
    expect(lot.check.blockers).toEqual([]);
    expect((await clerk.call("POST", `/lots/${lot.id}/seal`)).status).toBe(403);
    const sealed = (await c.call("POST", `/lots/${lot.id}/seal`)).body;
    expect(sealed.status).toBe("sealed");
    expect(new Date(sealed.retainUntil).getUTCFullYear() - new Date(sealed.sealedAt).getUTCFullYear()).toBe(5);

    const zip = unzipSync(new Uint8Array(await (await c.raw("GET", `/lots/${lot.id}/pack`)).arrayBuffer()));
    const names = Object.keys(zip);
    for (const want of ["lot.geojson", "plots.csv", "deliveries.csv", "screening.json", "statements.json", "audit-log.json", "report.html", "manifest.json"]) expect(names).toContain(want);
    expect(names.filter((n) => /^(evidence|imagery|documents)\//.test(n))).toHaveLength(5);
    const geojson = strFromU8(zip["lot.geojson"]);
    expect(geojson).toMatch(/\[38\.\d{6},5\.900000\]/);
    expect(JSON.parse(geojson).features[0].properties.ProducerCountry).toBe("ET");
    expect(strFromU8(zip["plots.csv"])).toContain("'=HYPERLINK");
    const text = names.filter((n) => /\.(json|csv|html|geojson)$/.test(n)).map((n) => strFromU8(zip[n])).join("\n");
    for (const secret of ["Secret Name", "Boss", "Scout"]) expect(text, secret).not.toContain(secret);
    expect(text).toContain("Pre-Screened — Ready for Operator Review");
    expect(text).not.toMatch(/EUDR[- ]certified/i);

    expect((await c.call("PUT", `/lots/${lot.id}/listing`, { process: "washed", greenKg: 200, askUsdPerKg: 9 })).body.code).toBe("too_much_green");
    const listing = (await c.call("PUT", `/lots/${lot.id}/listing`, { process: "washed", greenKg: 70, askUsdPerKg: 9 })).body;
    const buyer = client();
    const shown = JSON.stringify((await buyer.call("GET", "/public/listings")).body);
    expect(shown).toContain(lot.code);
    for (const secret of ["Secret", '"F-1', "coordinates"]) expect(shown).not.toContain(secret);
    expect(shown.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "")).not.toMatch(/38\.\d/); // farm longitudes; times can end in 38.675
    const bid = (usdPerKg: number, kg = 70) => buyer.call("POST", `/public/listings/${listing.id}/offers`, { buyerName: "B", buyerEmail: "b@example.com", company: "Roaster", country: "DE", operatorSize: "small", kg, usdPerKg });
    expect((await bid(9, 9999)).status).toBe(400);
    const low1 = (await bid(8)).body.token, win = (await bid(9)).body.token;
    expect((await buyer.call("GET", `/public/offers/${win}/pack`)).status).toBe(403);
    const offers = (await c.call("GET", "/offers")).body;
    expect((await c.call("POST", `/offers/${offers[0].offer.id}/respond`, { accept: true })).status).toBe(200);
    expect((await buyer.raw("GET", `/public/offers/${win}/pack`)).status).toBe(200);
    expect((await buyer.call("GET", `/public/offers/${low1}/pack`)).status).toBe(403);
    expect((await buyer.call("GET", `/public/offers/${low1}`)).body.offer.status).toBe("declined");
    expect((await bid(20)).status).toBe(409);
    expect((await buyer.call("GET", "/public/listings")).body.prices[0]).toMatchObject({ region: "Guji", deals: 1, mid: 9 });
    expect((await h.auditCore.verifyChain(actor.station.id)).ok).toBe(true);
  });

  it("keeps a heavy pack under 25 MB and lists what was left out", async () => {
    const { actor } = await signup("heavy");
    const [p] = await h.addPlots(actor, [{ farmer: "F-1" }]);
    const { lot } = await h.ledger.recordDelivery(actor, { farmerId: p.farmer.id, kg: 10 });
    for (let i = 0; i < 4; i++) await h.files.saveMedia(actor.station.id, "document", `d${i}.pdf`, Buffer.concat([h.PDF, Buffer.alloc(8e6, i + 1)]), { category: "other" });
    await h.ledger.sealLot(actor, lot!.id);
    const built = await h.packCore.buildPack(lot!.id);
    expect(built.packSize!).toBeLessThan(25e6);
    const manifest = JSON.parse(strFromU8(unzipSync(new Uint8Array(fs.readFileSync(h.packCore.packPath(built.packFile!))))["manifest.json"]));
    expect(manifest.omitted).toHaveLength(2);
  });

  it("shows a QR receipt without naming the farmer", async () => {
    const { actor } = await signup("slips");
    const [p] = await h.addPlots(actor, [{ farmer: "F-1" }]);
    const d = await h.ledger.recordDelivery(actor, { farmerId: p.farmer.id, kg: 42 });
    const r = (await client().call("GET", `/public/receipts/${d.delivery.token}`)).body;
    expect(r).toMatchObject({ kind: "delivery", kg: 42, lane: "A", farmerCode: "F-1" });
    expect(JSON.stringify(r)).not.toContain("Secret");
    expect((await client().raw("GET", `/public/receipts/${d.delivery.token}/qr`)).headers.get("content-type")).toBe("image/png");
  });
});

describe("text message alerts", () => {
  it("queues one in the station's language when a plot is flagged", async () => {
    const { c, actor } = await signup("sms");
    expect((await c.call("PATCH", "/station", { alertPhone: "0911" })).status).toBe(400);
    expect((await c.call("PATCH", "/station", { alertPhone: "+251911000000", defaultLang: "am" })).status).toBe(200);
    await h.addPlots(actor, [{ farmer: "F-1", risk: "high", label: "Upper plot" }, { farmer: "F-2" }]);
    const list = await h.db().select().from(h.schema.notifications).where(eq(h.schema.notifications.stationId, actor.station.id));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: "not_configured", recipient: "+251911000000" });
    expect(list[0].body).toContain("Upper plot");
    expect(list[0].body).toMatch(/[\u1200-\u137f]/);
  });
});
