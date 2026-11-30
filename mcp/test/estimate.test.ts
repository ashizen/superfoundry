import { describe, expect, it } from "vitest";
import { addBusinessDays, estimateBoard } from "../src/estimate/board.js";

const NOW = new Date("2026-06-01T12:00:00Z"); // a Monday, far from Lunar New Year

describe("estimateBoard", () => {
  it("returns an ordered range labelled as an estimate", () => {
    const e = estimateBoard({ quantity: 5, widthMm: 50, heightMm: 50 }, NOW);
    expect(e.kind).toBe("estimate");
    expect(e.isFirmQuote).toBe(false);
    expect(e.disclaimer).toMatch(/ESTIMATE ONLY/);
    expect(e.cost.total.low).toBeLessThan(e.cost.total.mid);
    expect(e.cost.total.mid).toBeLessThan(e.cost.total.high);
    expect(e.leadTime.totalBusinessDays.p50).toBeLessThan(e.leadTime.totalBusinessDays.p90);
    expect(e.confidence).toBe("medium");
    // A 5-off small 2-layer job with express shipping should land in a sane band
    expect(e.cost.total.mid).toBeGreaterThan(10);
    expect(e.cost.total.mid).toBeLessThan(80);
  });

  it("never claims high confidence", () => {
    const e = estimateBoard({ quantity: 10, widthMm: 80, heightMm: 60, layers: 4 }, NOW);
    expect(e.confidence).not.toBe("high");
  });

  it("drops to low confidence when parts cost is unknown and lists it as excluded", () => {
    const e = estimateBoard(
      { quantity: 10, widthMm: 60, heightMm: 40, assembly: { uniqueParts: 20, smtJointsPerBoard: 150 } },
      NOW,
    );
    expect(e.confidence).toBe("low");
    expect(e.cost.excludes[0]).toMatch(/Component cost/);
    expect(e.leadTime.assemblyBusinessDays).not.toBeNull();
  });

  it("includes parts cost when given and costs more than bare boards", () => {
    const bare = estimateBoard({ quantity: 100, widthMm: 60, heightMm: 40 }, NOW);
    const pcba = estimateBoard(
      { quantity: 100, widthMm: 60, heightMm: 40, assembly: { uniqueParts: 20, smtJointsPerBoard: 150, partsCostPerBoardUsd: 4 } },
      NOW,
    );
    expect(pcba.cost.total.mid).toBeGreaterThan(bare.cost.total.mid + 400);
    expect(pcba.cost.lines.some((l) => l.item.startsWith("Components"))).toBe(true);
  });

  it("gets cheaper per board with volume", () => {
    const small = estimateBoard({ quantity: 10, widthMm: 50, heightMm: 50 }, NOW);
    const big = estimateBoard({ quantity: 1000, widthMm: 50, heightMm: 50 }, NOW);
    expect(big.cost.perBoard.mid).toBeLessThan(small.cost.perBoard.mid);
  });

  it("flags the Lunar New Year shutdown", () => {
    const e = estimateBoard({ quantity: 5, widthMm: 50, heightMm: 50 }, new Date("2027-01-25T00:00:00Z"));
    expect(e.confidence).toBe("low");
    expect(e.confidenceReasons.join(" ")).toMatch(/Lunar New Year/);
  });

  it("rejects bad input", () => {
    expect(() => estimateBoard({ quantity: 0, widthMm: 50, heightMm: 50 }, NOW)).toThrow();
    expect(() => estimateBoard({ quantity: 5, widthMm: 50, heightMm: 50, layers: 3 }, NOW)).toThrow();
    expect(() => estimateBoard({ quantity: 5, widthMm: 50, heightMm: 50, bogus: 1 }, NOW)).toThrow();
  });
});

describe("addBusinessDays", () => {
  it("skips weekends", () => {
    // Friday + 1 business day = Monday
    expect(addBusinessDays(new Date("2026-06-05T00:00:00Z"), 1).toISOString().slice(0, 10)).toBe("2026-06-08");
  });
});
