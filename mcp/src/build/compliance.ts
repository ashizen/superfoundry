import type { Certification } from "../catalog/index.js";
import { defaultAssembler, type ResolvedRequest } from "./parts.js";
import type { BuildRequestParams } from "./schema.js";

export type CompliancePath = "home_built" | "marketed_product" | "blocked";

export interface ComplianceFinding {
  code: string;
  message: string;
  rule?: string;
}

export interface ComplianceResult {
  path: CompliancePath;
  summary: string;
  mode: BuildRequestParams["mode"];
  assembledBy: "self" | "partner";
  hasRadio: boolean;
  blockers: ComplianceFinding[];
  requirements: ComplianceFinding[];
  warnings: ComplianceFinding[];
  /** Text the finished device or its manual must carry, from the modules' grants. */
  labels: string[];
  grantConditions: { partId: string; scheme: string; certId: string; status: string; conditions: string[] }[];
  disclaimer: string;
}

const HOME_BUILT_MAX = 5;

function idLabel(c: Certification): string | null {
  if (c.scheme === "FCC") return `Contains FCC ID: ${c.id}`;
  if (c.scheme === "ISED") return `Contains IC: ${c.id}`;
  return null;
}

/**
 * Rules-based check of which compliance path a build is on. It encodes the
 * project's reading of 47 CFR 2.803 (marketing) and 15.23 (home-built); it is
 * a planning aid, not legal advice.
 */
export function checkCompliance(req: BuildRequestParams, resolved: ResolvedRequest): ComplianceResult {
  const assembledBy = defaultAssembler(req);
  const blockers: ComplianceFinding[] = [];
  const requirements: ComplianceFinding[] = [];
  const warnings: ComplianceFinding[] = [];
  const radioParts = resolved.parts.filter((p) => p.radio);
  const hasRadio = radioParts.length > 0;

  // Radio parts: modules carry their own grant; bare radio chips do not.
  for (const p of radioParts) {
    if (p.item.kind === "chip") {
      const msg = `${p.item.name} is a bare radio chip with no grant of its own. Use a pre-certified module that carries it instead.`;
      if (req.mode === "commercial") blockers.push({ code: "bare_radio_chip", message: `${msg} Otherwise the product needs full radio certification, which costs far more than module integration.` });
      else warnings.push({ code: "bare_radio_chip", message: `${msg} A home-built device must still stay within Part 15 emission limits, which you cannot check without a lab.` });
    }
    const certs = p.item.certifications.filter((c) => c.scheme === "FCC" || c.scheme === "ISED");
    const unverified = certs.filter((c) => c.status !== "verified");
    if (p.item.kind !== "chip" && certs.length === 0) {
      warnings.push({ code: "no_grant_on_file", message: `${p.item.name} has no FCC or ISED grant on file in the catalog.` });
    }
    for (const c of unverified) {
      warnings.push({
        code: "cert_unverified",
        message: `${p.item.name}: ${c.scheme} ID ${c.id} is ${c.status === "mismatch" ? "NOT confirmed by the registry" : "claimed by the vendor, not yet verified against the registry"}. Do not call it certified yet.`,
      });
    }
  }

  if (req.mode === "prototype") {
    if (req.units > HOME_BUILT_MAX) {
      blockers.push({
        code: "too_many_for_home_built",
        rule: "47 CFR 15.23",
        message: `Home-built covers ${HOME_BUILT_MAX} units or fewer. ${req.units} units is a product run: switch to commercial mode.`,
      });
    }
    if (assembledBy === "partner") {
      blockers.push({
        code: "partner_assembled_prototype",
        rule: "47 CFR 2.803",
        message:
          "If a partner builds and ships a finished radio device to you for money, that is marketing, even for one unit. Either assemble it yourself from the manual, or switch to commercial mode.",
      });
    }
    if (req.power === "mains") {
      blockers.push({
        code: "mains_in_prototype",
        message: "Prototype mode does not include wiring to wall power. Power it from a certified USB adapter instead (power: usb).",
      });
    }
    requirements.push(
      { code: "buy_parts_yourself", message: "Buy the parts yourself from the shopping list, in your own name. The gateway does not ship a box of parts, because a curated set looks like a kit." },
      { code: "personal_use_only", rule: "47 CFR 15.23", message: "Keep it for personal use. Do not sell it or give it away as a product." },
    );
    if (hasRadio) {
      requirements.push({ code: "keep_module_as_shipped", message: "Use the radio module as shipped, with its own antenna. Do not modify the module or add a different antenna." });
    }
    if (req.shipTo === "CA") {
      warnings.push({ code: "canada_unconfirmed", message: "Canada (ISED): we have not confirmed a written equivalent of the US home-built rule. Treat personal use with certified modules as low risk, but unconfirmed." });
    }
    if (req.shipTo !== "US" && req.shipTo !== "CA") {
      warnings.push({ code: "region_not_covered", message: `Rules for ${req.shipTo} are not covered yet. This check reflects US (FCC) rules.` });
    }
  } else {
    requirements.push({
      code: "authorize_before_marketing",
      rule: "47 CFR 2.803",
      message: "Selling, advertising or shipping it as a product is marketing, even for one unit. The finished device needs its own authorization before that. Pre-orders have narrow exceptions: check them before taking money.",
    });
    requirements.push({
      code: "unintentional_emitter",
      rule: "FCC Part 15 Subpart B / ICES-003",
      message: "Test the finished device for unintentional emissions (usually a Supplier's Declaration of Conformity after lab testing).",
    });
    if (hasRadio) {
      requirements.push({
        code: "module_integration",
        message: "Integrate each radio module exactly as its grant allows (antenna, placement, host conditions below), and put the module IDs on the product label.",
      });
    }
    if (radioParts.some((p) => p.item.certifications.some((c) => (c.scheme === "FCC" || c.scheme === "ISED") && c.status !== "verified"))) {
      requirements.push({ code: "verify_grants", message: "Verify every module grant in the FCC and ISED registries before filing." });
    }
    if (req.power === "mains") {
      requirements.push({ code: "mains_safety", message: "Use a safety-certified power supply and have a lab check electrical safety." });
    }
    requirements.push({ code: "test_lab", message: "Book a test lab. Lab partners are not signed yet, so the gateway cannot quote testing today." });
    if (req.shipTo !== "US" && req.shipTo !== "CA") {
      warnings.push({ code: "region_not_covered", message: `Rules for ${req.shipTo} are not covered yet. This check reflects US and Canadian rules.` });
    }
  }

  if (req.power === "battery") {
    warnings.push({
      code: "lithium_battery",
      message: "Use a protected cell with a charger chip made for it. Lithium cells are dangerous goods in shipping, and a product run needs UN38.3 test reports.",
    });
  }

  const labels = [...new Set(radioParts.flatMap((p) => p.item.certifications.map(idLabel).filter((s): s is string => !!s)))];
  const grantConditions = radioParts.flatMap((p) =>
    p.item.certifications
      .filter((c) => c.scheme !== "CE")
      .map((c) => ({ partId: p.item.id, scheme: c.scheme, certId: c.id, status: c.status, conditions: c.conditions ?? [] })),
  );

  const path: CompliancePath = blockers.length ? "blocked" : req.mode === "prototype" ? "home_built" : "marketed_product";
  const summary =
    path === "blocked"
      ? `Blocked: ${blockers.map((b) => b.message).join(" ")}`
      : path === "home_built"
        ? `Home-built path: built by its owner for personal use, ${req.units} unit(s).${hasRadio ? " The radio is a pre-certified module, used as shipped." : ""} ${warnings.length ? `${warnings.length} warning(s) to read.` : "Nothing blocks it."}`
        : `Marketed product path: the finished device needs its own compliance work before sale.${hasRadio ? " Using pre-certified modules keeps the radio part of that small." : ""}`;

  return {
    path,
    summary,
    mode: req.mode,
    assembledBy,
    hasRadio,
    blockers,
    requirements,
    warnings,
    labels,
    grantConditions,
    disclaimer: "Planning aid based on our reading of FCC rules (47 CFR 2.803, 15.23, Part 15B) and ISED practice. Not legal advice.",
  };
}
