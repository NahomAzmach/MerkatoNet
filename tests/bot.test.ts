import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Lang } from "../shared/domain";
import { MESSAGES, smsText } from "../shared/messages";
import { applyLexicon } from "../server/core/lexicon";
import * as h from "./helpers";

beforeAll(async () => { await h.openDb({ memory: true }); });
afterAll(async () => { h.engine.setPush(null); await h.closeAll(); });

type Actor = Awaited<ReturnType<typeof h.station>>["manager"];
const talk = (a: Actor | null, id = `web:${a?.user.id}`) => async (input: Parameters<typeof h.engine.handle>[2] | string) => {
  const out = await h.engine.handle(id, a, typeof input === "string" ? { text: input } : input);
  return { out, text: out.map((o) => o.text).join("\n"), buttons: out.flatMap((o) => o.buttons ?? []).flat() };
};
const tap = (data: string) => ({ data });

describe("messages", () => {
  it("exist in all three languages with the same blanks", () => {
    for (const [key, m] of Object.entries(MESSAGES)) {
      const blanks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
      for (const l of ["am", "om"] as Lang[]) expect(blanks(m[l]), `${key}.${l}`).toEqual(blanks(m.en));
      if (key !== "btn_cancel") expect(m.am, key).toMatch(/[\u1200-\u137f]|^\W*\{/);
    }
  });
  it("fit in three text message parts", () => {
    for (const l of ["en", "am", "om"] as Lang[]) expect(smsText(l, Array.from({ length: 40 }, (_, i) => `Very long plot name number ${i}`)).length).toBeLessThanOrEqual(l === "am" ? 3 * 67 : 3 * 153);
  });
});

describe("conversation", () => {
  it.each(["en", "am", "om"] as Lang[])("records a delivery in %s", async (lang) => {
    const { clerk } = await h.station();
    await h.addPlots(clerk, [{ farmer: "F-0012" }]);
    const say = talk(clerk);
    await say(tap(`lang:${lang}`));
    await say(tap("deliver"));
    await say("12"); // short for F-0012
    const ask = await say("120,5 kg");
    expect(ask.buttons.map((b) => b.data)).toEqual(["save", "menu"]);
    const done = await say(tap("save"));
    expect(done.text).toContain("120.5");
    expect(done.text).toContain("http://station.test/r/");
    expect(done.out[0].image!.length).toBeGreaterThan(100);
    if (lang === "am") expect(done.text).toMatch(/[\u1200-\u137f]/);
    // Tapping the old button again must not save a second delivery.
    await say(tap("save"));
    expect(await h.db().select().from(h.schema.deliveries).where(eq(h.schema.deliveries.stationId, clerk.station.id))).toHaveLength(1);
  });

  it("maps a new farmer's plot by pin, and asks for the boundary above 4 ha", async () => {
    const { clerk } = await h.station();
    const say = talk(clerk);
    await say(tap("lang:en"));
    await say(tap("map"));
    await say(tap("newfarmer"));
    await say(tap("consent:yes"));
    expect((await say("Abebe")).text).toContain("F-0001");
    expect((await say("hello")).out[0].askLocation).toBe(true);
    await say({ location: [38.951234, 5.871234] });
    expect((await say("2.5")).text).toContain("F-0001/1");

    await say(tap("map"));
    await say("1");
    await say({ location: [38.96, 5.87] });
    await say("6");
    for (const p of [[38.96, 5.87], [38.962, 5.87]] as [number, number][]) expect((await say({ location: p })).buttons.some((b) => b.data === "done")).toBe(false);
    expect((await say({ location: [38.962, 5.873] })).buttons.some((b) => b.data === "done")).toBe(true);
    await say(tap("done"));
    const rows = await h.rosterCore.farmerRegistrations(h.db(), clerk, (await h.rosterCore.findFarmer(clerk, "F-0001"))!.id);
    expect(rows.map((r) => r.plot.kind)).toEqual(["point", "polygon"]);
  });

  it("takes photo, voice and answers, then a manager decides and the clerk hears back", async () => {
    const { manager, clerk } = await h.station();
    await h.db().update(h.schema.users).set({ telegramId: "77" }).where(eq(h.schema.users.id, clerk.user.id));
    const pushed: string[] = [];
    h.engine.setPush(async (to, m) => { pushed.push(`${to}: ${m.map((x) => x.text).join(" ")}`); });
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", risk: "more_info_needed" }]);
    const d = await h.ledger.recordDelivery(clerk, { farmerId: p.farmer.id, kg: 30 });

    const say = talk(clerk);
    await say(tap("lang:om"));
    expect((await say(tap("evidence"))).buttons.map((b) => b.data)).toContain(`ev:${p.reg.id}`);
    const photo = await say(tap(`ev:${p.reg.id}`));
    expect(photo.out[0].audio).toBeTruthy();
    await say({ file: { name: "IMG.jpg", data: h.JPEG } }); // a photo sent as a file
    await say({ voice: { name: "v.ogg", data: h.OGG } });
    await say(tap("q:q1:yes"));
    await say(tap("q:q1:no")); // a second tap on the first question changes nothing
    await say(tap("q:q2:no"));
    await say(tap("q:q3:yes"));
    const row = await h.rosterCore.rosterRow(clerk, p.reg.id);
    expect(row.evidence).toMatchObject({ status: "submitted", lang: "om", answers: h.GOOD });
    expect((await say(tap("review"))).text).not.toContain("F-1 plot"); // clerks don't review

    const boss = talk(manager);
    const shown = await boss(tap("review"));
    expect(shown.out.some((o) => o.image) && shown.out.some((o) => o.audio)).toBe(true);
    await boss(tap(`decide:approve:${p.reg.id}`));
    await boss("Old shade coffee, seen it myself");
    expect((await h.rosterCore.rosterRow(clerk, p.reg.id)).state).toBe("cleared_by_review");
    expect(pushed.at(-1)).toMatch(/^77: .*F-1 plot/);

    expect((await say(tap("hold"))).buttons[0].data).toBe(`move:${d.delivery.id}:A`);
    await say(tap(`move:${d.delivery.id}:A`));
    expect((await h.db().select().from(h.schema.deliveries).where(eq(h.schema.deliveries.id, d.delivery.id)))[0].lane).toBe("A");
  });

  it("imports a list after asking about consent", async () => {
    const { clerk } = await h.station();
    const say = talk(clerk);
    await say(tap("lang:en"));
    const fc = { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [38.777777, 5.5] }, properties: { farmer_code: "F-5", farmer_name: "Kept" } }] };
    await say({ file: { name: "list.geojson", data: Buffer.from(JSON.stringify(fc)) } });
    expect((await say(tap("listconsent:yes"))).text).toMatch(/1/);
    expect((await h.rosterCore.findFarmer(clerk, "F-5"))!.name).toBe("Kept");
  });

  it("links a phone with an invite code, and tells strangers nothing", async () => {
    const { manager } = await h.station("Link station");
    const u = await h.auth.invite(manager, { name: "New", role: "clerk", lang: "am" });
    const stranger = talk(null, "tg:900");
    expect((await stranger("/start")).buttons.map((b) => b.data)).toEqual(["lang:om", "lang:am", "lang:en"]);
    expect((await stranger("WRONG")).text).not.toContain("Link station");
    expect((await stranger(`/start ${u.inviteCode}`)).text).toContain("Link station");
    expect((await h.auth.loadActor(u.id))!.user.telegramId).toBe("900");
  });
});

describe("coffee glossary", () => {
  it("finds the topics a reviewer needs", () => {
    expect(applyLexicon("Mukni gaaddisaa hin murame, abbaa kootu dhaabe", "om").terms).toEqual(expect.arrayContaining(["shade", "inherited / parents"]));
    expect(applyLexicon("ቡና በጥላ ስር ነው", "am").terms).toEqual(expect.arrayContaining(["coffee", "shade"]));
  });
});
