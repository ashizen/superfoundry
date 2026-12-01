import { describe, expect, it } from "vitest";
import { createGateway } from "../src/gateway.js";

const NOW = new Date("2026-06-01T12:00:00Z"); // a Monday, far from Lunar New Year
const { service } = createGateway({ now: () => NOW });

/** The worked example from SCOPE.md: a talking desk companion. */
const companion = {
  mode: "prototype",
  description: "talking desk companion",
  parts: [{ id: "espressif/esp32-s3-wroom-1" }, { id: "tdk/ics-43434" }, { id: "analog/max98357a" }],
  extras: [
    { name: "40 mm 4 ohm speaker", kind: "speaker" },
    { name: "USB-C cable", kind: "cable" },
  ],
  units: 1,
  power: "usb",
  shipTo: "US",
};

describe("check_compliance", () => {
  it("puts a self-built prototype with a certified module on the home-built path", async () => {
    const r = await service.checkCompliance(companion);
    expect(r.path).toBe("home_built");
    expect(r.assembledBy).toBe("self");
    expect(r.hasRadio).toBe(true);
    expect(r.blockers).toHaveLength(0);
    expect(r.labels).toContain("Contains FCC ID: 2AC7Z-ESPS3WROOM1");
    expect(r.requirements.map((x) => x.code)).toContain("buy_parts_yourself");
    // fixture certs are vendor-claimed, so the person must be told
    expect(r.warnings.map((x) => x.code)).toContain("cert_unverified");
  });

  it("blocks a prototype that a partner assembles, or that has more than 5 units, or mains power", async () => {
    const partner = await service.checkCompliance({ ...companion, assembledBy: "partner" });
    expect(partner.path).toBe("blocked");
    expect(partner.blockers.map((b) => b.code)).toContain("partner_assembled_prototype");

    const many = await service.checkCompliance({ ...companion, units: 6 });
    expect(many.blockers.map((b) => b.code)).toContain("too_many_for_home_built");

    const mains = await service.checkCompliance({ ...companion, power: "mains" });
    expect(mains.blockers.map((b) => b.code)).toContain("mains_in_prototype");
  });

  it("treats commercial mode as marketing that needs authorization first, even for one unit", async () => {
    const r = await service.checkCompliance({ ...companion, mode: "commercial" });
    expect(r.path).toBe("marketed_product");
    const codes = r.requirements.map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["authorize_before_marketing", "unintentional_emitter", "module_integration", "verify_grants"]));
  });

  it("flags Canada's home-built rule as unconfirmed", async () => {
    const r = await service.checkCompliance({ ...companion, shipTo: "CA" });
    expect(r.warnings.map((x) => x.code)).toContain("canada_unconfirmed");
  });

  it("rejects unknown part ids with a pointer to search", async () => {
    await expect(service.checkCompliance({ ...companion, parts: [{ id: "nope/nothing" }] })).rejects.toThrow(/search_catalog/);
  });
});

describe("quote_build", () => {
  it("returns three tiers with ordered ranges, routing and a four-stage payment plan", async () => {
    const q = await service.quoteBuild({ ...companion, receptionDate: "2026-07-06" });
    expect(q.kind).toBe("estimate");
    expect(q.isFirmQuote).toBe(false);
    expect(q.tiers.map((t) => t.tier)).toEqual(["off_the_shelf", "custom_board", "product_grade"]);
    for (const t of q.tiers) {
      expect(t.cost.total.low).toBeLessThanOrEqual(t.cost.total.mid);
      expect(t.cost.total.mid).toBeLessThanOrEqual(t.cost.total.high);
      expect(t.schedule.deliveryDate.p50 <= t.schedule.deliveryDate.p90).toBe(true);
      expect(t.paymentPlan.map((s) => s.stage)).toEqual(["design_deposit", "generic_parts", "custom_fabrication", "assembly_and_shipping"]);
      expect(t.paymentPlan.filter((s) => s.pointOfNoReturn).map((s) => s.stage)).toEqual(["custom_fabrication"]);
      expect(t.routing.length).toBeGreaterThan(0);
      // stages add up to the total (deposit is on top)
      const stagesMid = t.paymentPlan.slice(1).reduce((n, s) => n + s.amount.mid, 0);
      expect(stagesMid).toBeCloseTo(t.cost.total.mid, 0);
    }
  });

  it("gets slower and better made tier by tier", async () => {
    const q = await service.quoteBuild({ ...companion, receptionDate: "2026-07-06" });
    const [a, b, c] = q.tiers.map((t) => t.schedule.totalBusinessDays.p50);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(a).toBeLessThanOrEqual(10); // about a week
    expect(b).toBeGreaterThanOrEqual(12); // weeks, not days
    expect(c).toBeGreaterThanOrEqual(35); // about two months or more
  });

  it("recommends the best-made tier that still arrives in time, and says what a later date unlocks", async () => {
    const soon = await service.quoteBuild({ ...companion, receptionDate: "2026-06-15" });
    expect(soon.recommendation.tier).toBe("off_the_shelf");
    expect(soon.recommendation.reason).toMatch(/unlocks Custom board/);

    const patient = await service.quoteBuild({ ...companion, receptionDate: "2026-12-01" });
    expect(patient.recommendation.tier).toBe("product_grade");
    expect(patient.tiers.every((t) => t.meetsReceptionDate === "yes")).toBe(true);
  });

  it("keeps the radio module out of the partner-built board in prototype mode", async () => {
    const q = await service.quoteBuild({ ...companion, receptionDate: "2026-08-01" });
    const t2 = q.tiers[1];
    expect(t2.routing.some((r) => /without the radio module/.test(r.piece))).toBe(true);
    expect(t2.cost.lines.some((l) => /shipped to you to fit/.test(l.item))).toBe(true);

    const c = await service.quoteBuild({ ...companion, mode: "commercial", units: 100, receptionDate: "2026-12-01" });
    expect(c.tiers[1].routing.some((r) => /fully assembled/.test(r.piece))).toBe(true);
    expect(c.tiers[2].cost.lines.some((l) => /mold/i.test(l.item))).toBe(true);
  });

  it("carries compliance blockers into the recommendation", async () => {
    const q = await service.quoteBuild({ ...companion, units: 8, receptionDate: "2026-08-01" });
    expect(q.compliance.path).toBe("blocked");
    expect(q.recommendation.reason).toMatch(/^Fix the compliance blockers first/);
  });

  it("rejects a malformed reception date", async () => {
    await expect(service.quoteBuild({ ...companion, receptionDate: "next month" })).rejects.toThrow();
  });
});

describe("make_shopping_list", () => {
  it("lists catalog parts and extras, with certification notes", async () => {
    const l = await service.makeShoppingList(companion);
    expect(l.lines).toHaveLength(5);
    expect(l.notInCatalog).toEqual(["40 mm 4 ohm speaker", "USB-C cable"]);
    const esp = l.lines.find((x) => x.id === "espressif/esp32-s3-wroom-1")!;
    expect(esp.form).toBe("dev board or breakout");
    expect(esp.certification).toMatch(/not yet verified/);
    expect(l.notes.join(" ")).toMatch(/kit/);
  });

  it("sends loose parts to the board partner but the radio module to the person for a custom board prototype", async () => {
    const l = await service.makeShoppingList({ ...companion, tier: "custom_board" });
    expect(l.lines.find((x) => x.id === "espressif/esp32-s3-wroom-1")!.shipTo).toBe("you");
    expect(l.lines.find((x) => x.id === "tdk/ics-43434")!.shipTo).toBe("board partner");
  });
});

describe("make_assembly_manual", () => {
  it("writes numbered steps ending with a compliance page", async () => {
    const m = await service.makeAssemblyManual(companion);
    expect(m.title).toBe("Build your talking desk companion");
    expect(m.steps[0].title).toMatch(/Check you have everything/);
    expect(m.steps.some((s) => /microphone/.test(s.title))).toBe(true);
    expect(m.steps.some((s) => /speaker amplifier/.test(s.title))).toBe(true);
    expect(m.compliancePage.lines).toContain("Contains FCC ID: 2AC7Z-ESPS3WROOM1");
    expect(m.compliancePage.lines.join(" ")).toMatch(/personal use/);
    expect(m.markdown).toMatch(/## Compliance page/);
  });

  it("refuses commercial mode and mains power", async () => {
    await expect(service.makeAssemblyManual({ ...companion, mode: "commercial" })).rejects.toThrow(/prototype/);
    await expect(service.makeAssemblyManual({ ...companion, power: "mains" })).rejects.toThrow(/wall power/);
  });
});

describe("place_order", () => {
  it("is a stub that never orders", () => {
    const r = service.placeOrder({});
    expect(r.placed).toBe(false);
    expect(r.status).toBe("not_live");
  });
});
