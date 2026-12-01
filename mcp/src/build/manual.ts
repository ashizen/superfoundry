import { checkCompliance } from "./compliance.js";
import { RequestError, type ResolvedPart, type ResolvedRequest } from "./parts.js";
import type { ManualParams } from "./schema.js";

export interface ManualStep {
  n: number;
  title: string;
  parts: string[];
  instructions: string[];
  warnings: string[];
}

export interface AssemblyManual {
  kind: "assembly_manual";
  title: string;
  tier: ManualParams["tier"];
  units: number;
  tools: string[];
  steps: ManualStep[];
  compliancePage: { heading: string; lines: string[] };
  markdown: string;
  notes: string[];
}

function partStep(p: ResolvedPart, offShelf: boolean): Omit<ManualStep, "n"> {
  const name = p.item.name;
  const c = p.item.category;
  const qty = p.qtyPerUnit > 1 ? ` (x${p.qtyPerUnit})` : "";
  if (p.radio) {
    return {
      title: `Place the main board: ${p.item.mpn}`,
      parts: [name + qty],
      instructions: offShelf
        ? [
            `Seat the ${p.item.mpn} dev board in the shell base, USB port lined up with the opening.`,
            "Fix it with the screws or clips from the shell kit. Do not glue over the antenna.",
          ]
        : [
            `Line up the ${p.item.mpn} module with its outline on your board, antenna end at the board edge.`,
            "Tack one corner pad, check it sits flat, then solder the rest of the pads.",
          ],
      warnings: [
        "Keep the antenna end clear: no metal, wires or battery within about 15 mm of it.",
        "Use the module exactly as shipped. Do not change or add an antenna; its certification depends on it.",
      ],
    };
  }
  if (/microphone/.test(c)) {
    return {
      title: `Connect the microphone: ${p.item.mpn}`,
      parts: [name + qty],
      instructions: [
        "Connect power (3V3) and ground (GND).",
        "Connect the audio clock, word-select and data pins to the pins your firmware config names for the microphone.",
        "Point the sound hole at the opening in the shell.",
      ],
      warnings: [],
    };
  }
  if (/amplifier/.test(c)) {
    return {
      title: `Connect the speaker amplifier: ${p.item.mpn}`,
      parts: [name + qty],
      instructions: [
        "Connect power (5V from USB) and ground (GND).",
        "Connect the audio clock, word-select and data-in pins to the pins your firmware config names for the speaker.",
        "Connect the speaker to the amplifier's + and - outputs, not to ground.",
      ],
      warnings: ["Never connect a speaker wire to ground: it can damage the amplifier."],
    };
  }
  if (/charger/.test(c)) {
    return {
      title: `Fit the battery charger: ${p.item.mpn}`,
      parts: [name + qty],
      instructions: ["Connect USB 5V into the charger's input.", "Connect the battery only to the charger's battery terminal, matching + and -."],
      warnings: ["Use a protected lithium cell with a plug. Never cut, puncture or squeeze the cell."],
    };
  }
  if (/^sensor/.test(c)) {
    return {
      title: `Connect the sensor: ${p.item.mpn}`,
      parts: [name + qty],
      instructions: ["Connect 3V3 and GND.", "Connect SDA and SCL (I2C) to the pins your firmware config names."],
      warnings: [],
    };
  }
  return {
    title: `Connect ${p.item.mpn}`,
    parts: [name + qty],
    instructions: [`Wire it as its datasheet shows${p.item.datasheetUrl ? ` (${p.item.datasheetUrl})` : ""}.`],
    warnings: [],
  };
}

export class ManualRefused extends RequestError {}

export function makeAssemblyManual(req: ManualParams, resolved: ResolvedRequest): AssemblyManual {
  const compliance = checkCompliance(req, resolved);
  if (req.mode !== "prototype") {
    throw new ManualRefused("Assembly manuals are for prototype (build-it-yourself) mode. In commercial mode a partner assembles the product.");
  }
  if (compliance.blockers.length) {
    throw new ManualRefused(`Can't write a build-it-yourself manual for this request: ${compliance.blockers.map((b) => b.message).join(" ")}`);
  }
  const offShelf = req.tier === "off_the_shelf";
  const ordered = [...resolved.parts].sort((a, b) => Number(b.radio) - Number(a.radio));
  const tools = [
    "A computer with a USB cable to flash the firmware",
    "Small Phillips screwdriver",
    ...(offShelf ? ["Jumper wires or a soldering iron for header pins"] : ["Soldering iron with a fine tip, solder and flux"]),
    "Safety glasses",
  ];
  const steps: Omit<ManualStep, "n">[] = [
    {
      title: "Check you have everything",
      parts: [...resolved.parts.map((p) => p.item.name), ...resolved.extras.map((e) => e.name)],
      instructions: ["Lay every part out and tick it off against the shopping list.", "Unplug everything while you build."],
      warnings: [],
    },
    ...ordered.map((p) => partStep(p, offShelf)),
    ...resolved.extras.filter((e) => e.kind !== "cable" && e.kind !== "power_adapter").map((e) => ({
      title: `Fit the ${e.name}`,
      parts: [e.name],
      instructions:
        e.kind === "speaker"
          ? ["Press the speaker against the grille in the shell and fix it with its clips or a ring of foam tape."]
          : e.kind === "battery"
            ? ["Plug the battery into the charger's battery connector and secure it away from the antenna."]
            : [`Fit the ${e.name} where your shell design shows.`],
      warnings: e.kind === "battery" ? ["Never squeeze the battery when closing the shell."] : [],
    })),
    {
      title: "Load the software",
      parts: [],
      instructions: [
        "Connect the main board to your computer by USB.",
        "Flash the firmware your agent prepared, using the tool linked below.",
        ...resolved.parts.flatMap((p) => p.item.firmware.slice(0, 2).map((f) => `${f.title}: ${f.url}`)),
      ],
      warnings: [],
    },
    {
      title: "Test before closing",
      parts: [],
      instructions: ["Power it from a certified USB adapter.", "Check every feature works and nothing gets hot."],
      warnings: ["If anything smells hot or smokes, unplug it at once."],
    },
    {
      title: "Close the shell and label it",
      parts: [],
      instructions: ["Close the shell without pinching any wire.", "Stick the label from the compliance page on the bottom."],
      warnings: [],
    },
  ];
  const numbered = steps.map((s, i) => ({ n: i + 1, ...s }));

  const compliancePage = {
    heading: "Compliance page",
    lines: [
      ...compliance.labels,
      "Built by its owner for personal use under 47 CFR 15.23. Not for sale.",
      ...compliance.grantConditions.flatMap((g) => g.conditions.map((c) => `${g.partId} (${g.scheme} ${g.certId}): ${c}`)),
      ...compliance.warnings.map((w) => w.message),
    ],
  };

  const title = `Build your ${req.description ?? "device"}`;
  const md = [
    `# ${title}`,
    "",
    `Tier: ${offShelf ? "Off-the-shelf" : "Custom board"} · Units: ${req.units}`,
    "",
    "## Tools",
    ...tools.map((t) => `- ${t}`),
    "",
    ...numbered.flatMap((s) => [
      `## Step ${s.n}: ${s.title}`,
      ...(s.parts.length ? [`Parts: ${s.parts.join(", ")}`, ""] : []),
      ...s.instructions.map((x, i) => `${i + 1}. ${x}`),
      ...s.warnings.map((w) => `> Warning: ${w}`),
      "",
    ]),
    `## ${compliancePage.heading}`,
    ...compliancePage.lines.map((l) => `- ${l}`),
    "",
  ].join("\n");

  return {
    kind: "assembly_manual",
    title,
    tier: req.tier,
    units: req.units,
    tools,
    steps: numbered,
    compliancePage,
    markdown: md,
    notes: [
      "Generated from templates for each part type. Pin numbers come from your agent's firmware config, which the gateway does not write.",
      "No mains wiring: power it from a certified USB adapter.",
    ],
  };
}
