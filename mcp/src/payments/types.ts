/**
 * Payment hook and owner-approval interfaces.
 *
 * v1 ships these as interfaces and stubs only. Nothing here moves money.
 * Firm quotes and real orders switch on once partner shops are signed.
 *
 * Flow we are designing for (no account needed):
 *  1. An agent calls a paid endpoint (firm quote, order). The gateway answers
 *     with a PaymentRequired listing the rails it accepts.
 *  2. The agent pays with a rail it already has (x402, Stripe machine
 *     payments, ACP or AP2) and retries with a PaymentProof.
 *  3. The first verified payment registers the agent: its payer identity
 *     becomes an AgentIdentity. No sign-up form.
 *  4. Orders (not per-call fees) also need an OwnerMandate: the human owner
 *     approves once through a link, setting spending caps and a ship-to
 *     address. After that the agent orders on its own within the caps.
 */

export type PaymentRail = "x402" | "stripe_mpp" | "acp" | "ap2";

export interface Money {
  /** Amount in minor units (cents) to avoid float rounding. */
  amountMinor: number;
  currency: "USD";
}

/** What a paid endpoint asks for, returned with HTTP 402 or as an MCP tool result. */
export interface PaymentRequired {
  purpose: "firm_quote" | "design_check" | "order";
  price: Money;
  /** Opaque id that binds a payment to this request. */
  challengeId: string;
  expiresAt: string;
  accepts: PaymentOption[];
}

export type PaymentOption =
  | { rail: "x402"; network: string; asset: string; payTo: string; maxAmountRequired: string }
  | { rail: "stripe_mpp"; paymentIntentUrl: string }
  | { rail: "acp"; checkoutUrl: string }
  | { rail: "ap2"; cartMandateUrl: string };

/** What the agent sends back after paying. */
export interface PaymentProof {
  rail: PaymentRail;
  challengeId: string;
  /** Rail-specific payload: x402 payment header, Stripe payment intent id, ACP/AP2 mandate token. */
  payload: string;
}

export interface VerifiedPayment {
  rail: PaymentRail;
  challengeId: string;
  amount: Money;
  /** Stable payer identity from the rail (wallet address, Stripe customer, ACP/AP2 principal). */
  payerRef: string;
  settledAt: string;
}

export type VerifyResult =
  | { ok: true; payment: VerifiedPayment }
  | { ok: false; code: "not_enabled" | "invalid" | "expired" | "underpaid" | "replayed"; message: string };

/** One implementation per rail. */
export interface PaymentRailAdapter {
  readonly rail: PaymentRail;
  readonly enabled: boolean;
  /** Build the option this rail adds to a PaymentRequired. */
  offer(challengeId: string, price: Money): Promise<PaymentOption>;
  verify(proof: PaymentProof, expected: Money): Promise<VerifyResult>;
}

/** An agent known to the gateway, created on its first verified payment. */
export interface AgentIdentity {
  agentId: string;
  firstSeenAt: string;
  payerRefs: { rail: PaymentRail; payerRef: string }[];
}

export interface ShipTo {
  name: string;
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode: string;
  country: string;
}

/** The owner's standing approval for an agent to place orders. */
export interface OwnerMandate {
  mandateId: string;
  agentId: string;
  status: "pending" | "active" | "revoked" | "expired";
  caps: SpendingCaps;
  shipTo?: ShipTo;
  /** Orders above this amount still need a per-order approval. */
  requireApprovalAbove?: Money;
  createdAt: string;
  expiresAt?: string;
}

export interface SpendingCaps {
  perOrder: Money;
  perMonth: Money;
  /** Optional allow-list of process types, e.g. ["pcb", "pcba", "stencil"]. */
  processes?: string[];
}

export interface OrderIntent {
  agentId: string;
  amount: Money;
  process: string;
  description: string;
}

export type CapDecision =
  | { allowed: true }
  | { allowed: false; reason: "no_mandate" | "mandate_inactive" | "over_per_order" | "over_per_month" | "process_not_allowed" | "needs_owner_approval"; message: string };

export interface ApprovalRequest {
  approvalId: string;
  /** Link the agent shows its human owner. */
  approvalUrl: string;
  status: "pending" | "approved" | "denied" | "expired";
  expiresAt: string;
}

export interface OwnerApprovalService {
  /** Ask the owner to set up a mandate (caps + address). Returns a link to show them. */
  requestMandate(agentId: string, proposed: Partial<SpendingCaps>): Promise<ApprovalRequest>;
  /** Ask the owner to approve one order outside the mandate. */
  requestOrderApproval(intent: OrderIntent): Promise<ApprovalRequest>;
  getApproval(approvalId: string): Promise<ApprovalRequest | null>;
  getMandate(agentId: string): Promise<OwnerMandate | null>;
}
