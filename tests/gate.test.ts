import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { laneFor, plotState } from "../shared/domain";
import * as h from "./helpers";

beforeAll(async () => { await h.openDb({ memory: true }); });
afterAll(h.closeAll);

describe("plot state and lanes", () => {
  const reg = { blocking: [] as string[], override: null as string | null, overrideRisk: null as any, appealStatus: null as string | null };
  const plot = (risk: any) => ({ status: "done", risk });
  it("sends only cleared plots to Lot A", () => {
    expect(plotState(reg, plot("low"))).toBe("cleared");
    expect(plotState(reg, plot("more_info_needed"))).toBe("needs_evidence");
    expect(plotState(reg, plot("high"))).toBe("flagged");
    expect(plotState(reg, { status: "pending", risk: null })).toBe("checking");
    expect(plotState(reg, { status: "error", risk: null })).toBe("check_failed");
  });
  it("lets no review replace missing geolocation", () => {
    expect(plotState({ ...reg, blocking: ["polygon_required"], override: "cleared", overrideRisk: "high" }, plot("low"))).toBe("fix_geometry");
  });
  it("drops an old approval when forest loss shows up later", () => {
    const approved = { ...reg, override: "cleared", overrideRisk: "more_info_needed" as const };
    expect(plotState(approved, plot("more_info_needed"))).toBe("cleared_by_review");
    expect(plotState(approved, plot("high"))).toBe("flagged");
  });
  it("holds appealed cherry", () => {
    expect(plotState({ ...reg, appealStatus: "open" }, plot("high"))).toBe("under_appeal");
  });
  it("judges a delivery by its worst plot", () => {
    expect(laneFor(["cleared", "cleared_by_review"]).lane).toBe("A");
    expect(laneFor(["cleared", "needs_evidence"]).lane).toBe("HOLD");
    expect(laneFor(["needs_evidence", "flagged", "cleared"])).toEqual({ lane: "B", reasons: ["flagged"] });
    expect(laneFor([])).toEqual({ lane: "HOLD", reasons: ["unmapped"] });
  });
});

describe("deliveries and lots", () => {
  it("splits cherry into Lot A, hold and Lot B", async () => {
    const { manager, clerk } = await h.station();
    const [clean, unsure, bad] = await h.addPlots(clerk, [{ farmer: "F-1" }, { farmer: "F-2", risk: "more_info_needed" }, { farmer: "F-3", risk: "high" }]);
    const give = (r: typeof clean, kg: number) => h.ledger.recordDelivery(clerk, { farmerId: r.farmer.id, kg });
    const [a, hold, b] = [await give(clean, 100), await give(unsure, 50), await give(bad, 70)];
    expect([a.delivery.lane, hold.delivery.lane, b.delivery.lane]).toEqual(["A", "HOLD", "B"]);
    expect(hold.lot).toBeNull();
    expect(a.lot!.id).not.toBe(b.lot!.id);

    // The gate stays shut until a person has looked.
    expect(await h.code(h.ledger.moveDelivery(clerk, hold.delivery.id, "A"))).toBe("gate_closed");
    await h.giveEvidence(clerk, unsure.reg.id);
    expect(await h.code(h.ledger.moveDelivery(clerk, hold.delivery.id, "A"))).toBe("gate_closed");
    await h.evidenceCore.reviewEvidence(manager, unsure.reg.id, "approve", "");
    const moved = await h.ledger.moveDelivery(clerk, hold.delivery.id, "A");
    expect(moved.lot!.id).toBe(a.lot!.id);
    expect(await h.code(h.ledger.moveDelivery(clerk, b.delivery.id, "A"))).toBe("already_pooled");
    expect((await h.ledger.lotContents(h.db(), a.lot!)).kg).toBe(150);
  });

  it("won't seal a lot once a plot in it goes bad, and lets the manager downgrade it", async () => {
    const { manager, clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1" }]);
    const { lot } = await h.ledger.recordDelivery(clerk, { farmerId: p.farmer.id, kg: 80 });
    h.risks.set(p.plot.hash, "high");
    await h.jobs.rescreen([p.plot.hash]);
    await h.settle();
    const e = await h.ledger.sealLot(manager, lot!.id).catch((x) => x);
    expect(e.code).toBe("seal_blocked");
    expect(e.details.blockers).toEqual([{ code: "plots_not_cleared", count: 1, items: ["F-1 plot"] }]);
    expect(await h.code(h.ledger.downgradeLot(clerk, lot!.id, "loss found"))).toBe("manager_only");
    expect((await h.ledger.downgradeLot(manager, lot!.id, "loss found after pooling")).lane).toBe("B");
    await h.ledger.sealLot(manager, lot!.id);
    // The next clean delivery starts a new lot with a new number.
    const [q] = await h.addPlots(clerk, [{ farmer: "F-2" }]);
    const next = await h.ledger.recordDelivery(clerk, { farmerId: q.farmer.id, kg: 10 });
    expect(next.lot!.code).toMatch(/-A2$/);
  });

  it("needs consent from every farmer before sealing, and keeps no name without it", async () => {
    const { manager, clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", consent: false }]);
    expect(p.farmer.name).toBeNull();
    const d = await h.ledger.recordDelivery(clerk, { farmerId: p.farmer.id, kg: 80 });
    expect(d.delivery.warnings).toContain("consent_missing");
    expect(await h.code(h.ledger.sealLot(manager, d.lot!.id))).toBe("seal_blocked");
    await h.rosterCore.recordConsent(clerk, [p.farmer.id]);
    expect((await h.ledger.sealLot(manager, d.lot!.id)).status).toBe("sealed");
  });

  it("warns when a farmer brings more cherry than the land can grow", async () => {
    const { clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", area: 0.1 }]);
    const give = () => h.ledger.recordDelivery(clerk, { farmerId: p.farmer.id, kg: 700 });
    expect((await give()).delivery.warnings).toEqual([]);
    expect((await give()).delivery.warnings).toEqual(["yield_implausible"]);
  });

  it("refuses impossible weights and another station's farmers", async () => {
    const one = await h.station(), two = await h.station();
    const [p] = await h.addPlots(one.clerk, [{ farmer: "F-1" }]);
    expect(await h.code(h.ledger.recordDelivery(one.clerk, { farmerId: p.farmer.id, kg: NaN }))).toBe("bad_weight");
    expect(await h.code(h.ledger.recordDelivery(two.clerk, { farmerId: p.farmer.id, kg: 5 }))).toBe("not_found");
  });

  it("puts simultaneous deliveries into one lot", async () => {
    const { clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1" }]);
    const all = await Promise.all(Array.from({ length: 6 }, () => h.ledger.recordDelivery(clerk, { farmerId: p.farmer.id, kg: 10 })));
    expect(new Set(all.map((d) => d.lot!.id)).size).toBe(1);
  });
});

describe("evidence", () => {
  it("asks for a reason when answers, maps or the reviewer call for one", async () => {
    const { manager, clerk } = await h.station();
    const [a, b] = await h.addPlots(clerk, [{ farmer: "F-1", risk: "more_info_needed" }, { farmer: "F-2", risk: "more_info_needed" }]);
    expect(a.evidence?.status).toBe("requested");
    await h.giveEvidence(clerk, a.reg.id, { ...h.GOOD, treesCut: "unsure" });
    expect(await h.code(h.evidenceCore.reviewEvidence(manager, a.reg.id, "approve", ""))).toBe("note_required");
    expect(await h.code(h.evidenceCore.reviewEvidence(clerk, a.reg.id, "approve", "a long enough note"))).toBe("manager_only");
    const asked = await h.evidenceCore.reviewEvidence(manager, a.reg.id, "ask_again", "Photo shows no coffee.");
    expect([asked.state, asked.evidence!.status]).toEqual(["needs_evidence", "requested"]);
    await h.giveEvidence(manager, b.reg.id); // collected and reviewed by the same person
    expect(await h.code(h.evidenceCore.reviewEvidence(manager, b.reg.id, "approve", "ok"))).toBe("note_required");
  });

  it("holds a flagged plot during an appeal and lets a person overturn the maps", async () => {
    const { manager, clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", risk: "high" }]);
    expect((await h.evidenceCore.appeal(clerk, p.reg.id, "Storm damage")).state).toBe("under_appeal");
    expect((await h.ledger.recordDelivery(clerk, { farmerId: p.farmer.id, kg: 10 })).delivery.lane).toBe("HOLD");
    await h.giveEvidence(clerk, p.reg.id);
    const after = await h.evidenceCore.reviewEvidence(manager, p.reg.id, "approve", "Shade trees stand; visited on Monday.");
    expect([after.state, after.reg.appealStatus]).toEqual(["cleared_by_review", "upheld"]);
  });

  it("measures how far the photo was taken from the plot", async () => {
    const { clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", risk: "more_info_needed", geometry: { type: "Polygon", coordinates: [[[38.95, 5.9], [38.951, 5.9], [38.951, 5.901], [38.95, 5.901], [38.95, 5.9]]] } }]);
    Object.assign(h.photoPlace, { lon: 38.9505, lat: 5.9005 });
    await h.giveEvidence(clerk, p.reg.id);
    const meta = async () => (await h.files.getMedia((await h.rosterCore.rosterRow(clerk, p.reg.id)).evidence!.photoId!)).meta!;
    expect((await meta()).distanceM).toBe(0);
    Object.assign(h.photoPlace, { lon: 38.96, lat: 5.9005 });
    await h.giveEvidence(clerk, p.reg.id);
    expect((await meta()).distanceM).toBeGreaterThan(900);
  });

  it("retries failed checks later, then says so", async () => {
    const { clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", risk: "error" }]);
    expect(p.state).toBe("checking");
    for (let i = 0; i < 4; i++) {
      await h.db().update(h.schema.plots).set({ nextAttemptAt: new Date(0) }).where(eq(h.schema.plots.hash, p.plot.hash));
      await h.settle();
    }
    expect((await h.rosterCore.rosterRow(clerk, p.reg.id)).state).toBe("check_failed");
  });
});

describe("roster", () => {
  it("is keyed on plot, season and station", async () => {
    const one = await h.station(), two = await h.station();
    const geometry = { type: "Point" as const, coordinates: [38.123456, 5.5] as [number, number] };
    const [a] = await h.addPlots(one.clerk, [{ farmer: "F-1", geometry }]);
    const [again] = await h.addPlots(one.clerk, [{ farmer: "F-1", geometry }]);
    expect(again.reg.id).toBe(a.reg.id);
    const [other] = await h.addPlots(two.clerk, [{ farmer: "F-9", geometry }]);
    expect(other.reg.id).not.toBe(a.reg.id);
    expect(other.reg.issues).toContain("also_at_another_station");
    const claimed = await h.rosterCore.importFile(one.clerk, Buffer.from(JSON.stringify({ features: [{ type: "Feature", geometry, properties: { farmer_code: "F-2" } }] })), "x.geojson");
    expect(claimed.rejected[0].issues).toEqual(["claimed_by_other_farmer"]);
  });

  it("replaces a bad location in place, so held cherry is freed", async () => {
    const { manager, clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", label: "Hill", blocking: ["polygon_required"] }]);
    const d = await h.ledger.recordDelivery(clerk, { farmerId: p.farmer.id, kg: 20 });
    expect([p.state, d.delivery.lane]).toEqual(["fix_geometry", "HOLD"]);
    const [fixed] = await h.addPlots(clerk, [{ farmer: "F-1", label: "Hill" }]);
    expect([fixed.reg.id, fixed.state]).toEqual([p.reg.id, "cleared"]);
    const { lot } = await h.ledger.moveDelivery(clerk, d.delivery.id, "A");
    await h.ledger.sealLot(manager, lot!.id);
    const late = await h.rosterCore.importFile(clerk, Buffer.from(JSON.stringify({ features: [{ type: "Feature", geometry: { type: "Point", coordinates: [38.5, 5.51] }, properties: { farmer_code: "F-1", plot_label: "Hill" } }] })), "x.geojson");
    expect(late.rejected[0].issues).toEqual(["in_sealed_lot"]);
    expect(await h.code(h.rosterCore.removePlot(clerk, p.reg.id))).toBe("in_use");
  });

  it("drops decisions made about the old location, and asks again", async () => {
    const { manager, clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", label: "Hill", risk: "more_info_needed" }]);
    await h.giveEvidence(clerk, p.reg.id);
    await h.evidenceCore.reviewEvidence(manager, p.reg.id, "approve", "");
    const [moved] = await h.addPlots(clerk, [{ farmer: "F-1", label: "Hill", risk: "more_info_needed" }]);
    expect([moved.reg.id, moved.state]).toEqual([p.reg.id, "needs_evidence"]);
    expect((await h.giveEvidence(clerk, p.reg.id)).state).toBe("evidence_submitted");
  });

  it("removes a plot entered by mistake", async () => {
    const { clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", risk: "more_info_needed" }]);
    await h.rosterCore.removePlot(clerk, p.reg.id);
    expect(await h.code(h.rosterCore.rosterRow(clerk, p.reg.id))).toBe("not_found");
  });

  it("starts each season clean: plots carry over, decisions don't", async () => {
    let { manager, clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1", risk: "more_info_needed" }]);
    await h.giveEvidence(clerk, p.reg.id);
    await h.evidenceCore.reviewEvidence(manager, p.reg.id, "approve", "");
    const from = manager.station.season;
    manager = await h.setStation(manager, { season: "2030/31" });
    expect(await h.rosterCore.roster(h.db(), h.rosterCore.stationSeason(manager))).toHaveLength(0);
    expect(await h.rosterCore.carryForward(manager, from)).toBe(1);
    await h.settle();
    const [row] = await h.rosterCore.roster(h.db(), h.rosterCore.stationSeason(manager));
    expect(row.state).toBe("needs_evidence");
  });

  it("erases a person but keeps the code and history", async () => {
    const { clerk } = await h.station();
    const [p] = await h.addPlots(clerk, [{ farmer: "F-1" }]);
    expect(p.farmer.name).toBe("Secret Name F-1");
    await h.rosterCore.erasePersonalData(clerk, p.farmer.id);
    const f = (await h.rosterCore.findFarmer(clerk, "f-1"))!;
    expect([f.name, f.consentAt, f.code]).toEqual([null, null, "F-1"]);
  });
});

describe("log", () => {
  it("notices an edited and a deleted entry", async () => {
    const { manager } = await h.station();
    await h.addPlots(manager, [{ farmer: "F-1" }, { farmer: "F-2" }]);
    expect((await h.auditCore.verifyChain(manager.station.id)).ok).toBe(true);
    const mine = eq(h.schema.audit.stationId, manager.station.id);
    const [target] = await h.db().select().from(h.schema.audit).where(and(mine, eq(h.schema.audit.action, "plots.imported")));
    await h.db().update(h.schema.audit).set({ data: { ...target.data, added: 99 } }).where(eq(h.schema.audit.id, target.id));
    expect(await h.auditCore.verifyChain(manager.station.id)).toMatchObject({ ok: false, brokenAt: target.id });
    await h.db().delete(h.schema.audit).where(eq(h.schema.audit.id, target.id));
    expect((await h.auditCore.verifyChain(manager.station.id)).ok).toBe(false);
  });
});
