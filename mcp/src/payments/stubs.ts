import type {
  ApprovalRequest,
  Money,
  OwnerApprovalService,
  OwnerMandate,
  PaymentOption,
  PaymentProof,
  PaymentRail,
  PaymentRailAdapter,
  VerifyResult,
} from "./types.js";

/** A rail that is designed but not switched on. verify() always refuses. */
export class DisabledRail implements PaymentRailAdapter {
  readonly enabled = false;
  constructor(readonly rail: PaymentRail) {}

  async offer(_challengeId: string, _price: Money): Promise<PaymentOption> {
    throw new Error(`Payment rail "${this.rail}" is not enabled yet.`);
  }

  async verify(_proof: PaymentProof, _expected: Money): Promise<VerifyResult> {
    return { ok: false, code: "not_enabled", message: `Payment rail "${this.rail}" is not enabled yet.` };
  }
}

export const PLANNED_RAILS: { rail: PaymentRail; name: string; notes: string }[] = [
  { rail: "x402", name: "x402", notes: "HTTP 402 stablecoin payments from an agent wallet." },
  { rail: "stripe_mpp", name: "Stripe machine payments", notes: "Cards or stablecoins through Stripe." },
  { rail: "acp", name: "Agentic Commerce Protocol (ACP)", notes: "Checkout from AI platforms that support ACP." },
  { rail: "ap2", name: "Agent Payments Protocol (AP2)", notes: "Mandate-based agent payments." },
];

export function createDisabledRails(): PaymentRailAdapter[] {
  return PLANNED_RAILS.map((r) => new DisabledRail(r.rail));
}

/** Approval service placeholder. Every call reports that orders are not live. */
export class NotLiveApprovalService implements OwnerApprovalService {
  private fail(): never {
    throw new Error("Owner approvals open when ordering goes live. Estimates and catalog search are free now.");
  }
  async requestMandate(): Promise<ApprovalRequest> {
    this.fail();
  }
  async requestOrderApproval(): Promise<ApprovalRequest> {
    this.fail();
  }
  async getApproval(): Promise<ApprovalRequest | null> {
    return null;
  }
  async getMandate(): Promise<OwnerMandate | null> {
    return null;
  }
}
