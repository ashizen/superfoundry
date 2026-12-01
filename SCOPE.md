# Foundry Gateway: scope

Last locked: 2026-12-01. Change this file on purpose, in its own pull request, not as a side effect of other work.

## One sentence

**Foundry Gateway is the place a person's own AI agent comes to find certified parts and to work out who builds what, where, by when, for how much, and what rules apply.**

The agent does the thinking about *what* to make. We answer *how it gets made*.

## The split

| The customer's agent does | Foundry Gateway does |
| --- | --- |
| Talks with the person, scopes the idea, decides features | Says which certified parts fit, and what is missing from the catalog |
| Designs the product and writes its software | Says which compliance path the build is on, and what that requires |
| Chooses between the options we return | Quotes the build as fidelity tiers against the person's reception date |
| Holds the person's money and asks them before spending | Says who builds each piece and where, with shipping windows |
| | Produces the shopping list and, for build-it-yourself, the assembly manual |
| | Lays out the staged payment plan and its point of no return |
| | Later: places the orders with partners, inside caps the person approved |

## IN scope (what the gateway provides)

Each line is one MCP tool. The same operations are a REST API (OpenAPI) and are described in `llms.txt`.

| Tool | What it answers | Status |
| --- | --- | --- |
| `search_catalog` / `get_catalog_item` | Which certified chips and modules fit? What are their grant conditions? | Live |
| `check_compliance` | Given the mode, parts, quantity, power and who assembles: which rules apply, what blocks it, what has to happen | Live (rules, not legal advice) |
| `quote_build` | What are my options for this reception date? Returns fidelity tiers, each with a cost range, who builds what where, shipping window, p50/p90 arrival, whether it makes the date, and the staged payment plan | Live as estimates; partner prices later |
| `make_shopping_list` | Exactly what to buy, how many, roughly what it costs, which items are not certified catalog parts | Live |
| `make_assembly_manual` | Step-by-step, IKEA-style build guide for Prototype mode, ending with a compliance page built from the modules' grant conditions | Live (template-based) |
| `estimate_board_cost` | Lower-level circuit board (PCB/PCBA) cost and delivery estimate | Live |
| `place_order` | Pays the next stage and books partners, within the person's approved caps | Stub: refuses until partners and payments are live |
| `gateway_info` | What is live, what is coming, how payment and approval work | Live |

### Every request carries the same fields

- **mode**: `prototype` (for me, I build it myself) or `commercial` (it will be sold or given out as a product).
- **parts**: catalog ids, plus "extras" that are not in the catalog yet (a speaker, a cable).
- **units**: how many.
- **receptionDate**: the date the person is happy to receive it by. This is the patience setting. A later date unlocks better-made tiers ("satisfaction over speed").
- **power**: `usb`, `battery` or `mains`.
- **shipTo**: region.

### Request modes

| | Prototype | Commercial |
| --- | --- | --- |
| Who it is for | The person, personally | Buyers |
| Units | 1 to 5 | Any |
| Who does the final assembly | The person, from our manual | A partner |
| How parts arrive | A shopping list the person buys from distributors in their own name. We do not ship a curated box, because a box of parts looks like a kit | Partners buy and build |
| Radio rules (US) | Closest to the home-built allowance, 47 CFR 15.23: self-built, not from a kit, 5 or fewer, personal use | "Marketing" under 47 CFR 2.803, even for one unit: end-product compliance testing, labels, and authorization before sale |
| Mains wiring | Not allowed. Use a certified USB power adapter | Allowed with a safety-certified power supply and a lab |
| Custom circuit board | Partner assembles the board *without* the radio module; the person fits the pre-certified module | Partner assembles everything |

Canada (ISED): we have not confirmed a written equivalent of 15.23 yet, so `check_compliance` flags it as unconfirmed rather than guessing.

### Fidelity tiers

`quote_build` returns all three, marks which ones make the reception date, and recommends the best-made one that still arrives in time on a slow-case (p90) schedule.

| Tier | Typical time | What you get |
| --- | --- | --- |
| Off-the-shelf | 1 to 2 weeks | Dev boards and breakouts, jumper or solder connections, 3D-printed shell |
| Custom board | 3 to 6 weeks | A custom PCB assembled by a partner, printed shell |
| Product-grade | 2 to 3 months | Custom PCB, machined or molded enclosure, final finish |

### Staged payment

Every quote shows these stages with an amount each, and says where the point of no return is.

1. **Design deposit**: paid to start; not refundable. Covers our check and the plan.
2. **Generic parts**: paid when ordered; refundable or resellable until they ship, because they are standard parts.
3. **Custom fabrication**: paid before production starts. **Point of no return**: not refundable once a partner starts making your board or shell.
4. **Assembly and shipping**: paid on completion.

In Prototype mode stage 4 is only shipping, since the person assembles it.

## OUT of scope (we do not build these)

If a task needs one of these, the answer is "the customer's agent, or someone else, does that".

- **Designing the product**: no schematic, firmware, or CAD generation. We check and quote what the agent brings.
- **The AI or companion software**: no chatbot, voice, personality or app that runs on the device. We list open firmware the parts support, nothing more.
- **A consumer app or storefront**: the person never visits us. Their agent does.
- **Owning factories, warehouses or couriers**: partners make and ship things. We route the work.
- **Holding the person's wallet**: the agent's own payment rail pays. We say what is due and when.
- **Certifying products ourselves**: we point to the path and to labs. We are not a test lab and we do not give legal advice.
- **Selling the person's product for them**: pre-order pages, marketing and resale belong to the later Super Foundry vision.
- **Mass production past about 1,000 units**: hand off to a contract manufacturer.

## LATER (yes, but not now)

- Firm, binding quotes from signed partner shops (PCB first, then print, then machining).
- Real `place_order`: escrow, owner approval link, spending caps, order tracking.
- Test lab partners and quotes for the Commercial path.
- Enclosure processes beyond 3D printing: CNC, sheet metal, molding.
- More regions (EU CE marking details, UK, Australia).
- Batteries as shippable dangerous goods (UN38.3 paperwork) handled for the person.

## Worked example: "a talking desk companion"

A person tells their agent: *"I want a little AI companion on my desk that I can talk to."* Their agent already knows how to run the AI conversation (that part is out of scope for us). It needs a body: a microphone, a speaker, Wi-Fi, a shell.

1. **The agent finds us** through the MCP Registry, `llms.txt` or our OpenAPI listing.
2. `search_catalog { text: "wifi", region: "US" }` and `search_catalog { text: "microphone" }`: it picks `espressif/esp32-s3-wroom-1` (Wi-Fi, has I2S audio), `tdk/ics-43434` (digital microphone) and `analog/max98357a` (speaker amplifier). It adds a 40 mm speaker and a USB-C cable as extras.
3. `check_compliance { mode: "prototype", units: 1, power: "usb", assembledBy: "self" }`: "Home-built path. The radio is a pre-certified module, nothing blocks it. Keep the module's antenna as shipped. Canada rule unconfirmed. The module's FCC ID is vendor-claimed, not registry-verified yet."
4. `quote_build { receptionDate: 5 weeks out }`: three tiers. Off-the-shelf makes the date easily; Custom board makes it on a typical schedule but is at risk on a slow one; Product-grade does not make it. Recommendation: Off-the-shelf, with a note that pushing the date out by about two weeks unlocks the Custom board. Each tier shows who builds what where (for example "PCB assembly: partner board shop, Shenzhen, partner not signed yet", "Shell: 3D print partner near you", "Final assembly: you") and the four payment stages.
5. `make_shopping_list` and `make_assembly_manual`: the list to buy, and an illustrated-style step guide ending with a compliance page that reads "Contains FCC ID: 2AC7Z-ESPS3WROOM1. Built by its owner for personal use. Not for sale."
6. The person says go. Today the agent buys the shopping list itself. Later, `place_order` takes the deposit and books the partners.

If the person then says *"my friends want one too"*, the agent switches to `mode: "commercial"`, and `check_compliance` explains that selling it, even one, is marketing and needs testing and labels first.

## How to tell when work is drifting

Ask: *does this help an agent find certified parts, or route, price, schedule, or document a build?* If yes, it is the gateway. If it is about designing the thing, running its software, talking to the end customer, or owning a factory, it is Super Foundry (the long-term vision) and waits.
