import type { CapDecision, OrderIntent, OwnerMandate } from "./types.js";

/**
 * Pure spending-cap check. Real logic (not a stub) so it can be tested now
 * and reused when orders go live.
 *
 * @param spentThisMonthMinor what this agent has already spent this calendar month
 */
export function checkCaps(
  mandate: OwnerMandate | null,
  intent: OrderIntent,
  spentThisMonthMinor: number,
  now: Date = new Date(),
): CapDecision {
  if (!mandate) return { allowed: false, reason: "no_mandate", message: "The owner has not approved spending yet." };
  if (mandate.status !== "active" || (mandate.expiresAt && Date.parse(mandate.expiresAt) <= now.getTime())) {
    return { allowed: false, reason: "mandate_inactive", message: `Mandate is ${mandate.status === "active" ? "expired" : mandate.status}.` };
  }
  if (intent.amount.currency !== mandate.caps.perOrder.currency) {
    return { allowed: false, reason: "over_per_order", message: "Currency does not match the mandate." };
  }
  if (mandate.caps.processes && !mandate.caps.processes.includes(intent.process)) {
    return { allowed: false, reason: "process_not_allowed", message: `The owner has not allowed "${intent.process}" orders.` };
  }
  if (intent.amount.amountMinor > mandate.caps.perOrder.amountMinor) {
    return { allowed: false, reason: "over_per_order", message: "Order is above the per-order cap." };
  }
  if (spentThisMonthMinor + intent.amount.amountMinor > mandate.caps.perMonth.amountMinor) {
    return { allowed: false, reason: "over_per_month", message: "Order would go over the monthly cap." };
  }
  if (mandate.requireApprovalAbove && intent.amount.amountMinor > mandate.requireApprovalAbove.amountMinor) {
    return { allowed: false, reason: "needs_owner_approval", message: "Order is within caps but above the owner's approve-each-order line." };
  }
  return { allowed: true };
}
