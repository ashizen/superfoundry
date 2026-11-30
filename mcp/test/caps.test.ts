import { describe, expect, it } from "vitest";
import { checkCaps, DisabledRail, type OwnerMandate } from "../src/payments/index.js";

const usd = (dollars: number) => ({ amountMinor: dollars * 100, currency: "USD" as const });
const mandate: OwnerMandate = {
  mandateId: "m1",
  agentId: "a1",
  status: "active",
  caps: { perOrder: usd(200), perMonth: usd(500), processes: ["pcb", "pcba"] },
  requireApprovalAbove: usd(150),
  createdAt: "2026-11-01T00:00:00Z",
};
const intent = (dollars: number, process = "pcb") => ({ agentId: "a1", amount: usd(dollars), process, description: "t" });

describe("checkCaps", () => {
  it("allows within caps", () => expect(checkCaps(mandate, intent(100), 0)).toEqual({ allowed: true }));
  it("needs a mandate", () => expect(checkCaps(null, intent(1), 0)).toMatchObject({ reason: "no_mandate" }));
  it("blocks over per-order", () => expect(checkCaps(mandate, intent(250), 0)).toMatchObject({ reason: "over_per_order" }));
  it("blocks over per-month", () => expect(checkCaps(mandate, intent(100), 450_00)).toMatchObject({ reason: "over_per_month" }));
  it("blocks disallowed process", () => expect(checkCaps(mandate, intent(10, "cnc"), 0)).toMatchObject({ reason: "process_not_allowed" }));
  it("asks the owner above the line", () => expect(checkCaps(mandate, intent(175), 0)).toMatchObject({ reason: "needs_owner_approval" }));
  it("blocks revoked or expired", () => {
    expect(checkCaps({ ...mandate, status: "revoked" }, intent(10), 0)).toMatchObject({ reason: "mandate_inactive" });
    expect(checkCaps({ ...mandate, expiresAt: "2026-01-01T00:00:00Z" }, intent(10), 0, new Date("2026-06-01"))).toMatchObject({
      reason: "mandate_inactive",
    });
  });
});

describe("payment rail stubs", () => {
  it("refuse to verify", async () => {
    const r = await new DisabledRail("x402").verify({ rail: "x402", challengeId: "c", payload: "p" }, usd(1));
    expect(r).toMatchObject({ ok: false, code: "not_enabled" });
  });
});
