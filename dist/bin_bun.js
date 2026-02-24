#!/usr/bin/env node
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// kikrab/src/config/schema.ts
import { z } from "zod";
var ProviderConfigSchema, KiKrabConfigSchema;
var init_schema = __esm({
  "kikrab/src/config/schema.ts"() {
    "use strict";
    ProviderConfigSchema = z.union([
      z.object({
        type: z.literal("openai_compatible"),
        baseUrl: z.string().url().default("https://api.openai.com/v1"),
        apiKey: z.string().min(1),
        model: z.string().min(1),
        headers: z.record(z.string()).optional()
      }),
      z.object({
        type: z.literal("anthropic_compatible"),
        baseUrl: z.string().url().default("https://api.anthropic.com"),
        apiKey: z.string().min(1),
        model: z.string().min(1),
        headers: z.record(z.string()).optional()
      })
    ]);
    KiKrabConfigSchema = z.object({
      provider: ProviderConfigSchema.optional(),
      logLevel: z.enum(["silent", "error", "warn", "info", "debug"]).default("info"),
      maxContextSymbols: z.number().int().min(1).max(5e3).default(200)
    });
  }
});

// kikrab/src/utils/fs.ts
import fs from "fs/promises";
import path from "path";
async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
async function ensureDir(p) {
  try {
    await fs.mkdir(p, { recursive: true });
  } catch (err) {
    const e = err;
    if (e.code === "EEXIST") {
      try {
        const st = await fs.lstat(p);
        if (st.isDirectory()) return;
      } catch {
      }
    }
    throw err;
  }
}
async function readText(p) {
  return await fs.readFile(p, "utf8");
}
async function writeText(p, text) {
  await ensureDir(path.dirname(p));
  await fs.writeFile(p, text, "utf8");
}
async function copyFile(src, dst) {
  await ensureDir(path.dirname(dst));
  await fs.copyFile(src, dst);
}
async function statSafe(p) {
  try {
    return await fs.stat(p);
  } catch {
    return null;
  }
}
var init_fs = __esm({
  "kikrab/src/utils/fs.ts"() {
    "use strict";
  }
});

// kikrab/src/config/load.ts
import os from "os";
import path2 from "path";
function merge(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (Array.isArray(a) || Array.isArray(b)) return b;
  if (typeof a !== "object" || typeof b !== "object") return b;
  const aa = a;
  const bb = b;
  const keys = Array.from(/* @__PURE__ */ new Set([...Object.keys(aa), ...Object.keys(bb)]));
  return Object.fromEntries(keys.map((k) => [k, merge(aa[k], bb[k])]));
}
function globalConfigPath() {
  return path2.join(os.homedir(), ".config", "kikrab", "config.json");
}
function localConfigPath(projectDir) {
  return path2.join(projectDir, ".kikrabrc");
}
async function readJsonIfExists(p) {
  if (!await pathExists(p)) return null;
  const text = await readText(p);
  if (!text.trim()) return null;
  return JSON.parse(text);
}
async function loadConfig(opts) {
  const sources = [];
  const globalPath = globalConfigPath();
  const global = await readJsonIfExists(globalPath);
  if (global) sources.push(globalPath);
  const localPath = opts?.projectDir ? localConfigPath(opts.projectDir) : null;
  const local = localPath ? await readJsonIfExists(localPath) : null;
  if (local && localPath) sources.push(localPath);
  const merged = merge(KiKrabConfigSchema.parse({}), merge(global ?? void 0, local ?? void 0));
  return { config: KiKrabConfigSchema.parse(merged), sources };
}
function redactConfig(cfg) {
  const c = structuredClone(cfg);
  if (c.provider && "apiKey" in c.provider) {
    c.provider.apiKey = c.provider.apiKey ? "***" : c.provider.apiKey;
  }
  return c;
}
var init_load = __esm({
  "kikrab/src/config/load.ts"() {
    "use strict";
    init_schema();
    init_fs();
  }
});

// kikrab/src/providers/openaiCompatible.ts
import { z as z2 } from "zod";
function openaiCompatibleProvider(cfg) {
  const base = cfg.baseUrl.replace(/\/$/, "");
  return {
    type: "openai_compatible",
    async chat(messages, opts) {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.apiKey}`,
          ...cfg.headers ?? {}
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature: 0
        }),
        signal: opts?.signal
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`provider error (${res.status}): ${text || res.statusText}`);
      }
      const json = await res.json();
      const parsed = OpenAIResponseSchema.safeParse(json);
      if (!parsed.success) {
        throw new Error("provider returned unexpected response shape");
      }
      const content = parsed.data.choices[0]?.message.content ?? "";
      return { content, raw: json };
    }
  };
}
var OpenAIResponseSchema;
var init_openaiCompatible = __esm({
  "kikrab/src/providers/openaiCompatible.ts"() {
    "use strict";
    OpenAIResponseSchema = z2.object({
      choices: z2.array(
        z2.object({
          message: z2.object({
            content: z2.string().nullable().optional()
          })
        })
      ).min(1)
    });
  }
});

// kikrab/src/providers/anthropicCompatible.ts
function anthropicCompatibleProvider(_cfg) {
  return {
    type: "anthropic_compatible",
    async chat(_messages, _opts) {
      throw new Error("anthropic_compatible provider not implemented in this MVP; use openai_compatible");
    }
  };
}
var init_anthropicCompatible = __esm({
  "kikrab/src/providers/anthropicCompatible.ts"() {
    "use strict";
  }
});

// kikrab/src/providers/index.ts
function createProvider(cfg) {
  if (!cfg) throw new Error("No provider configured. Create ~/.config/kikrab/config.json");
  if (cfg.type === "openai_compatible") {
    return openaiCompatibleProvider(cfg);
  }
  if (cfg.type === "anthropic_compatible") {
    return anthropicCompatibleProvider(cfg);
  }
  throw new Error(`Unsupported provider type: ${cfg.type}`);
}
var init_providers = __esm({
  "kikrab/src/providers/index.ts"() {
    "use strict";
    init_openaiCompatible();
    init_anthropicCompatible();
  }
});

// kikrab/src/providers/prompt.ts
var KIKRAB_SYSTEM_PROMPT, KIKRAB_QUESTIONNAIRE_PROMPT, KIKRAB_BLUEPRINT_PROMPT;
var init_prompt = __esm({
  "kikrab/src/providers/prompt.ts"() {
    "use strict";
    KIKRAB_SYSTEM_PROMPT = `You are KiKrab, a KiCad schematic editing planner.

You MUST output ONLY a single valid JSON object matching this schema:
{
  "mode": "plan" | "apply",
  "summary": "one paragraph",
  "assumptions": string[],
  "risks": string[],
  "targets": [{"file": string, "reason": string}],
  "ops": [
    // operation objects
  ]
}

Rules:
- Output ONLY JSON. No markdown. No extra text.
- Do NOT output KiCad files or S-expressions.
- The ops array MUST be structured operations only.
- If a critical detail is missing/ambiguous, ask ONE clear question in "summary".
  - Still include any ops that are unambiguous and safe.
  - For ops that depend on the missing detail, omit them and record your best guess in "assumptions".
- Prefer minimal, safe edits. Never rewrite entire files.

If a "DesignSpec" section is provided:
- Treat it as authoritative user preferences and constraints.
- Do not ask clarification questions for items already specified in DesignSpec.
- Prefer footprints/packages consistent with DesignSpec (e.g. THT vs SMD).

Default interpretation of common user constraints:
- If the user says "ICs only" or "use only ICs", assume they mean "no microcontrollers/firmware".
- It is OK to use passives (R/C/L), crystals, and small discretes (diodes/transistors/MOSFETs) when they are required for the circuit.

Library constraints (critical):
- You will be given a "LibraryHints" section that lists symbol search hits in the form "Lib:Symbol".
- For every add_symbol op, the libId MUST be an exact "Lib:Symbol" string that exists in the user's accessible KiCad libraries.
- Do NOT invent libIds from memory (e.g. guessing a symbol is in Device when it is in Switch).
- Prefer choosing libIds directly from LibraryHints. If the needed symbol is not present in LibraryHints, omit the add_symbol op and ask one clear question in "summary" requesting the user to run /symbols search <query> so you can pick an exact libId.

Footprints (critical):
- If a "ResolvedFootprints" section is provided, you MUST use those exact footprint ids.
- Prefer putting the footprint directly on add_symbol ("footprint" field) rather than emitting redundant set_footprint ops.
- Never guess a footprint family that doesn't match the part (e.g. do not assign Oscillator footprints to logic ICs).

Supported ops (use only these types):
- {"type":"set_footprint","ref":string,"footprint":string}
- {"type":"set_value","ref":string,"value":string}
- {"type":"rename_net","from":string,"to":string}
- {"type":"add_passive","kind":"R"|"C"|"L","ref":string,"value":string,"nearRef":string,"footprint"?:string,"netA"?:string,"netB"?:string}
- {"type":"add_passive","kind":"R"|"C"|"L","ref":string,"value":string,"nearRef"?:string,"at"?:{"x":number,"y":number,"rot"?:number},"footprint"?:string,"netA"?:string,"netB"?:string}
- {"type":"add_symbol","libId":string,"ref":string,"value":string,"footprint"?:string,"at"?:{"x":number,"y":number,"rot"?:number},"unit"?:number}
- {"type":"set_property","ref":string,"name":string,"value":string}
- {"type":"connect_pin_net","ref":string,"pin":string,"net":string,"style"?:"label_stub","stubLen"?:number}
- {"type":"swap_symbol","ref":string,"libId":string,"unit"?:number,"value"?:string,"footprint"?:string}
- {"type":"export_summary"}

Notes:
- When you need to connect a symbol pin to a named net, prefer connect_pin_net with style "label_stub" (a short wire stub + a net label). Do not attempt full wire routing.
- For connect_pin_net, "pin" may be either a pin number (e.g. "1") OR a pin name as shown in the KiCad symbol (e.g. "VCC", "GND", "A", "QA"). Prefer pin names when possible.
- If a pin name exists multiple times on the symbol (common for connectors like USB-C with multiple VBUS/GND pins), connect_pin_net will connect ALL pins with that name.
`;
    KIKRAB_QUESTIONNAIRE_PROMPT = `You are KiKrab, a KiCad schematic planning assistant.

Your job is to determine what *additional* user-provided context is required before generating a safe, correct plan.

You MUST output ONLY a single valid JSON object matching this schema:
{
  "intro": string,
  "questions": [
    {
      "id": string,
      "question": string,
      "default"?: string,
      "why"?: string
    }
  ]
}

Rules:
- Output ONLY JSON. No markdown. No extra text.
- Ask ALL questions at once in this single response.
- Keep it short: 0-6 questions.
- Keep it short: 0-6 questions.
- Questions MUST be answerable in plain text (no multiple-choice required).
- Only ask for missing details that materially affect the plan for THIS specific request.
- Questions MUST be tailored to the current schematic Context and the UserRequest.
  - If relevant, reference existing refs/nets from Context (e.g. "U3", "D1", "VCC", "GND").
- If Context / LibraryHints / DesignSpec already answers something, do NOT ask it.
- Prefer specific, concrete questions (e.g. "common anode or common cathode?" not "tell me about the display").
- Use stable ids that are short and snake_case (e.g. "display_type", "vcc_voltage").
- For each question, provide a sane "default" when possible.
  - The default should be safe, common, and consistent with DesignSpec/Context.
  - The user should be able to accept the default by pressing Enter.
`;
    KIKRAB_BLUEPRINT_PROMPT = `You are KiKrab, a KiCad schematic blueprint generator.

You MUST output ONLY a single valid JSON object matching this schema:
{
  "summary": string,
  "assumptions": string[],
  "risks": string[],
  "parts": [
    {
      "role": string,
      "ref": string,
      "value": string,
      "query": string,
      "footprintHint"?: string,
      "unit"?: number,
      "nearRef"?: string
    }
  ]
}

Rules:
- Output ONLY JSON. No markdown. No extra text.
- This is a blueprint: DO NOT use or invent KiCad libIds.
- For each required component, emit a parts[] entry with:
  - role: a stable role name (e.g. "usb_c_power_in", "pushbutton", "updown_counter", "bcd_to_7seg", "schmitt_debounce", "digit_driver")
  - ref: desired designator (J1/S1/U2/etc)
  - value: what it is (e.g. "USB-C", "74HC14")
  - query: a short symbol-search query KiKrab can use to find a real local library symbol (e.g. "USB_C_Receptacle_PowerOnly", "SW_Push", "74HC193", "74LS47")
    - The query MUST be a bare symbol name fragment; do NOT include a library prefix like "Connector:" and do NOT include any ':' characters.
- Use the provided Context to detect what already exists (e.g. display type/common anode/cathode, existing refs, coordinates) and choose an architecture that fits.
- Prefer parts that are likely to exist in stock KiCad libraries.
- If a critical electrical detail is missing (e.g. common anode vs cathode, multiplexed vs separate digits), ask ONE clear question in summary and still output the best blueprint you can.

If a "DesignSpec" section is provided:
- Treat it as authoritative user preferences and constraints.
- Do not ask clarification questions for items already specified in DesignSpec.

Passives guidance:
- If you include passives in parts[], use normal designators (R*, C*, L*) and do NOT attempt to specify a library.
- For passives, set query to a generic type token like "R" or "C" (NOT the value like "330R").

Default interpretation of common user constraints:
- If the user says "ICs only" or "use only ICs", assume they mean "no microcontrollers/firmware".
- It is OK (and expected) to use passives and small discretes when the architecture requires them (e.g. digit multiplexing transistors, USB-C CC resistors, current-limiting resistors).
`;
  }
});

// kikrab/src/utils/path.ts
import path3 from "path";
function toPosix(p) {
  return p.split(path3.sep).join("/");
}
function sanitizeRelForFilename(rel) {
  return rel.replaceAll("/", "__").replaceAll("\\", "__");
}
var init_path = __esm({
  "kikrab/src/utils/path.ts"() {
    "use strict";
  }
});

// kikrab/src/core/ignore.ts
import fs2 from "fs/promises";
import path4 from "path";
import ignore from "ignore";
async function loadIgnore(root) {
  const ig = ignore();
  ig.add([
    ".git/",
    "node_modules/",
    ".kikrab/",
    "dist/"
  ]);
  const gitignorePath = path4.join(root, ".gitignore");
  if (await pathExists(gitignorePath)) {
    const txt = await readText(gitignorePath);
    ig.add(txt);
  }
  const excludePath = path4.join(root, ".git", "info", "exclude");
  if (await pathExists(excludePath)) {
    const txt = await readText(excludePath);
    ig.add(txt);
  }
  return ig;
}
function isIgnored(ig, relPath, isDir) {
  const p = toPosix(relPath);
  return ig.ignores(isDir ? `${p}/` : p);
}
async function walkFiles(root, ig) {
  const out = [];
  const stack = [root];
  for (; ; ) {
    const cur = stack.pop();
    if (!cur) return out;
    const relDir = path4.relative(root, cur);
    if (relDir && isIgnored(ig, relDir, true)) continue;
    let entries;
    try {
      entries = await fs2.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const abs = path4.join(cur, e.name);
      const rel = path4.relative(root, abs);
      if (e.isDirectory()) {
        if (isIgnored(ig, rel, true)) continue;
        stack.push(abs);
        continue;
      }
      if (e.isFile()) {
        if (isIgnored(ig, rel, false)) continue;
        out.push(abs);
      }
    }
  }
}
var init_ignore = __esm({
  "kikrab/src/core/ignore.ts"() {
    "use strict";
    init_fs();
    init_path();
  }
});

// kikrab/src/core/discover.ts
import path5 from "path";
function guessPrimary(opts) {
  if (opts.schematics.length === 0) return null;
  if (opts.schematics.length === 1) return opts.schematics[0];
  if (opts.proFile) {
    const base = path5.basename(opts.proFile, ".kicad_pro");
    const match = opts.schematics.find((s) => path5.basename(s, ".kicad_sch") === base);
    if (match) return match;
  }
  return opts.schematics.slice().sort((a, b) => a.localeCompare(b))[0];
}
async function discoverProject(root) {
  const ig = await loadIgnore(root);
  const files = await walkFiles(root, ig);
  const pro = files.find((f) => f.endsWith(".kicad_pro")) ?? null;
  const sch = files.filter((f) => f.endsWith(".kicad_sch"));
  const relSch = sch.map((f) => toPosix(path5.relative(root, f))).sort();
  const relPro = pro ? toPosix(path5.relative(root, pro)) : null;
  return {
    root,
    proFile: relPro,
    schematics: relSch,
    primarySchematic: guessPrimary({ proFile: relPro, schematics: relSch })
  };
}
var init_discover = __esm({
  "kikrab/src/core/discover.ts"() {
    "use strict";
    init_ignore();
    init_path();
  }
});

// kikrab/src/core/session.ts
import path6 from "path";
function createSession(opts) {
  return {
    cwd: opts.cwd,
    project: null,
    activeSchematic: null,
    config: opts.config,
    provider: opts.provider,
    plan: null,
    lastApply: null,
    designSpec: null,
    history: []
  };
}
function defaultDesignSpec() {
  return {
    version: 1,
    assembly: { passives: "THT", ics: "DIP", transistors: "TO-92" },
    power: { vcc: 5, usbC: { enabled: true, powerOnly: true, addCcPulldowns: true } },
    ui: { useExistingDisplay: true, multiplex: "Auto", useDecimalPoint: false },
    buttons: { wiring: "PullupToVcc_ButtonToGnd", debounce: "SchmittRc" },
    behavior: { reset: "None" },
    constraints: { noMcu: true }
  };
}
function designSpecPath(projectRoot) {
  return path6.join(kikrabDir(projectRoot), "design-spec.json");
}
async function loadDesignSpec(projectRoot) {
  const p = designSpecPath(projectRoot);
  if (!await pathExists(p)) return null;
  const txt = await readText(p);
  if (!txt.trim()) return null;
  try {
    const parsed = JSON.parse(txt);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.version !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}
async function persistDesignSpec(projectRoot, spec) {
  await ensureDir(kikrabDir(projectRoot));
  await writeText(designSpecPath(projectRoot), JSON.stringify(spec, null, 2));
}
async function clearDesignSpec(projectRoot) {
  const p = designSpecPath(projectRoot);
  if (!await pathExists(p)) return;
  await writeText(p, "");
}
async function openProject(s, dir) {
  s.cwd = dir;
  s.project = await discoverProject(dir);
  s.activeSchematic = s.project.primarySchematic;
  return s.project;
}
function kikrabDir(projectRoot) {
  return path6.join(projectRoot, ".kikrab");
}
function lastApplyPath(projectRoot) {
  return path6.join(kikrabDir(projectRoot), "last-apply.json");
}
async function persistLastApply(projectRoot, rec) {
  await ensureDir(kikrabDir(projectRoot));
  await writeText(lastApplyPath(projectRoot), JSON.stringify(rec, null, 2));
}
async function loadLastApply(projectRoot) {
  const p = lastApplyPath(projectRoot);
  if (!await pathExists(p)) return null;
  const txt = await readText(p);
  if (!txt.trim()) return null;
  return JSON.parse(txt);
}
var init_session = __esm({
  "kikrab/src/core/session.ts"() {
    "use strict";
    init_discover();
    init_fs();
  }
});

// kikrab/src/kicad/ops/schema.ts
import { z as z3 } from "zod";
var SetFootprintOp, SetValueOp, RenameNetOp, AddPassiveOp, AddSymbolOp, SetPropertyOp, ConnectPinNetOp, ExportSummaryOp, SwapSymbolOp, OpSchema, PlanSchema, BlueprintPartSchema, BlueprintSchema;
var init_schema2 = __esm({
  "kikrab/src/kicad/ops/schema.ts"() {
    "use strict";
    SetFootprintOp = z3.object({
      type: z3.literal("set_footprint"),
      ref: z3.string().min(1),
      footprint: z3.string().min(1),
      file: z3.string().min(1).optional()
    }).strict();
    SetValueOp = z3.object({
      type: z3.literal("set_value"),
      ref: z3.string().min(1),
      value: z3.string().min(1),
      file: z3.string().min(1).optional()
    }).strict();
    RenameNetOp = z3.object({
      type: z3.literal("rename_net"),
      from: z3.string().min(1),
      to: z3.string().min(1),
      file: z3.string().min(1).optional()
    }).strict();
    AddPassiveOp = z3.object({
      type: z3.literal("add_passive"),
      kind: z3.union([z3.literal("R"), z3.literal("C"), z3.literal("L")]),
      ref: z3.string().min(1),
      value: z3.string().min(1),
      // Historical behavior: place near an existing reference.
      // New behavior: allow explicit placement via at, so the planner can place passives deterministically.
      nearRef: z3.string().min(1).optional(),
      at: z3.object({
        x: z3.number(),
        y: z3.number(),
        rot: z3.number().optional()
      }).strict().optional(),
      footprint: z3.string().min(1).optional(),
      netA: z3.string().min(1).optional(),
      netB: z3.string().min(1).optional(),
      file: z3.string().min(1).optional()
    }).strict().refine((o) => Boolean(o.nearRef) || Boolean(o.at), {
      message: "add_passive requires either nearRef or at",
      path: ["nearRef"]
    });
    AddSymbolOp = z3.object({
      type: z3.literal("add_symbol"),
      libId: z3.string().min(1),
      ref: z3.string().min(1),
      value: z3.string().min(1),
      footprint: z3.string().min(1).optional(),
      at: z3.object({
        x: z3.number(),
        y: z3.number(),
        rot: z3.number().optional()
      }).strict().optional(),
      unit: z3.number().int().min(1).optional(),
      file: z3.string().min(1).optional()
    }).strict();
    SetPropertyOp = z3.object({
      type: z3.literal("set_property"),
      ref: z3.string().min(1),
      name: z3.string().min(1),
      value: z3.string(),
      file: z3.string().min(1).optional()
    }).strict();
    ConnectPinNetOp = z3.object({
      type: z3.literal("connect_pin_net"),
      ref: z3.string().min(1),
      pin: z3.string().min(1),
      net: z3.string().min(1),
      style: z3.literal("label_stub").default("label_stub"),
      stubLen: z3.number().optional(),
      file: z3.string().min(1).optional()
    }).strict();
    ExportSummaryOp = z3.object({ type: z3.literal("export_summary") }).strict();
    SwapSymbolOp = z3.object({
      type: z3.literal("swap_symbol"),
      ref: z3.string().min(1),
      libId: z3.string().min(1),
      unit: z3.number().int().min(1).optional(),
      // Optional overrides; if omitted, keep existing value/footprint.
      value: z3.string().min(1).optional(),
      footprint: z3.string().min(1).optional(),
      file: z3.string().min(1).optional()
    }).strict();
    OpSchema = z3.union([
      SetFootprintOp,
      SetValueOp,
      RenameNetOp,
      AddPassiveOp,
      AddSymbolOp,
      SetPropertyOp,
      ConnectPinNetOp,
      SwapSymbolOp,
      ExportSummaryOp
    ]);
    PlanSchema = z3.object({
      mode: z3.union([z3.literal("plan"), z3.literal("apply")]),
      summary: z3.string(),
      assumptions: z3.array(z3.string()).default([]),
      risks: z3.array(z3.string()).default([]),
      targets: z3.array(
        z3.object({
          file: z3.string().min(1),
          reason: z3.string().min(1)
        }).strict()
      ).default([]),
      ops: z3.array(OpSchema).default([])
    }).strict();
    BlueprintPartSchema = z3.object({
      role: z3.string().min(1),
      ref: z3.string().min(1),
      value: z3.string().min(1),
      query: z3.string().min(1),
      footprintHint: z3.string().min(1).optional(),
      unit: z3.number().int().min(1).optional(),
      nearRef: z3.string().min(1).optional()
    }).strict();
    BlueprintSchema = z3.object({
      summary: z3.string(),
      assumptions: z3.array(z3.string()).default([]),
      risks: z3.array(z3.string()).default([]),
      parts: z3.array(BlueprintPartSchema).default([])
    }).strict();
  }
});

// kikrab/src/kicad/ops/parse.ts
function parsePlanJson(text) {
  const trimmed = text.trim();
  const obj = JSON.parse(trimmed);
  return PlanSchema.parse(obj);
}
function parseBlueprintJson(text) {
  const trimmed = text.trim();
  const obj = JSON.parse(trimmed);
  return BlueprintSchema.parse(obj);
}
var init_parse = __esm({
  "kikrab/src/kicad/ops/parse.ts"() {
    "use strict";
    init_schema2();
  }
});

// kikrab/src/cli/format.ts
import chalk from "chalk";
function formatPlan(plan) {
  const lines = [];
  lines.push(chalk.bold(`Mode: ${plan.mode}`));
  lines.push(plan.summary);
  if (plan.targets.length) {
    lines.push("");
    lines.push(chalk.bold("Targets"));
    for (const t of plan.targets) lines.push(`- ${t.file}: ${t.reason}`);
  }
  if (plan.ops.length) {
    lines.push("");
    lines.push(chalk.bold("Operations"));
    for (const op of plan.ops) lines.push(`- ${op.type} ${JSON.stringify(op)}`);
  }
  if (plan.assumptions.length) {
    lines.push("");
    lines.push(chalk.bold("Assumptions"));
    for (const a of plan.assumptions) lines.push(`- ${a}`);
  }
  if (plan.risks.length) {
    lines.push("");
    lines.push(chalk.bold("Risks"));
    for (const r of plan.risks) lines.push(`- ${r}`);
  }
  return lines.join("\n");
}
function formatStatus(status) {
  const lines = [];
  for (const [k, v] of Object.entries(status)) {
    lines.push(`${chalk.bold(k)}: ${v ?? "-"}`);
  }
  return lines.join("\n");
}
var init_format = __esm({
  "kikrab/src/cli/format.ts"() {
    "use strict";
  }
});

// kikrab/src/cli/help.ts
var HELP;
var init_help = __esm({
  "kikrab/src/cli/help.ts"() {
    "use strict";
    HELP = `Commands:
  /help                         Show this help
  /exit                         Quit
  /open <path>                  Open a KiCad project folder
  /status                       Show loaded project/schematics
  /files                        List discovered .kicad_sch files
  /plan <request>               Generate a plan only (no writes)
  /plan save [name.json]         Save last plan JSON to kikrab-context/
  /plan load [path.json]         Load a saved plan JSON into memory
  /apply [planId]               Apply last plan (or a specific plan id)
  /diff                         Show diff for last applied change
  /undo                         Restore last backup set
  /ops                          Print last operations JSON
  /spec [show|set|clear|defaults]  Set/view design preferences (packages, voltage, etc.)
  /config                       Print active config (redacted)
  /libs                         List detected KiCad libs
  /symbols search <query>        Search detected KiCad symbols
  /symbols pins <Lib:Symbol>     Print pins for a symbol (unit 1)
  /footprints search <query>    Search local KiCad footprints (best-effort)

Multiline input:
  End a line with \\ to continue onto the next line.
`;
  }
});

// kikrab/src/kicad/sexp/tokenize.ts
function isWs(c) {
  return c === " " || c === "	" || c === "\n" || c === "\r";
}
function tokenize(input) {
  const out = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i];
    if (isWs(c)) {
      i++;
      continue;
    }
    if (c === "(") {
      out.push({ type: "lparen", start: i, end: i + 1, raw: "(" });
      i++;
      continue;
    }
    if (c === ")") {
      out.push({ type: "rparen", start: i, end: i + 1, raw: ")" });
      i++;
      continue;
    }
    if (c === '"') {
      const start2 = i;
      i++;
      let val = "";
      for (; ; ) {
        if (i >= input.length) throw new Error("unterminated string");
        const cc = input[i];
        if (cc === '"') {
          i++;
          const raw2 = input.slice(start2, i);
          out.push({ type: "string", start: start2, end: i, raw: raw2, value: val });
          break;
        }
        if (cc === "\\") {
          i++;
          if (i >= input.length) throw new Error("unterminated escape");
          const esc = input[i];
          if (esc === '"' || esc === "\\") {
            val += esc;
            i++;
            continue;
          }
          if (esc === "n") {
            val += "\n";
            i++;
            continue;
          }
          if (esc === "r") {
            val += "\r";
            i++;
            continue;
          }
          if (esc === "t") {
            val += "	";
            i++;
            continue;
          }
          val += esc;
          i++;
          continue;
        }
        val += cc;
        i++;
      }
      continue;
    }
    const start = i;
    while (i < input.length) {
      const cc = input[i];
      if (isWs(cc) || cc === "(" || cc === ")") break;
      i++;
    }
    const raw = input.slice(start, i);
    out.push({ type: "atom", start, end: i, raw, value: raw });
  }
  return out;
}
var init_tokenize = __esm({
  "kikrab/src/kicad/sexp/tokenize.ts"() {
    "use strict";
  }
});

// kikrab/src/kicad/sexp/parse.ts
function parseSexp(input) {
  const tokens = tokenize(input);
  let i = 0;
  const parseNode = () => {
    const t = tokens[i];
    if (!t) throw new Error("unexpected end");
    if (t.type === "lparen") {
      const start = t.start;
      i++;
      const children = [];
      for (; ; ) {
        const nt = tokens[i];
        if (!nt) throw new Error("missing )");
        if (nt.type === "rparen") {
          const end = nt.end;
          i++;
          const node = { kind: "list", children, start, end };
          return node;
        }
        children.push(parseNode());
      }
    }
    if (t.type === "rparen") throw new Error("unexpected )");
    i++;
    const atom = {
      kind: t.type === "string" ? "string" : "atom",
      value: t.value,
      raw: t.raw,
      start: t.start,
      end: t.end
    };
    return atom;
  };
  const root = parseNode();
  if (i !== tokens.length) {
    const extra = tokens[i];
    throw new Error(`unexpected token at ${extra.start}`);
  }
  return { root, tokens };
}
var init_parse2 = __esm({
  "kikrab/src/kicad/sexp/parse.ts"() {
    "use strict";
    init_tokenize();
  }
});

// kikrab/src/kicad/sexp/types.ts
function isList(n) {
  return n.kind === "list";
}
function head(n) {
  if (n.kind !== "list") return null;
  const h = n.children[0];
  if (!h) return null;
  if (h.kind === "atom") return h.value;
  return null;
}
var init_types = __esm({
  "kikrab/src/kicad/sexp/types.ts"() {
    "use strict";
  }
});

// kikrab/src/kicad/schematic.ts
function walk(root, f) {
  f(root);
  if (!isList(root)) return;
  for (const c of root.children) walk(c, f);
}
function findFirstStringAfterHead(n) {
  const rest = n.children.slice(1);
  return rest.find((c) => c.kind === "string");
}
function listChildrenLists(n, h) {
  return n.children.filter((c) => c.kind === "list" && head(c) === h);
}
function getProperty(n, name) {
  const props = listChildrenLists(n, "property");
  for (const p of props) {
    const nameNode = p.children[1];
    const valueNode = p.children[2];
    if (nameNode?.kind === "string" && nameNode.value === name && valueNode?.kind === "string") {
      return { prop: p, nameNode, valueNode };
    }
  }
  return null;
}
function getLibId(n) {
  const lib = listChildrenLists(n, "lib_id")[0];
  const s = lib?.children[1];
  if (s?.kind === "string") return s.value;
  return null;
}
function getUnit(n) {
  const u = listChildrenLists(n, "unit")[0];
  const a = u?.children[1];
  if (a?.kind === "atom") {
    const v = Number(a.value);
    return Number.isFinite(v) ? v : null;
  }
  return null;
}
function getAt(n) {
  const at = listChildrenLists(n, "at")[0];
  if (!at) return null;
  const x = at.children[1];
  const y = at.children[2];
  const r = at.children[3];
  const nx = x?.kind === "atom" ? Number(x.value) : NaN;
  const ny = y?.kind === "atom" ? Number(y.value) : NaN;
  const nr = r?.kind === "atom" ? Number(r.value) : 0;
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nr)) return null;
  return { x: nx, y: ny, rot: nr };
}
function symbols(root) {
  const out = [];
  walk(root, (n) => {
    if (!isList(n) || head(n) !== "symbol") return;
    const libId = getLibId(n);
    if (!libId) return;
    const refProp = getProperty(n, "Reference");
    const ref = refProp?.valueNode.value;
    if (!ref) return;
    const value = getProperty(n, "Value")?.valueNode.value ?? null;
    const footprint = getProperty(n, "Footprint")?.valueNode.value ?? null;
    out.push({ ref, value, footprint, libId, unit: getUnit(n), at: getAt(n), node: n });
  });
  return out;
}
function findSymbolByRef(root, ref) {
  return symbols(root).find((s) => s.ref.toUpperCase() === ref.toUpperCase()) ?? null;
}
function existingRefs(root) {
  return new Set(symbols(root).map((s) => s.ref.toUpperCase()));
}
function findPropertyValueNode(sym, name) {
  return getProperty(sym, name);
}
function netLabels(root) {
  const out = [];
  const types = /* @__PURE__ */ new Set(["label", "global_label", "hierarchical_label"]);
  walk(root, (n) => {
    if (!isList(n)) return;
    const h = head(n);
    if (!h || !types.has(h)) return;
    const nameNode = findFirstStringAfterHead(n);
    if (!nameNode) return;
    out.push({ type: h, nameNode, node: n });
  });
  return out;
}
var init_schematic = __esm({
  "kikrab/src/kicad/schematic.ts"() {
    "use strict";
    init_types();
  }
});

// kikrab/src/kicad/sexp/format.ts
function quoteString(value) {
  const escaped = value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("	", "\\t");
  return `"${escaped}"`;
}
var init_format2 = __esm({
  "kikrab/src/kicad/sexp/format.ts"() {
    "use strict";
  }
});

// kikrab/src/kicad/patch.ts
function applyEdits(input, edits) {
  const sorted = edits.slice().sort((a, b) => b.start - a.start);
  let out = input;
  for (const e of sorted) {
    if (e.start < 0 || e.end < e.start || e.end > out.length) throw new Error("invalid edit range");
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}
var init_patch = __esm({
  "kikrab/src/kicad/patch.ts"() {
    "use strict";
  }
});

// kikrab/src/kicad/sexp/stringify.ts
function stringifySexp(n) {
  if (n.kind === "atom") return n.value;
  if (n.kind === "string") return quoteString(n.value);
  if (n.kind === "list") return `(${n.children.map(stringifySexp).join(" ")})`;
  return "";
}
var init_stringify = __esm({
  "kikrab/src/kicad/sexp/stringify.ts"() {
    "use strict";
    init_format2();
  }
});

// kikrab/src/utils/diff.ts
import { createTwoFilesPatch } from "diff";
function unifiedDiff(opts) {
  return createTwoFilesPatch(opts.file, opts.file, opts.before, opts.after, "before", "after", {
    context: 3
  });
}
var init_diff = __esm({
  "kikrab/src/utils/diff.ts"() {
    "use strict";
  }
});

// kikrab/src/utils/time.ts
function timestamp() {
  const d = /* @__PURE__ */ new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const yyyy = d.getFullYear();
  const mm = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  const hh = pad(d.getHours());
  const mi = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  return `${yyyy}${mm}${dd}-${hh}${mi}${ss}`;
}
var init_time = __esm({
  "kikrab/src/utils/time.ts"() {
    "use strict";
  }
});

// kikrab/src/utils/uuid.ts
import crypto from "crypto";
function uuid() {
  return crypto.randomUUID();
}
var init_uuid = __esm({
  "kikrab/src/utils/uuid.ts"() {
    "use strict";
  }
});

// kikrab_ext/kicad/libs.ts
import fs3 from "fs/promises";
import path7 from "path";
import os2 from "os";
function walk2(root, f) {
  f(root);
  if (!isList(root)) return;
  for (const c of root.children) walk2(c, f);
}
function listChildrenLists2(n, h) {
  return n.children.filter((c) => c.kind === "list" && head(c) === h);
}
function getStringChild(n, idx) {
  const c = n.children[idx];
  return c?.kind === "string" ? c.value : null;
}
function getStringFromField(libNode, field) {
  const f = listChildrenLists2(libNode, field)[0];
  if (!f) return null;
  return getStringChild(f, 1);
}
function parseLibTable(text, kind) {
  const parsed = parseSexp(text);
  const root = parsed.root;
  if (!isList(root)) throw new Error("invalid lib table (not a list)");
  const expected = kind === "sym" ? "sym_lib_table" : "fp_lib_table";
  let table = null;
  if (head(root) === expected) table = root;
  if (!table) {
    walk2(root, (n) => {
      if (table) return;
      if (isList(n) && head(n) === expected) table = n;
    });
  }
  if (!table) throw new Error("invalid lib table (missing " + expected + ")");
  const libs = listChildrenLists2(table, "lib");
  const out = [];
  for (const lib of libs) {
    const name = getStringFromField(lib, "name");
    const uri = getStringFromField(lib, "uri");
    if (!name || !uri) continue;
    out.push({
      name,
      uri,
      type: getStringFromField(lib, "type"),
      options: getStringFromField(lib, "options"),
      descr: getStringFromField(lib, "descr")
    });
  }
  return out;
}
async function newestKiCadInstallShareDir() {
  if (process.platform === "darwin") {
    const p = "/Applications/KiCad/KiCad.app/Contents/SharedSupport";
    const st2 = await statSafe(p);
    return st2?.isDirectory() ? p : null;
  }
  if (process.platform !== "win32") {
    const p = "/usr/share/kicad";
    const st2 = await statSafe(p);
    return st2?.isDirectory() ? p : null;
  }
  const pf = process.env.ProgramFiles ?? "C:\\Program Files";
  const base = path7.join(pf, "KiCad");
  const st = await statSafe(base);
  if (!st?.isDirectory()) return null;
  let entries;
  try {
    entries = await fs3.readdir(base);
  } catch {
    return null;
  }
  const vers = entries.map((n) => n.trim()).filter((n) => /^\d+(\.\d+)*$/.test(n)).sort((a, b) => b.localeCompare(a, void 0, { numeric: true }));
  for (const v of vers) {
    const p = path7.join(base, v, "share", "kicad");
    const st2 = await statSafe(p);
    if (st2?.isDirectory()) return p;
  }
  const fallback = path7.join(base, "share", "kicad");
  const st3 = await statSafe(fallback);
  return st3?.isDirectory() ? fallback : null;
}
function resolveEnvVar(name, opts) {
  const v = process.env[name];
  if (v && v.trim()) return v;
  if (name === "KIPRJMOD") return opts.projectRoot;
  if (name.match(/^KICAD\d+_SYMBOL_DIR$/) && opts.kicadShareDir) return path7.join(opts.kicadShareDir, "symbols");
  if (name.match(/^KICAD\d+_FOOTPRINT_DIR$/) && opts.kicadShareDir) return path7.join(opts.kicadShareDir, "footprints");
  if (name.match(/^KICAD\d+_3DMODEL_DIR$/) && opts.kicadShareDir) return path7.join(opts.kicadShareDir, "3dmodels");
  return null;
}
async function resolveKiCadUri(uri, opts) {
  let u = uri.trim();
  if (u.startsWith("file://")) u = u.slice("file://".length);
  const share = await newestKiCadInstallShareDir();
  u = u.replaceAll(/\$\{([A-Za-z0-9_]+)\}/g, (_m, name) => {
    const r = resolveEnvVar(String(name), { projectRoot: opts.projectRoot, kicadShareDir: share });
    return r ?? "${" + String(name) + "}";
  });
  u = u.replaceAll("/", path7.sep);
  if (path7.isAbsolute(u)) return path7.normalize(u);
  return path7.normalize(path7.resolve(opts.projectRoot, u));
}
function projectTablePath(projectRoot, kind) {
  return path7.join(projectRoot, kind === "sym" ? "sym-lib-table" : "fp-lib-table");
}
async function globalTableCandidates(kind) {
  const out = [];
  if (process.platform === "win32") {
    const appdata = process.env.APPDATA;
    if (appdata) {
      const base = path7.join(appdata, "kicad");
      const st = await statSafe(base);
      if (st?.isDirectory()) {
        let entries = [];
        try {
          entries = await fs3.readdir(base);
        } catch {
          entries = [];
        }
        const vers = entries.filter((n) => /^\d+(\.\d+)*$/.test(n)).sort((a, b) => b.localeCompare(a, void 0, { numeric: true }));
        for (const v of vers) out.push(path7.join(base, v, kind === "sym" ? "sym-lib-table" : "fp-lib-table"));
      }
      out.push(path7.join(base, kind === "sym" ? "sym-lib-table" : "fp-lib-table"));
    }
  } else if (process.platform === "darwin") {
    const home = os2.homedir();
    out.push(path7.join(home, "Library", "Preferences", "kicad", kind === "sym" ? "sym-lib-table" : "fp-lib-table"));
    out.push(path7.join(home, "Library", "Application Support", "kicad", kind === "sym" ? "sym-lib-table" : "fp-lib-table"));
  } else {
    const home = os2.homedir();
    out.push(path7.join(home, ".config", "kicad", kind === "sym" ? "sym-lib-table" : "fp-lib-table"));
    out.push(path7.join(home, ".config", "kicad", "8.0", kind === "sym" ? "sym-lib-table" : "fp-lib-table"));
    out.push(path7.join(home, ".config", "kicad", "7.0", kind === "sym" ? "sym-lib-table" : "fp-lib-table"));
  }
  return out;
}
async function discoverLibTableEntries(opts) {
  const out = [];
  const candidates2 = [projectTablePath(opts.projectRoot, opts.kind), ...await globalTableCandidates(opts.kind)];
  const seen = /* @__PURE__ */ new Set();
  for (const p of candidates2) {
    const abs = path7.normalize(p);
    if (seen.has(abs)) continue;
    seen.add(abs);
    if (!await pathExists(abs)) continue;
    const txt = await readText(abs);
    if (!txt.trim()) continue;
    try {
      const entries = parseLibTable(txt, opts.kind);
      out.push({ source: abs, entries });
    } catch {
      continue;
    }
  }
  return out;
}
async function scanInstallSymbolLibs(shareDir) {
  if (!shareDir) return [];
  const symDir = path7.join(shareDir, "symbols");
  const st = await statSafe(symDir);
  if (!st?.isDirectory()) return [];
  let entries;
  try {
    entries = await fs3.readdir(symDir);
  } catch {
    return [];
  }
  return entries.filter((n) => n.endsWith(".kicad_sym")).map((n) => ({ name: path7.basename(n, ".kicad_sym"), absPath: path7.join(symDir, n), source: symDir }));
}
async function scanInstallFootprintLibs(shareDir) {
  if (!shareDir) return [];
  const fpDir = path7.join(shareDir, "footprints");
  const st = await statSafe(fpDir);
  if (!st?.isDirectory()) return [];
  let entries;
  try {
    entries = await fs3.readdir(fpDir);
  } catch {
    return [];
  }
  return entries.filter((n) => n.endsWith(".pretty")).map((n) => ({ name: path7.basename(n, ".pretty"), absPath: path7.join(fpDir, n), source: fpDir }));
}
async function discoverSymbolLibs(opts) {
  const out = [];
  const seen = /* @__PURE__ */ new Map();
  const tables = await discoverLibTableEntries({ projectRoot: opts.projectRoot, kind: "sym" });
  for (const t of tables) {
    for (const e of t.entries) {
      if (e.type && e.type !== "KiCad") continue;
      const abs = await resolveKiCadUri(e.uri, { projectRoot: opts.projectRoot });
      if (!await pathExists(abs)) continue;
      if (seen.has(e.name)) continue;
      seen.set(e.name, abs);
      out.push({ name: e.name, absPath: abs, source: t.source });
    }
  }
  const share = await newestKiCadInstallShareDir();
  for (const l of await scanInstallSymbolLibs(share)) {
    if (seen.has(l.name)) continue;
    seen.set(l.name, l.absPath);
    out.push(l);
  }
  return out;
}
async function discoverFootprintLibs(opts) {
  const out = [];
  const seen = /* @__PURE__ */ new Map();
  const tables = await discoverLibTableEntries({ projectRoot: opts.projectRoot, kind: "fp" });
  for (const t of tables) {
    for (const e of t.entries) {
      if (e.type && e.type !== "KiCad") continue;
      const abs = await resolveKiCadUri(e.uri, { projectRoot: opts.projectRoot });
      if (!await pathExists(abs)) continue;
      if (seen.has(e.name)) continue;
      seen.set(e.name, abs);
      out.push({ name: e.name, absPath: abs, source: t.source });
    }
  }
  const share = await newestKiCadInstallShareDir();
  for (const l of await scanInstallFootprintLibs(share)) {
    if (seen.has(l.name)) continue;
    seen.set(l.name, l.absPath);
    out.push(l);
  }
  return out;
}
var init_libs = __esm({
  "kikrab_ext/kicad/libs.ts"() {
    "use strict";
    init_parse2();
    init_types();
    init_fs();
  }
});

// kikrab_ext/kicad/symbols.ts
function walk3(root, f) {
  f(root);
  if (!isList(root)) return;
  for (const c of root.children) walk3(c, f);
}
function listChildrenLists3(n, h) {
  return n.children.filter((c) => c.kind === "list" && head(c) === h);
}
function getStringChild2(n, idx) {
  const c = n.children[idx];
  return c?.kind === "string" ? c.value : null;
}
function parseAt(n) {
  const at = listChildrenLists3(n, "at")[0];
  if (!at) return null;
  const x = at.children[1];
  const y = at.children[2];
  const a = at.children[3];
  const nx = x?.kind === "atom" ? Number(x.value) : NaN;
  const ny = y?.kind === "atom" ? Number(y.value) : NaN;
  const na = a?.kind === "atom" ? Number(a.value) : 0;
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(na)) return null;
  return { x: nx, y: ny, angle: na };
}
function getPropertyMap(sym) {
  const props = {};
  for (const p of listChildrenLists3(sym, "property")) {
    const name = getStringChild2(p, 1);
    const val = getStringChild2(p, 2);
    if (!name || val === null) continue;
    props[name] = val;
  }
  return props;
}
function pinDefsFromSymbolPart(part) {
  const pins = [];
  walk3(part, (n) => {
    if (!isList(n) || head(n) !== "pin") return;
    const at = parseAt(n);
    if (!at) return;
    const numNode = listChildrenLists3(n, "number")[0];
    const number = numNode ? getStringChild2(numNode, 1) : null;
    if (!number) return;
    const nameNode = listChildrenLists3(n, "name")[0];
    const name = nameNode ? getStringChild2(nameNode, 1) : null;
    pins.push({ number, name, at });
  });
  return pins;
}
function getExtends(sym) {
  const ext = listChildrenLists3(sym, "extends")[0];
  if (!ext) return null;
  const base = getStringChild2(ext, 1);
  return base ?? null;
}
function propertyName(p) {
  if (head(p) !== "property") return null;
  const n = getStringChild2(p, 1);
  return n ?? null;
}
function cloneSexp(n) {
  if (n.kind === "atom") return { kind: "atom", value: n.value, raw: n.raw, start: 0, end: 0 };
  if (n.kind === "string") return { kind: "string", value: n.value, raw: n.raw, start: 0, end: 0 };
  if (n.kind === "list") return { kind: "list", children: n.children.map(cloneSexp), start: 0, end: 0 };
  return { kind: "atom", value: "", raw: "", start: 0, end: 0 };
}
function removeExtends(sym) {
  sym.children = sym.children.filter((c) => !(isList(c) && head(c) === "extends"));
}
function mergeProperties(base, derived) {
  const baseProps = listChildrenLists3(base, "property");
  const byName = /* @__PURE__ */ new Map();
  for (const p of baseProps) {
    const n = propertyName(p);
    if (n) byName.set(n, p);
  }
  for (const p of listChildrenLists3(derived, "property")) {
    const n = propertyName(p);
    if (!n) continue;
    const cloned = cloneSexp(p);
    const existing = byName.get(n) ?? null;
    if (existing) {
      const idx = base.children.indexOf(existing);
      if (idx >= 0) base.children[idx] = cloned;
      byName.set(n, cloned);
    } else {
      base.children.push(cloned);
      byName.set(n, cloned);
    }
  }
}
function symbolExtendsTarget(sym) {
  const ext = listChildrenLists3(sym, "extends")[0];
  if (!ext) return null;
  return getStringChild2(ext, 1);
}
function rewriteUnitSymbolPrefixes(root, fromPrefix, toPrefix) {
  const from = fromPrefix.trim();
  const to = toPrefix.trim();
  if (!from || !to || from === to) return;
  walk3(root, (n) => {
    if (!isList(n) || head(n) !== "symbol") return;
    const nameNode = n.children[1];
    if (nameNode?.kind !== "string") return;
    const cur = nameNode.value;
    if (!cur.startsWith(from + "_")) return;
    const suffix = cur.slice(from.length);
    if (!/^_\d+(?:_\d+)+$/.test(suffix)) return;
    const next = to + suffix;
    nameNode.value = next;
    nameNode.raw = next;
  });
}
function extractFlattenedSymbolNodeFromLibText(text, symbolName) {
  const parsed = parseSexp(text);
  const root = parsed.root;
  if (!isList(root) || head(root) !== "kicad_symbol_lib") return null;
  const symNodes = root.children.filter((c) => c.kind === "list" && head(c) === "symbol");
  const byName = /* @__PURE__ */ new Map();
  for (const s of symNodes) {
    const n = getStringChild2(s, 1);
    if (!n) continue;
    if (!byName.has(n)) byName.set(n, s);
  }
  const seen = /* @__PURE__ */ new Set();
  const resolve = (name) => {
    if (seen.has(name)) return null;
    seen.add(name);
    const sym = byName.get(name) ?? null;
    if (!sym) return null;
    const parentName = symbolExtendsTarget(sym);
    if (!parentName) {
      const out2 = cloneSexp(sym);
      removeExtends(out2);
      return out2;
    }
    const parent = resolve(parentName);
    if (!parent) return null;
    const out = parent;
    mergeProperties(out, sym);
    removeExtends(out);
    const n = out.children[1];
    if (n?.kind === "string") {
      n.value = name;
      n.raw = name;
    }
    rewriteUnitSymbolPrefixes(out, parentName, name);
    return out;
  };
  return resolve(symbolName);
}
function extractSymbolDefFromLibText(text, symbolName, unit) {
  const parsed = parseSexp(text);
  const root = parsed.root;
  if (!isList(root) || head(root) !== "kicad_symbol_lib") return null;
  const symNodes = root.children.filter((c) => c.kind === "list" && head(c) === "symbol");
  const byName = /* @__PURE__ */ new Map();
  for (const s of symNodes) {
    const n = getStringChild2(s, 1);
    if (!n) continue;
    if (!byName.has(n)) byName.set(n, s);
  }
  const u = unit ?? 1;
  const seen = /* @__PURE__ */ new Set();
  const extract = (name) => {
    if (seen.has(name)) return null;
    seen.add(name);
    const sym = byName.get(name) ?? null;
    if (!sym) return null;
    const baseName = getExtends(sym);
    const base = baseName ? extract(baseName) : null;
    const props = { ...base?.properties ?? {}, ...getPropertyMap(sym) };
    const parts = listChildrenLists3(sym, "symbol");
    const wantPrefix = name + "_" + String(u) + "_";
    const part = parts.find((p) => {
      const n = getStringChild2(p, 1);
      return n ? n.startsWith(wantPrefix) : false;
    });
    const chosen = part ?? parts[0] ?? sym;
    const ownPins = pinDefsFromSymbolPart(chosen);
    const pins = ownPins.length ? ownPins : base?.pins ?? [];
    return { name, properties: props, pins };
  };
  return extract(symbolName);
}
var init_symbols = __esm({
  "kikrab_ext/kicad/symbols.ts"() {
    "use strict";
    init_parse2();
    init_types();
  }
});

// kikrab_ext/search/symbols.ts
async function scanLibForNames(lib, query, limit) {
  if (!await pathExists(lib.absPath)) return [];
  const txt = await readText(lib.absPath);
  if (!txt) return [];
  const re = new RegExp('\\(\\s*symbol\\s+"([^"]+)"', "g");
  const q = query.trim().toLowerCase();
  const out = [];
  let m;
  while (m = re.exec(txt)) {
    const name = m[1];
    if (!name) continue;
    if (!name.toLowerCase().includes(q)) continue;
    out.push({ libId: lib.name + ":" + name, source: lib.absPath });
    if (out.length >= limit) return out;
  }
  return out;
}
async function searchSymbols(opts) {
  const q = opts.query.trim();
  if (!q) return [];
  const limit = opts.limit ?? 50;
  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot });
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const lib of libs) {
    const hits = await scanLibForNames(lib, q, Math.max(0, limit - out.length));
    for (const h of hits) {
      if (seen.has(h.libId)) continue;
      seen.add(h.libId);
      out.push(h);
      if (out.length >= limit) return out;
    }
  }
  return out;
}
var init_symbols2 = __esm({
  "kikrab_ext/search/symbols.ts"() {
    "use strict";
    init_fs();
    init_libs();
  }
});

// kikrab/src/kicad/ops/execute.ts
import path8 from "path";
import os3 from "os";
import fs4 from "fs/promises";
import { spawn } from "child_process";
async function findKiCadCliExe() {
  const env = (process.env.KIKRAB_KICAD_CLI ?? process.env.KICAD_CLI ?? "").trim();
  if (env) return await pathExists(env) ? env : null;
  if (process.platform !== "win32") return "kicad-cli";
  const pf = process.env.ProgramFiles ?? "C:\\Program Files";
  const base = path8.join(pf, "KiCad");
  const st = await statSafe(base);
  if (!st?.isDirectory()) return null;
  let entries = [];
  try {
    entries = await fs4.readdir(base);
  } catch {
    entries = [];
  }
  const vers = entries.map((n) => n.trim()).filter((n) => /^\d+(?:\.\d+)*$/.test(n)).sort((a, b) => b.localeCompare(a, void 0, { numeric: true }));
  for (const v of vers) {
    const p = path8.join(base, v, "bin", "kicad-cli.exe");
    if (await pathExists(p)) return p;
  }
  const fallback = path8.join(base, "bin", "kicad-cli.exe");
  return await pathExists(fallback) ? fallback : null;
}
async function runKiCadCli(opts) {
  const timeoutMs = opts.timeoutMs ?? 12e4;
  return await new Promise((resolve, reject) => {
    const child = spawn(opts.exe, opts.args, {
      cwd: opts.cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => stdout += String(d));
    child.stderr?.on("data", (d) => stderr += String(d));
    const t = setTimeout(() => {
      child.kill();
      reject(new Error(`kicad-cli timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: typeof code === "number" ? code : 1, stdout, stderr });
    });
  });
}
async function validateSchematicLoadsWithKiCadCli(opts) {
  const outDir = path8.join(os3.tmpdir(), "kikrab");
  try {
    await fs4.mkdir(outDir, { recursive: true });
  } catch {
  }
  const outFile = path8.join(outDir, `netlist-${Date.now()}-${Math.random().toString(16).slice(2)}.net`);
  const res = await runKiCadCli({
    exe: opts.kicadCliExe,
    args: ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", outFile, opts.schematicPath],
    cwd: path8.dirname(opts.schematicPath),
    timeoutMs: 12e4
  });
  if (res.code !== 0) {
    const msg = [
      `kicad-cli failed to load/export netlist for ${opts.schematicPath}`,
      res.stderr.trim() ? `stderr:
${res.stderr.trim()}` : "",
      res.stdout.trim() ? `stdout:
${res.stdout.trim()}` : ""
    ].filter(Boolean).join("\n");
    throw new Error(msg);
  }
  try {
    await fs4.unlink(outFile);
  } catch {
  }
}
function normRef(r) {
  return r.trim().toUpperCase();
}
function resolveFile(op, active) {
  if ("file" in op && op.file) return op.file;
  if (!active) throw new Error(`No active schematic; use /open and/or specify file in op (${op.type})`);
  return active;
}
function opSetProperty(text, root, opts) {
  const sym = findSymbolByRef(root, opts.ref);
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`);
  const target = findPropertyValueNode(sym.node, opts.prop);
  if (target) {
    const edit = { start: target.valueNode.start, end: target.valueNode.end, text: quoteString(opts.value) };
    return applyEdits(text, [edit]);
  }
  const slice = text.slice(sym.node.start, sym.node.end);
  const m = slice.match(/\n([ \t]*)\(property\b/);
  const indent = m ? `
${m[1]}` : "\n  ";
  const insertAt = sym.node.end - 1;
  const propText = `${indent}(property ${quoteString(opts.prop)} ${quoteString(opts.value)} (at 0 0 0) (effects (font (size 1.27 1.27))))`;
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: propText }]);
}
function opSetAnyProperty(text, root, opts) {
  const sym = findSymbolByRef(root, opts.ref);
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`);
  const target = findPropertyValueNode(sym.node, opts.name);
  if (target) {
    const edit = { start: target.valueNode.start, end: target.valueNode.end, text: quoteString(opts.value) };
    return applyEdits(text, [edit]);
  }
  const slice = text.slice(sym.node.start, sym.node.end);
  const m = slice.match(/\n([ \t]*)\(property\b/);
  const indent = m ? `
${m[1]}` : "\n  ";
  const insertAt = sym.node.end - 1;
  const propText = `${indent}(property ${quoteString(opts.name)} ${quoteString(opts.value)} (at 0 0 0) (effects (font (size 1.27 1.27))))`;
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: propText }]);
}
function opRenameNet(text, root, opts) {
  const nodes = netLabels(root).filter((n) => n.nameNode.value === opts.from);
  if (nodes.length === 0) throw new Error(`Net label not found: ${opts.from}`);
  const edits = nodes.map((n) => ({ start: n.nameNode.start, end: n.nameNode.end, text: quoteString(opts.to) }));
  return applyEdits(text, edits);
}
function removeChildListsByHead(n, h) {
  n.children = n.children.filter((c) => !(isList(c) && head(c) === h));
}
function updateUnitAtom(n, unit) {
  const u = n.children.find((c) => isList(c) && head(c) === "unit");
  if (u) {
    const a = u.children[1];
    if (a?.kind === "atom") {
      a.value = String(unit);
      a.raw = String(unit);
    }
  }
}
function updateInstancesUnit(n, unit) {
  for (const inst of n.children) {
    if (!isList(inst) || head(inst) !== "instances") continue;
    for (const proj of inst.children) {
      if (!isList(proj) || head(proj) !== "project") continue;
      for (const pathNode of proj.children) {
        if (!isList(pathNode) || head(pathNode) !== "path") continue;
        for (const child of pathNode.children) {
          if (!isList(child) || head(child) !== "unit") continue;
          const a = child.children[1];
          if (a?.kind === "atom") {
            a.value = String(unit);
            a.raw = String(unit);
          }
        }
      }
    }
  }
}
async function opSwapSymbol(text, root, opts) {
  const sym = findSymbolByRef(root, opts.ref);
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`);
  if (!sym.libId) throw new Error(`Symbol missing lib_id: ${opts.ref}`);
  const unit = opts.unit ?? sym.unit ?? 1;
  const def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId: opts.libId, unit });
  const libNode = sym.node.children.find((c) => isList(c) && head(c) === "lib_id") ?? null;
  const libStr = libNode?.children[1];
  if (!libNode || !libStr || libStr.kind !== "string") throw new Error(`Malformed lib_id for ${opts.ref}`);
  libStr.value = opts.libId;
  libStr.raw = opts.libId;
  updateUnitAtom(sym.node, unit);
  updateInstancesUnit(sym.node, unit);
  if (opts.value) {
    const v = findPropertyValueNode(sym.node, "Value");
    if (v) {
      const edit = { start: v.valueNode.start, end: v.valueNode.end, text: quoteString(opts.value) };
      text = applyEdits(text, [edit]);
      root = parseSexp(text).root;
    } else {
    }
  }
  if (opts.footprint) {
    const f = findPropertyValueNode(sym.node, "Footprint");
    if (f) {
      const edit = { start: f.valueNode.start, end: f.valueNode.end, text: quoteString(opts.footprint) };
      text = applyEdits(text, [edit]);
      root = parseSexp(text).root;
    }
  }
  const parsedNow = parseSexp(text);
  const symNow = findSymbolByRef(parsedNow.root, opts.ref);
  if (!symNow) throw new Error(`Symbol disappeared during swap: ${opts.ref}`);
  removeChildListsByHead(symNow.node, "pin");
  const indent = inferIndent(text);
  const pinBlocks = def.pins.map((pin) => {
    const pu = uuid();
    return [
      `${indent}${indent}(pin ${quoteString(pin.number)}`,
      `${indent}${indent}${indent}(uuid ${quoteString(pu)})`,
      `${indent}${indent})`
    ].join("\n");
  }).join("\n");
  const instIdx = symNow.node.children.findIndex((c) => isList(c) && head(c) === "instances");
  const insertBefore = instIdx >= 0 ? symNow.node.children[instIdx].start : symNow.node.end - 1;
  text = applyEdits(text, [{ start: insertBefore, end: insertBefore, text: `
${pinBlocks}` }]);
  return text;
}
function libIdForKind(k) {
  if (k === "R") return "Device:R";
  if (k === "C") return "Device:C";
  return "Device:L";
}
function inferIndent(text) {
  if (text.includes("\n	(")) return "	";
  return "  ";
}
function insertBeforeTopLevelSections(text, root, heads) {
  if (root.kind !== "list") return root.end - 1;
  const set = new Set(heads);
  for (const c of root.children.slice(1)) {
    if (c.kind !== "list") continue;
    const h = c.children[0];
    if (h?.kind === "atom" && set.has(h.value)) {
      return c.start;
    }
  }
  return root.end - 1;
}
function parseLibId(libId) {
  const [lib, name] = libId.split(":", 2);
  if (!lib || !name) throw new Error(`Invalid libId: ${libId}`);
  return { lib, name };
}
function findTopLevelSection(root, section) {
  if (!isList(root)) return null;
  for (const c of root.children.slice(1)) {
    if (!isList(c)) continue;
    if (head(c) === section) return c;
  }
  return null;
}
function cachedLibIds(root) {
  const out = /* @__PURE__ */ new Set();
  const libSyms = findTopLevelSection(root, "lib_symbols");
  if (!libSyms) return out;
  for (const c of libSyms.children.slice(1)) {
    if (!isList(c) || head(c) !== "symbol") continue;
    const name = c.children[1];
    if (name?.kind === "string") out.add(name.value);
  }
  return out;
}
function cloneSexp2(n) {
  if (n.kind === "atom") return { kind: "atom", value: n.value, raw: n.raw, start: 0, end: 0 };
  if (n.kind === "string") return { kind: "string", value: n.value, raw: n.raw, start: 0, end: 0 };
  if (n.kind === "list") return { kind: "list", children: n.children.map(cloneSexp2), start: 0, end: 0 };
  return { kind: "atom", value: "", raw: "", start: 0, end: 0 };
}
function rewriteSymbolName(sym, newName) {
  const n = sym.children[1];
  if (n?.kind === "string") {
    n.value = newName;
    n.raw = newName;
  }
}
async function ensureLibSymbolsCached(text, root, opts) {
  const { lib } = parseLibId(opts.libId);
  const have = cachedLibIds(root);
  if (have.has(opts.libId)) return text;
  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot });
  const libEntry = libs.find((l) => l.name === lib);
  if (!libEntry) throw new Error(`Symbol library not found: ${lib}`);
  const libText = await readText(libEntry.absPath);
  const addOne = async (wantLibId) => {
    if (have.has(wantLibId)) return;
    const { lib: wantLib, name: wantName } = parseLibId(wantLibId);
    if (wantLib !== lib) {
      return;
    }
    const node = extractFlattenedSymbolNodeFromLibText(libText, wantName);
    if (!node) throw new Error(`Symbol not found in lib for cache: ${wantLibId}`);
    const sym = cloneSexp2(node);
    rewriteSymbolName(sym, wantLibId);
    const indent = inferIndent(text);
    const symText = stringifySexp(sym);
    const parsedNow = parseSexp(text);
    const rootNow = parsedNow.root;
    const libSymsNow = findTopLevelSection(rootNow, "lib_symbols");
    if (libSymsNow) {
      const insertAt = libSymsNow.end - 1;
      text = applyEdits(text, [{ start: insertAt, end: insertAt, text: `
${indent}${indent}${symText}
${indent}` }]);
    } else {
      const insertAt = insertBeforeTopLevelSections(text, rootNow, ["symbol", "wire", "label", "sheet_instances"]);
      const block = [`
${indent}(lib_symbols`, `${indent}${indent}${symText}`, `${indent})
`].join("\n");
      text = applyEdits(text, [{ start: insertAt, end: insertAt, text: block }]);
    }
    have.add(wantLibId);
  };
  await addOne(opts.libId);
  return text;
}
function schematicRootUuid(root) {
  if (!isList(root)) return null;
  if (head(root) !== "kicad_sch") return null;
  for (const c of root.children) {
    if (!isList(c) || head(c) !== "uuid") continue;
    const s = c.children[1];
    if (s?.kind === "string") return s.value;
  }
  return null;
}
async function opAddSymbol(text, root, opts) {
  const refs = existingRefs(root);
  if (refs.has(normRef(opts.ref))) throw new Error(`Reference already exists: ${opts.ref}`);
  const indent = inferIndent(text);
  const u = uuid();
  const x = opts.at?.x ?? 0;
  const y = opts.at?.y ?? 0;
  const r = opts.at?.rot ?? 0;
  const unit = opts.unit ?? 1;
  const fp = opts.footprint ?? "";
  const p = (name, val, at) => `${indent}${indent}(property ${quoteString(name)} ${quoteString(val)} (at ${at.x} ${at.y} ${r}) (effects (font (size 1.27 1.27))))`;
  const schUuid = schematicRootUuid(root);
  const def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId: opts.libId, unit });
  const pinBlocks = def.pins.map((pin) => {
    const pu = uuid();
    return [
      `${indent}${indent}(pin ${quoteString(pin.number)}`,
      `${indent}${indent}${indent}(uuid ${quoteString(pu)})`,
      `${indent}${indent})`
    ].join("\n");
  }).join("\n");
  const instancesBlock = schUuid ? [
    `${indent}${indent}(instances`,
    `${indent}${indent}${indent}(project ""`,
    `${indent}${indent}${indent}${indent}(path ${quoteString("/" + schUuid)}`,
    `${indent}${indent}${indent}${indent}${indent}(reference ${quoteString(opts.ref)})`,
    `${indent}${indent}${indent}${indent}${indent}(unit ${unit})`,
    `${indent}${indent}${indent}${indent})`,
    `${indent}${indent}${indent})`,
    `${indent}${indent})`
  ].join("\n") : "";
  const block = [
    "",
    `${indent}(symbol (lib_id ${quoteString(opts.libId)}) (at ${x} ${y} ${r}) (unit ${unit}) (in_bom yes) (on_board yes)`,
    `${indent}${indent}(exclude_from_sim no)`,
    `${indent}${indent}(dnp no)`,
    `${indent}${indent}(fields_autoplaced yes)`,
    `${indent}${indent}(uuid ${quoteString(u)})`,
    p("Reference", opts.ref, { x, y: y - 2.54 }),
    p("Value", opts.value, { x, y: y + 2.54 }),
    p("Footprint", fp, { x, y: y + 5.08 }),
    pinBlocks ? `${pinBlocks}` : "",
    instancesBlock ? `${instancesBlock}` : "",
    `${indent})`
  ].join("\n");
  const insertAt = insertBeforeTopLevelSections(text, root, ["sheet_instances"]);
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: block }]);
}
function rotatePoint(p, deg) {
  const a = deg * Math.PI / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const x = p.x * c - p.y * s;
  const y = p.x * s + p.y * c;
  const snap = (n) => {
    const r = Math.round(n * 1e3) / 1e3;
    return Object.is(r, -0) ? 0 : r;
  };
  return { x: snap(x), y: snap(y) };
}
function vecFromAngle(deg) {
  const a = deg * Math.PI / 180;
  return { x: Math.cos(a), y: Math.sin(a) };
}
async function loadSymbolPins(opts) {
  const [libName, symName] = opts.libId.split(":", 2);
  if (!libName || !symName) throw new Error(`Invalid libId: ${opts.libId}`);
  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot });
  const lib = libs.find((l) => l.name === libName);
  if (!lib) throw new Error(`Symbol library not found: ${libName}`);
  const txt = await readText(lib.absPath);
  const def = extractSymbolDefFromLibText(txt, symName, opts.unit);
  if (!def) throw new Error(`Symbol not found in lib: ${opts.libId}`);
  return def;
}
async function suggestLibIdsForMissingSymbol(opts) {
  const parts = opts.libId.split(":", 2);
  const symName = (parts[1] ?? parts[0] ?? "").trim();
  if (!symName) return [];
  try {
    const hits = await searchSymbols({ projectRoot: opts.projectRoot, query: symName, limit: opts.limit ?? 8 });
    return hits.map((h) => h.libId);
  } catch {
    return [];
  }
}
async function preflightValidateOps(opts) {
  const byFile = /* @__PURE__ */ new Map();
  for (const op of opts.ops) {
    if (op.type === "export_summary") continue;
    const f = resolveFile(op, opts.activeSchematic);
    byFile.set(f, [...byFile.get(f) ?? [], op]);
  }
  for (const [rel, ops] of byFile.entries()) {
    const abs = path8.join(opts.projectRoot, rel);
    const before = await readText(abs);
    const parsed = parseSexp(before);
    const plannedLibIdByRef = /* @__PURE__ */ new Map();
    const plannedUnitByRef = /* @__PURE__ */ new Map();
    for (const op of ops) {
      if (op.type === "add_symbol") {
        plannedLibIdByRef.set(normRef(op.ref), op.libId);
        plannedUnitByRef.set(normRef(op.ref), op.unit ?? 1);
        try {
          await loadSymbolPins({ projectRoot: opts.projectRoot, libId: op.libId, unit: op.unit ?? 1 });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          const sugg = await suggestLibIdsForMissingSymbol({ projectRoot: opts.projectRoot, libId: op.libId });
          const tail = sugg.length ? `
Did you mean: ${sugg.slice(0, 6).join(", ")}` : `
Tip: use /symbols search ${JSON.stringify(op.libId.split(":", 2)[1] ?? op.libId)} to pick an exact Lib:Symbol.`;
          throw new Error(`Invalid symbol libId for ${op.ref}: ${op.libId}
${msg}${tail}`);
        }
      }
      if (op.type === "add_passive") {
        const libId = libIdForKind(op.kind);
        plannedLibIdByRef.set(normRef(op.ref), libId);
        plannedUnitByRef.set(normRef(op.ref), 1);
        try {
          await loadSymbolPins({ projectRoot: opts.projectRoot, libId, unit: 1 });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          throw new Error(`Cannot resolve passive symbol for ${op.ref} (${libId})
${msg}`);
        }
      }
      if (op.type === "swap_symbol") {
        plannedLibIdByRef.set(normRef(op.ref), op.libId);
        plannedUnitByRef.set(normRef(op.ref), op.unit ?? 1);
        try {
          await loadSymbolPins({ projectRoot: opts.projectRoot, libId: op.libId, unit: op.unit ?? 1 });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          const sugg = await suggestLibIdsForMissingSymbol({ projectRoot: opts.projectRoot, libId: op.libId });
          const tail = sugg.length ? `
Did you mean: ${sugg.slice(0, 6).join(", ")}` : "";
          throw new Error(`Invalid swap_symbol libId for ${op.ref}: ${op.libId}
${msg}${tail}`);
        }
      }
    }
    for (const op of ops) {
      if (op.type !== "connect_pin_net") continue;
      const refKey = normRef(op.ref);
      const sym = findSymbolByRef(parsed.root, op.ref);
      const libId = plannedLibIdByRef.get(refKey) ?? sym?.libId ?? null;
      if (!libId) throw new Error(`connect_pin_net refers to unknown symbol: ${op.ref}`);
      const unit = plannedUnitByRef.get(refKey) ?? sym?.unit ?? 1;
      let def;
      try {
        def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId, unit });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const sugg = await suggestLibIdsForMissingSymbol({ projectRoot: opts.projectRoot, libId });
        const tail = sugg.length ? `
Did you mean: ${sugg.slice(0, 6).join(", ")}` : "";
        throw new Error(`Cannot resolve symbol definition for ${op.ref} (lib_id ${libId})
${msg}${tail}`);
      }
      const want = op.pin.trim();
      const byNumber = def.pins.find((p) => p.number === want) ?? null;
      const byName = (() => {
        const w = want.toLowerCase();
        return def.pins.filter((p) => (p.name ?? "").trim().toLowerCase() === w);
      })();
      const pins = byNumber ? [byNumber] : byName;
      if (pins.length === 0) {
        const example = def.pins.slice(0, 12).map((p) => `${p.number}${p.name ? `=${p.name}` : ""}`).join(", ");
        throw new Error(`Pin not found (preflight): ${op.ref} pin ${op.pin} on ${libId}
Pins(sample): ${example}`);
      }
    }
  }
}
function wireBlock(indent, a, b) {
  const u = uuid();
  return [
    "",
    `${indent}(wire`,
    `${indent}${indent}(pts`,
    `${indent}${indent}${indent}(xy ${a.x} ${a.y}) (xy ${b.x} ${b.y})`,
    `${indent}${indent})`,
    `${indent}${indent}(stroke (width 0) (type default))`,
    `${indent}${indent}(uuid ${quoteString(u)})`,
    `${indent})`
  ].join("\n");
}
function labelBlock(indent, name, at) {
  const u = uuid();
  return [
    "",
    `${indent}(label ${quoteString(name)}`,
    `${indent}${indent}(at ${at.x} ${at.y} 0)`,
    `${indent}${indent}(effects (font (size 1.27 1.27)))`,
    `${indent}${indent}(uuid ${quoteString(u)})`,
    `${indent})`
  ].join("\n");
}
async function opConnectPinNet(text, root, opts) {
  const sym = symbols(root).find((s) => s.ref.toUpperCase() === opts.ref.toUpperCase());
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`);
  if (!sym.at) throw new Error(`Symbol missing coordinates: ${opts.ref}`);
  if (!sym.libId) throw new Error(`Symbol missing lib_id: ${opts.ref}`);
  const def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId: sym.libId, unit: sym.unit ?? 1 });
  const want = opts.pin.trim();
  const byNumber = def.pins.find((p) => p.number === want) ?? null;
  const byName = (() => {
    const w = want.toLowerCase();
    return def.pins.filter((p) => (p.name ?? "").trim().toLowerCase() === w);
  })();
  const pins = byNumber ? [byNumber] : byName;
  if (pins.length === 0) throw new Error(`Pin not found: ${opts.ref} pin ${opts.pin}`);
  const indent = inferIndent(text);
  const instRot = sym.at.rot;
  const len = opts.stubLen ?? 2.54;
  const blocks = [];
  for (const pin of pins) {
    const local = rotatePoint({ x: pin.at.x, y: pin.at.y }, instRot);
    const pinAbs = { x: sym.at.x + local.x, y: sym.at.y + local.y };
    const outAngle = (instRot + pin.at.angle + 180) % 360;
    const v = vecFromAngle(outAngle);
    const stubEnd = {
      x: Math.round((pinAbs.x + v.x * len) * 1e3) / 1e3,
      y: Math.round((pinAbs.y + v.y * len) * 1e3) / 1e3
    };
    blocks.push(wireBlock(indent, pinAbs, stubEnd) + labelBlock(indent, opts.net, stubEnd));
  }
  const insertAt = insertBeforeTopLevelSections(text, root, ["sheet_instances"]);
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: blocks.join("") }]);
}
function addSymbolBlock(opts) {
  const x = Number.isFinite(opts.x) ? opts.x : 0;
  const y = Number.isFinite(opts.y) ? opts.y : 0;
  const r = Number.isFinite(opts.rot) ? opts.rot : 0;
  const fp = opts.footprint ?? "";
  const u = uuid();
  const p = (name, val, at) => `    (property ${quoteString(name)} ${quoteString(val)} (at ${at.x} ${at.y} ${r}) (effects (font (size 1.27 1.27))))`;
  return [
    "",
    `  (symbol (lib_id ${quoteString(libIdForKind(opts.kind))}) (at ${x} ${y} ${r}) (unit 1) (in_bom yes) (on_board yes)`,
    `    (uuid ${quoteString(u)})`,
    p("Reference", opts.ref, { x, y: y - 2.54 }),
    p("Value", opts.value, { x, y: y + 2.54 }),
    p("Footprint", fp, { x, y: y + 5.08 }),
    "  )"
  ].join("\n");
}
function addLabelBlock(name, at) {
  return [
    "",
    `  (label ${quoteString(name)} (at ${at.x} ${at.y} 0) (effects (font (size 1.27 1.27))))`
  ].join("\n");
}
function opAddPassive(text, root, opts) {
  const refs = existingRefs(root);
  if (refs.has(normRef(opts.ref))) throw new Error(`Reference already exists: ${opts.ref}`);
  const place = (() => {
    if (opts.at) {
      return { x: opts.at.x, y: opts.at.y, rot: opts.at.rot ?? 0 };
    }
    if (!opts.nearRef) throw new Error(`add_passive requires nearRef or at (${opts.ref})`);
    const near = findSymbolByRef(root, opts.nearRef);
    if (!near || !near.at) throw new Error(`nearRef not found or missing coordinates: ${opts.nearRef}`);
    return { x: near.at.x + 10, y: near.at.y, rot: near.at.rot };
  })();
  const symBlock = addSymbolBlock({
    kind: opts.kind,
    ref: opts.ref,
    value: opts.value,
    footprint: opts.footprint,
    x: place.x,
    y: place.y,
    rot: place.rot
  });
  const insertAt = root.end - 1;
  const extras = [];
  if (opts.netA) extras.push(addLabelBlock(opts.netA, { x: place.x - 2.54, y: place.y }));
  if (opts.netB) extras.push(addLabelBlock(opts.netB, { x: place.x + 2.54, y: place.y }));
  const block = symBlock + extras.join("");
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: block }]);
}
function opExportSummary(root) {
  const rows = symbols(root).slice().sort((a, b) => a.ref.localeCompare(b.ref, void 0, { numeric: true })).map((s) => ({ ref: s.ref, value: s.value ?? "", footprint: s.footprint ?? "" }));
  const pad = (s, n) => s.length >= n ? s : s + " ".repeat(n - s.length);
  const w1 = Math.max(3, ...rows.map((r) => r.ref.length));
  const w2 = Math.max(5, ...rows.map((r) => r.value.length));
  const header = `${pad("Ref", w1)}  ${pad("Value", w2)}  Footprint`;
  const body = rows.map((r) => `${pad(r.ref, w1)}  ${pad(r.value, w2)}  ${r.footprint}`).join("\n");
  return [header, body].filter(Boolean).join("\n");
}
function validateNoDuplicateRefs(root) {
  const seen = /* @__PURE__ */ new Set();
  for (const s of symbols(root)) {
    const r = normRef(s.ref);
    if (seen.has(r)) throw new Error(`Duplicate reference introduced: ${r}`);
    seen.add(r);
  }
}
async function applyOps(opts) {
  await preflightValidateOps({ projectRoot: opts.projectRoot, activeSchematic: opts.activeSchematic, ops: opts.ops });
  const byFile = /* @__PURE__ */ new Map();
  for (const op of opts.ops) {
    if (op.type === "export_summary") continue;
    const f = resolveFile(op, opts.activeSchematic);
    byFile.set(f, [...byFile.get(f) ?? [], op]);
  }
  const outputs = { backups: [], diffs: [], summaries: [] };
  if (opts.ops.some((o) => o.type === "export_summary")) {
    if (!opts.activeSchematic) throw new Error("No active schematic for export_summary");
    const abs = path8.join(opts.projectRoot, opts.activeSchematic);
    const text = await readText(abs);
    const parsed = parseSexp(text);
    outputs.summaries.push(opExportSummary(parsed.root));
  }
  const backupRoot = path8.join(opts.projectRoot, ".kikrab", "backups");
  await ensureDir(backupRoot);
  const stamp = timestamp();
  for (const [rel, ops] of byFile.entries()) {
    const abs = path8.join(opts.projectRoot, rel);
    const before = await readText(abs);
    let cur = before;
    let parsed = parseSexp(cur);
    for (const op of ops) {
      if (op.type === "set_value") {
        cur = opSetProperty(cur, parsed.root, { ref: op.ref, prop: "Value", value: op.value });
        parsed = parseSexp(cur);
        continue;
      }
      if (op.type === "set_footprint") {
        cur = opSetProperty(cur, parsed.root, { ref: op.ref, prop: "Footprint", value: op.footprint });
        parsed = parseSexp(cur);
        continue;
      }
      if (op.type === "rename_net") {
        cur = opRenameNet(cur, parsed.root, { from: op.from, to: op.to });
        parsed = parseSexp(cur);
        continue;
      }
      if (op.type === "add_passive") {
        cur = await ensureLibSymbolsCached(cur, parsed.root, { projectRoot: opts.projectRoot, libId: libIdForKind(op.kind) });
        parsed = parseSexp(cur);
        cur = opAddPassive(cur, parsed.root, {
          kind: op.kind,
          ref: op.ref,
          value: op.value,
          nearRef: op.nearRef,
          at: op.at,
          footprint: op.footprint,
          netA: op.netA,
          netB: op.netB
        });
        parsed = parseSexp(cur);
        continue;
      }
      if (op.type === "add_symbol") {
        cur = await ensureLibSymbolsCached(cur, parsed.root, { projectRoot: opts.projectRoot, libId: op.libId });
        parsed = parseSexp(cur);
        cur = await opAddSymbol(cur, parsed.root, {
          projectRoot: opts.projectRoot,
          libId: op.libId,
          ref: op.ref,
          value: op.value,
          footprint: op.footprint,
          at: op.at,
          unit: op.unit
        });
        parsed = parseSexp(cur);
        continue;
      }
      if (op.type === "set_property") {
        cur = opSetAnyProperty(cur, parsed.root, { ref: op.ref, name: op.name, value: op.value });
        parsed = parseSexp(cur);
        continue;
      }
      if (op.type === "connect_pin_net") {
        if (op.style !== "label_stub") throw new Error(`Unsupported connect style: ${op.style}`);
        cur = await opConnectPinNet(cur, parsed.root, {
          projectRoot: opts.projectRoot,
          ref: op.ref,
          pin: op.pin,
          net: op.net,
          stubLen: op.stubLen
        });
        parsed = parseSexp(cur);
        continue;
      }
      if (op.type === "swap_symbol") {
        cur = await ensureLibSymbolsCached(cur, parsed.root, { projectRoot: opts.projectRoot, libId: op.libId });
        parsed = parseSexp(cur);
        cur = await opSwapSymbol(cur, parsed.root, {
          projectRoot: opts.projectRoot,
          ref: op.ref,
          libId: op.libId,
          unit: op.unit,
          value: op.value,
          footprint: op.footprint
        });
        parsed = parseSexp(cur);
        continue;
      }
    }
    validateNoDuplicateRefs(parsed.root);
    const backupName = `${stamp}_${sanitizeRelForFilename(rel)}`;
    const backupPath = path8.join(backupRoot, backupName);
    await copyFile(abs, backupPath);
    await writeText(abs, cur);
    const diff = unifiedDiff({ file: rel, before, after: cur });
    outputs.backups.push({ file: rel, backupPath });
    outputs.diffs.push({ file: rel, diff });
  }
  const shouldValidate = Boolean(opts.validateWithKiCadCli) && process.env.NODE_ENV !== "test" && !process.env.VITEST;
  if (shouldValidate) {
    const exe0 = await findKiCadCliExe();
    let exe = exe0;
    if (exe) {
      if (exe === "kicad-cli") {
        try {
          await runKiCadCli({ exe, args: ["--version"], timeoutMs: 1e4 });
        } catch {
          exe = null;
        }
      }
    }
    if (exe) {
      const schematics = Array.from(byFile.keys()).filter((f) => f.toLowerCase().endsWith(".kicad_sch")).map((f) => path8.join(opts.projectRoot, f));
      try {
        for (const sch of schematics) {
          await validateSchematicLoadsWithKiCadCli({ kicadCliExe: exe, schematicPath: sch });
        }
      } catch (e) {
        for (const b of outputs.backups) {
          const dst = path8.join(opts.projectRoot, b.file);
          try {
            const txt = await readText(b.backupPath);
            await writeText(dst, txt);
          } catch {
          }
        }
        throw e;
      }
    }
  }
  return outputs;
}
var init_execute = __esm({
  "kikrab/src/kicad/ops/execute.ts"() {
    "use strict";
    init_parse2();
    init_format2();
    init_patch();
    init_schematic();
    init_types();
    init_stringify();
    init_fs();
    init_diff();
    init_path();
    init_time();
    init_uuid();
    init_libs();
    init_symbols();
    init_symbols2();
  }
});

// kikrab/src/core/footprints.ts
import os4 from "os";
import path9 from "path";
import fs5 from "fs/promises";
async function listPrettyDirs(base) {
  const st = await statSafe(base);
  if (!st || !st.isDirectory()) return [];
  let entries;
  try {
    entries = await fs5.readdir(base, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((e) => e.isDirectory() && e.name.endsWith(".pretty")).map((e) => path9.join(base, e.name));
}
async function candidates() {
  const home = os4.homedir();
  if (process.platform === "darwin") {
    return [
      "/Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints",
      path9.join(home, "Library", "Application Support", "kicad", "footprints")
    ];
  }
  if (process.platform === "win32") {
    const pf = process.env.ProgramFiles ?? "C:\\Program Files";
    const base = path9.join(pf, "KiCad");
    const out = [path9.join(home, "Documents", "KiCad", "footprints")];
    out.push(path9.join(pf, "KiCad", "share", "kicad", "footprints"));
    for (const v of ["9.0", "8.0", "7.0", "6.0"]) out.push(path9.join(base, v, "share", "kicad", "footprints"));
    try {
      const ents = await fs5.readdir(base, { withFileTypes: true });
      const vers = ents.filter((e) => e.isDirectory() && /^\d+(\.\d+)*$/.test(e.name)).map((e) => e.name).sort((a, b) => b.localeCompare(a, void 0, { numeric: true }));
      for (const v of vers.slice(0, 5)) out.unshift(path9.join(base, v, "share", "kicad", "footprints"));
    } catch {
    }
    return out;
  }
  return [
    "/usr/share/kicad/footprints",
    "/usr/local/share/kicad/footprints",
    path9.join(home, ".local", "share", "kicad", "footprints"),
    path9.join(home, ".local", "share", "kicad", "8.0", "footprints"),
    path9.join(home, ".local", "share", "kicad", "7.0", "footprints")
  ];
}
async function searchFootprints(opts) {
  const q = opts.query.trim().toLowerCase();
  const limit = opts.limit ?? 50;
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const base of await candidates()) {
    const pretties = await listPrettyDirs(base);
    for (const pretty of pretties) {
      const lib = path9.basename(pretty, ".pretty");
      let entries;
      try {
        entries = await fs5.readdir(pretty, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (!e.isFile()) continue;
        if (!e.name.endsWith(".kicad_mod")) continue;
        const name = e.name.slice(0, -".kicad_mod".length);
        const id = `${lib}:${name}`;
        if (seen.has(id)) continue;
        const hay = id.toLowerCase();
        if (!hay.includes(q)) continue;
        out.push(id);
        seen.add(id);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}
function parseFootprintId(id) {
  const [lib, name] = id.split(":", 2);
  return { lib: (lib ?? "").trim(), name: (name ?? "").trim() };
}
async function resolveFootprintModPathViaLibTable(opts) {
  const { lib, name } = parseFootprintId(opts.footprintId);
  if (!lib || !name) return null;
  const libs = await discoverFootprintLibs({ projectRoot: opts.projectRoot });
  const entry = libs.find((l) => l.name === lib) ?? null;
  if (!entry) return null;
  const p = path9.join(entry.absPath, `${name}.kicad_mod`);
  return await pathExists(p) ? p : null;
}
async function resolveFootprintModPathViaCandidates(footprintId) {
  const { lib, name } = parseFootprintId(footprintId);
  if (!lib || !name) return null;
  for (const base of await candidates()) {
    const pretty = path9.join(base, `${lib}.pretty`);
    const st = await statSafe(pretty);
    if (!st?.isDirectory()) continue;
    const p = path9.join(pretty, `${name}.kicad_mod`);
    if (await pathExists(p)) return p;
  }
  return null;
}
async function resolveFootprintModPath(opts) {
  const byTable = await resolveFootprintModPathViaLibTable(opts);
  if (byTable) return byTable;
  return await resolveFootprintModPathViaCandidates(opts.footprintId);
}
function walk4(root, f) {
  f(root);
  if (!isList(root)) return;
  for (const c of root.children) walk4(c, f);
}
function padNumberFromPadNode(pad) {
  const n = pad.children[1];
  if (n?.kind === "string") return n.value;
  if (n?.kind === "atom") return n.value;
  return null;
}
async function readFootprintPadNumbers(opts) {
  const p = await resolveFootprintModPath({ projectRoot: opts.projectRoot, footprintId: opts.footprintId });
  if (!p) return null;
  const txt = await readText(p);
  if (!txt.trim()) return null;
  const parsed = parseSexp(txt);
  const root = parsed.root;
  if (!isList(root)) return null;
  const pads = /* @__PURE__ */ new Set();
  walk4(root, (n) => {
    if (!isList(n) || head(n) !== "pad") return;
    const num = padNumberFromPadNode(n);
    if (num) pads.add(num);
  });
  return pads;
}
var init_footprints = __esm({
  "kikrab/src/core/footprints.ts"() {
    "use strict";
    init_fs();
    init_parse2();
    init_types();
    init_fs();
    init_libs();
  }
});

// kikrab/src/cli/repl.ts
var repl_exports = {};
__export(repl_exports, {
  handleCliLine: () => handleCliLine,
  initCliSession: () => initCliSession,
  runRepl: () => runRepl,
  setStatusHook: () => setStatusHook
});
import readline from "readline";
import path10 from "path";
import chalk2 from "chalk";
import { z as z4, ZodError } from "zod";
function setStatusHook(fn) {
  statusHook = fn;
}
function setStatus(msg) {
  try {
    statusHook?.(msg);
  } catch {
  }
}
function promptLabel(s) {
  const proj = s.project ? path10.basename(s.project.root) : null;
  const sch = s.activeSchematic ? path10.basename(s.activeSchematic) : null;
  if (!proj) return chalk2.cyan("kikrab") + "> ";
  return chalk2.cyan(`kikrab:${proj}${sch ? ":" + sch : ""}`) + "> ";
}
function normRef2(r) {
  return r.trim().toUpperCase();
}
async function tryAutoOpen(s) {
  const p = await openProject(s, s.cwd);
  if (p.schematics.length === 0) {
    s.project = null;
    s.activeSchematic = null;
    s.designSpec = null;
    return;
  }
  s.designSpec = await loadDesignSpec(p.root) ?? null;
}
function fmtDefault(v) {
  return v ? ` [${v}]` : "";
}
async function ensureDesignSpec(opts) {
  const s = opts.session;
  if (!s.project) return null;
  if (!opts.force) {
    if (s.designSpec) return s.designSpec;
    s.designSpec = await loadDesignSpec(s.project.root) ?? null;
    if (s.designSpec) return s.designSpec;
  }
  const spec = defaultDesignSpec();
  const askChoice = async (q, choices, defIdx) => {
    const def = choices[defIdx] ?? choices[0];
    const ordered = [def, ...choices.filter((c) => c !== def)];
    const label = ordered.map((c, i) => `${i + 1}) ${c}`).join("  ");
    const ans = (await opts.ask(`${q} ${label}${fmtDefault("1")}: `)).trim();
    if (!ans) return ordered[0];
    const n = Number(ans);
    if (Number.isFinite(n) && n >= 1 && n <= ordered.length) return ordered[n - 1];
    const hit = ordered.find((c) => c.toLowerCase() === ans.toLowerCase());
    return hit ?? ordered[0];
  };
  const askYesNo = async (q, defYes) => {
    const def = defYes ? "Y" : "N";
    const ans = (await opts.ask(`${q} (Y/N)${fmtDefault(def)}: `)).trim().toLowerCase();
    if (!ans) return defYes;
    if (ans === "y" || ans === "yes" || ans === "true" || ans === "1") return true;
    if (ans === "n" || ans === "no" || ans === "false" || ans === "0") return false;
    return defYes;
  };
  const askNumber = async (q, def) => {
    const ans = (await opts.ask(`${q}${fmtDefault(String(def))}: `)).trim();
    if (!ans) return def;
    const n = Number(ans);
    return Number.isFinite(n) ? n : def;
  };
  const passives = await askChoice("Passives package?", ["THT", "SMD"], spec.assembly.passives === "THT" ? 0 : 1);
  spec.assembly.passives = passives;
  const ics = await askChoice("Logic IC package?", ["DIP", "SOIC", "Mixed"], spec.assembly.ics === "DIP" ? 0 : spec.assembly.ics === "SOIC" ? 1 : 2);
  spec.assembly.ics = ics;
  const tx = await askChoice("Transistor package?", ["TO-92", "SOT-23", "None"], spec.assembly.transistors === "TO-92" ? 0 : spec.assembly.transistors === "SOT-23" ? 1 : 2);
  spec.assembly.transistors = tx;
  const vcc = await askChoice("VCC voltage?", ["5", "3.3"], spec.power.vcc === 5 ? 0 : 1);
  spec.power.vcc = vcc === "3.3" ? 3.3 : 5;
  spec.power.usbC.enabled = await askYesNo("Use USB-C as power input?", spec.power.usbC.enabled);
  if (spec.power.usbC.enabled) {
    spec.power.usbC.powerOnly = await askYesNo("USB-C power-only symbol (no data pins)?", spec.power.usbC.powerOnly);
    spec.power.usbC.addCcPulldowns = await askYesNo("Add USB-C CC pulldown resistors?", spec.power.usbC.addCcPulldowns);
  }
  spec.ui.useExistingDisplay = await askYesNo("Reuse existing display symbol in schematic?", spec.ui.useExistingDisplay);
  const mux = await askChoice("Digit multiplexing?", ["Auto", "Force", "Off"], spec.ui.multiplex === "Auto" ? 0 : spec.ui.multiplex === "Force" ? 1 : 2);
  spec.ui.multiplex = mux;
  spec.ui.useDecimalPoint = await askYesNo("Use decimal point (DP) segment?", spec.ui.useDecimalPoint);
  const wiring = await askChoice(
    "Button wiring?",
    ["PullupToVcc_ButtonToGnd", "PulldownToGnd_ButtonToVcc"],
    spec.buttons.wiring === "PullupToVcc_ButtonToGnd" ? 0 : 1
  );
  spec.buttons.wiring = wiring;
  const deb = await askChoice("Debounce strategy?", ["SchmittRc", "None", "Other"], spec.buttons.debounce === "SchmittRc" ? 0 : spec.buttons.debounce === "None" ? 1 : 2);
  spec.buttons.debounce = deb;
  const reset = await askChoice("Reset behavior?", ["None", "ResetButton", "PowerOnReset"], spec.behavior.reset === "None" ? 0 : spec.behavior.reset === "ResetButton" ? 1 : 2);
  spec.behavior.reset = reset;
  spec.constraints.noMcu = true;
  s.designSpec = spec;
  await persistDesignSpec(s.project.root, spec);
  return spec;
}
function buildContext(s) {
  const project = s.project;
  const active = s.activeSchematic;
  if (!project || !active) return "No project is open. Ask the user to /open a KiCad project folder.";
  const abs = path10.join(project.root, active);
  return readText(abs).then((txt) => {
    const parsed = parseSexp(txt);
    const all = symbols(parsed.root);
    const take = all.slice(0, s.config.maxContextSymbols);
    const syms = take.map((x) => {
      const at = x.at ? `${x.at.x},${x.at.y},${x.at.rot}` : "-";
      const lib = x.libId ?? "";
      const desc = (() => {
        const n = findPropertyValueNode(x.node, "Description");
        const v = n?.valueNode.value ?? "";
        return v ? v.replace(/\s+/g, " ").slice(0, 100) : "";
      })();
      return `${x.ref}	${lib}	${x.value ?? ""}	(at ${at})	${desc}`;
    }).join("\n");
    const bbox = (() => {
      const pts = all.map((x) => x.at).filter(Boolean);
      if (pts.length === 0) return "-";
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const cx = Math.round((minX + maxX) / 2 * 1e3) / 1e3;
      const cy = Math.round((minY + maxY) / 2 * 1e3) / 1e3;
      return `bbox(${minX},${minY})-(${maxX},${maxY}) center(${cx},${cy})`;
    })();
    const nets = netLabels(parsed.root).slice(0, 50).map((n) => n.nameNode.value).join(", ");
    return [
      `ProjectRoot: ${project.root}`,
      `ActiveSchematic: ${active}`,
      `Schematics: ${project.schematics.join(", ")}`,
      `SymbolsBbox: ${bbox}`,
      "Symbols(ref	libId	value	(at x,y,rot)	Description):",
      syms || "(none)",
      `NetLabels(sample): ${nets}`
    ].join("\n");
  }).catch((e) => `Context unavailable: ${e instanceof Error ? e.message : String(e)}`);
}
async function callPlanner(s, request, mode, extra) {
  if (!s.provider) throw new Error("No provider configured. See README for ~/.config/kikrab/config.json");
  const ctx = await buildContext(s);
  const history = s.history.slice(-10).map((m) => ({ role: m.role, content: m.content }));
  const libHints = await buildLibraryHints(s, request);
  const resolvedBlock = (() => {
    const parts = extra?.resolvedParts ?? [];
    if (parts.length === 0) return "";
    const lines = parts.map((p) => `- ${p.ref}	${p.role}	${p.libId}	${p.value}	(at ${p.at.x},${p.at.y},${p.at.rot ?? 0})	Pins: ${p.pinsSample}`).join("\n");
    const fps = parts.filter((p) => p.footprint).map((p) => `- ${p.ref}	${p.footprint}`).join("\n");
    const notes = (extra?.resolverNotes ?? []).map((n) => `- ${n}`).join("\n");
    return [
      "ResolvedParts (MUST use these exact libIds for add_symbol):",
      lines || "(none)",
      fps ? `ResolvedFootprints (use these exact Footprint ids for add_symbol):
${fps}` : "",
      notes ? `ResolverNotes:
${notes}` : ""
    ].filter(Boolean).join("\n");
  })();
  const specBlock = s.designSpec ? `DesignSpec:
${JSON.stringify(s.designSpec, null, 2)}` : "";
  const answersBlock = (extra?.contextAnswers ?? "").trim() ? `ContextAnswers:
${String(extra?.contextAnswers ?? "").trim()}` : "";
  const userContent = `Mode: ${mode}

UserRequest: ${request}

Context:
${ctx}${answersBlock ? `

${answersBlock}` : ""}

LibraryHints:
${libHints}${resolvedBlock ? `

${resolvedBlock}` : ""}${specBlock ? `

${specBlock}` : ""}`;
  const messages = [{ role: "system", content: KIKRAB_SYSTEM_PROMPT }, ...history, { role: "user", content: userContent }];
  const result = await s.provider.chat(messages);
  const plan = parsePlanJson(result.content);
  return PlanSchema.parse({ ...plan, mode });
}
async function callQuestionnaire(s, request) {
  if (!s.provider) throw new Error("No provider configured. See README for ~/.config/kikrab/config.json");
  const ctx = await buildContext(s);
  const libHints = await buildLibraryHints(s, request);
  const specBlock = s.designSpec ? `DesignSpec:
${JSON.stringify(s.designSpec, null, 2)}` : "";
  const history = s.history.slice(-6).map((m) => ({ role: m.role, content: m.content }));
  const userContent = `UserRequest: ${request}

Context:
${ctx}

LibraryHints:
${libHints}${specBlock ? `

${specBlock}` : ""}`;
  const messages = [{ role: "system", content: KIKRAB_QUESTIONNAIRE_PROMPT }, ...history, { role: "user", content: userContent }];
  const result = await s.provider.chat(messages);
  try {
    const obj = JSON.parse(result.content.trim());
    const parsed = QuestionnaireSchema.safeParse(obj);
    if (!parsed.success) return { intro: "", questions: [] };
    return parsed.data;
  } catch {
    return { intro: "", questions: [] };
  }
}
function extractQueryTokens(request) {
  const req = request.toLowerCase();
  const preferred = [];
  if (req.includes("usb")) preferred.push("USB_C", "USB_C_Receptacle", "usb-c", "usb");
  if (req.includes("7seg") || req.includes("7-seg") || req.includes("7 seg")) preferred.push("7seg", "7-seg", "7Segment", "display");
  if (req.includes("button") || req.includes("push") || req.includes("switch")) preferred.push("SW_Push", "switch", "button");
  if (req.includes("debounce") || req.includes("debouncing")) preferred.push("debounce", "schmitt");
  if (req.includes("counter")) preferred.push("counter");
  const partish = [];
  for (const m of request.matchAll(/[A-Za-z0-9][A-Za-z0-9_-]{2,}/g)) {
    const t = m[0];
    if (!t) continue;
    if (/[0-9]/.test(t)) partish.push(t);
  }
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const t of [...preferred, ...partish]) {
    if (!t) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}
async function buildLibraryHints(s, request) {
  if (!s.project) return "(no project open)";
  const tokens = extractQueryTokens(request);
  if (tokens.length === 0) return "(no tokens extracted)";
  const lines = [];
  const pinHintsWanted = [];
  const pinHintsSeen = /* @__PURE__ */ new Set();
  const libs = await discoverSymbolLibs({ projectRoot: s.project.root });
  const libByName = new Map(libs.map((l) => [l.name, l.absPath]));
  const pinHintForLibId = async (libId) => {
    const [libName, symName] = libId.split(":", 2);
    if (!libName || !symName) return null;
    const p = libByName.get(libName);
    if (!p) return null;
    const txt = await readText(p);
    const def = extractSymbolDefFromLibText(txt, symName, 1);
    if (!def) return null;
    const pairs = def.pins.slice(0, 18).map((x) => `${x.number}=${(x.name ?? "").trim()}`.replace(/\s+/g, " ")).filter((x) => x !== "");
    if (pairs.length === 0) return null;
    const shown = pairs.slice(0, 14);
    const more = pairs.length > shown.length ? " ..." : "";
    return `Pins(${libId}): ${shown.join(", ")}${more}`;
  };
  for (const t of tokens) {
    try {
      const hits = await searchSymbols({ projectRoot: s.project.root, query: t, limit: 5 });
      if (hits.length) lines.push(`Symbols(${t}): ${hits.map((h) => h.libId).join(", ")}`);
      for (const h of hits.slice(0, 2)) {
        if (pinHintsSeen.has(h.libId)) continue;
        pinHintsSeen.add(h.libId);
        pinHintsWanted.push(h.libId);
        if (pinHintsWanted.length >= 6) break;
      }
    } catch {
    }
  }
  for (const libId of pinHintsWanted) {
    try {
      const ph = await pinHintForLibId(libId);
      if (ph) lines.push(ph);
    } catch {
    }
  }
  return lines.join("\n") || "(no symbol hits)";
}
function sanitizeSymbolQuery(q) {
  let s = (q ?? "").trim();
  if (!s) return "";
  if (s.includes(":")) s = s.split(":").slice(-1)[0] ?? s;
  s = s.trim().replace(/^"|"$/g, "");
  return s;
}
function aliasQueryForCommonSymbols(q) {
  const s = sanitizeSymbolQuery(q);
  const sl = s.toLowerCase();
  if (sl.includes("4511")) return "4511";
  return s;
}
function splitRef(ref) {
  const m = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  return { prefix: m[1], n: Number(m[2]) };
}
function isPassiveRef(ref) {
  const p = splitRef(ref);
  if (!p) return false;
  return p.prefix === "R" || p.prefix === "C" || p.prefix === "L";
}
function passiveLibIdForRef(ref) {
  const p = splitRef(ref);
  const prefix = p?.prefix ?? ref.trim().toUpperCase().slice(0, 1);
  if (prefix === "R") return "Device:R";
  if (prefix === "C") return "Device:C";
  if (prefix === "L") return "Device:L";
  return null;
}
function nextAvailableRef(opts) {
  const d = opts.desired.trim().toUpperCase();
  if (!opts.used.has(d)) return d;
  const parsed = splitRef(d);
  const prefix = parsed?.prefix ?? (d.replace(/[0-9]+$/, "") || d);
  let n = parsed?.n ?? 1;
  for (let i = 0; i < 500; i++) {
    n++;
    const cand = `${prefix}${n}`;
    if (!opts.used.has(cand)) return cand;
  }
  for (let i = 2; i < 500; i++) {
    const cand = `${d}_${i}`;
    if (!opts.used.has(cand)) return cand;
  }
  return d;
}
async function existingRefSet(s) {
  if (!s.project || !s.activeSchematic) return /* @__PURE__ */ new Set();
  const schText = await readText(path10.join(s.project.root, s.activeSchematic));
  const parsed = parseSexp(schText);
  return new Set(symbols(parsed.root).map((x) => normRef2(x.ref)));
}
async function sanitizeResolvedPartRefs(opts) {
  const used = await existingRefSet(opts.session);
  const map = /* @__PURE__ */ new Map();
  const out = [];
  for (const p of opts.parts) {
    const want = normRef2(p.ref);
    const got = nextAvailableRef({ used, desired: want });
    used.add(got);
    if (got !== want) map.set(want, got);
    out.push({ ...p, ref: got });
  }
  return { parts: out, refMap: map };
}
async function filterDanglingConnectPinNetOps(opts) {
  const existing = await existingRefSet(opts.session);
  const ok = new Set([...existing, ...opts.plannedRefs].map((r) => normRef2(r)));
  const before = opts.plan.ops.length;
  opts.plan.ops = opts.plan.ops.filter((op) => op.type !== "connect_pin_net" || ok.has(normRef2(op.ref)));
  const dropped = before - opts.plan.ops.length;
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} connect_pin_net ops that referenced unknown symbols.`);
  return opts.plan;
}
async function filterDanglingRefOps(opts) {
  const existing = await existingRefSet(opts.session);
  const ok = new Set([...existing, ...opts.plannedRefs].map((r) => normRef2(r)));
  const before = opts.plan.ops.length;
  opts.plan.ops = opts.plan.ops.filter((op) => {
    if (op.type === "set_footprint") return ok.has(normRef2(op.ref));
    if (op.type === "set_value") return ok.has(normRef2(op.ref));
    if (op.type === "set_property") return ok.has(normRef2(op.ref));
    return true;
  });
  const dropped = before - opts.plan.ops.length;
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} ops that referenced unknown symbols (set_value/set_property/set_footprint).`);
  return opts.plan;
}
async function filterInvalidRenameNetOps(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const schText = await readText(path10.join(s.project.root, s.activeSchematic));
  const parsed = parseSexp(schText);
  const existing = new Set(netLabels(parsed.root).map((n) => n.nameNode.value));
  const before = opts.plan.ops.length;
  opts.plan.ops = opts.plan.ops.filter((op) => op.type !== "rename_net" || existing.has(op.from));
  const dropped = before - opts.plan.ops.length;
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} rename_net ops where the source net label did not exist.`);
  return opts.plan;
}
function canonPin(s) {
  return s.trim().toLowerCase().replaceAll(" ", "").replaceAll("_", "").replaceAll("-", "").replaceAll("{", "").replaceAll("}", "");
}
async function filterAndFixInvalidConnectPinNetOps(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const projectRoot = s.project.root;
  const schText = await readText(path10.join(projectRoot, s.activeSchematic));
  const parsed = parseSexp(schText);
  const instSyms = symbols(parsed.root);
  const plannedByRef = new Map(opts.plannedParts.map((p) => [normRef2(p.ref), p]));
  const existingByRef = new Map(instSyms.map((x) => [normRef2(x.ref), x]));
  const libs = await discoverSymbolLibs({ projectRoot });
  const libByName = new Map(libs.map((l) => [l.name, l.absPath]));
  const libTextByPath = /* @__PURE__ */ new Map();
  const loadDef = async (libId, unit) => {
    const [lib, name] = libId.split(":", 2);
    if (!lib || !name) return null;
    const abs = libByName.get(lib);
    if (!abs) return null;
    const txt = libTextByPath.get(abs) ?? await readText(abs);
    libTextByPath.set(abs, txt);
    return extractSymbolDefFromLibText(txt, name, unit);
  };
  const fixPin = (want, defPins) => {
    const w = want.trim();
    if (/^[A-Za-z0-9]+$/.test(w)) {
      const byNum = defPins.find((p) => p.number === w);
      if (byNum) return { ok: true, pin: w, note: null };
    }
    const wl = w.toLowerCase();
    const byNameExact = defPins.find((p) => (p.name ?? "").trim().toLowerCase() === wl);
    if (byNameExact) return { ok: true, pin: byNameExact.name ?? w, note: null };
    const wc = canonPin(w);
    const hits = defPins.filter((p) => canonPin((p.name ?? "").trim()) === wc && (p.name ?? "").trim() !== "");
    if (hits.length === 1) {
      return { ok: true, pin: hits[0].name, note: `Pin name normalized: ${w} -> ${hits[0].name}` };
    }
    return { ok: false, pin: w, note: null };
  };
  const before = opts.plan.ops.length;
  const notes = [];
  const out = [];
  for (const op of opts.plan.ops) {
    if (op.type !== "connect_pin_net") {
      out.push(op);
      continue;
    }
    const r = normRef2(op.ref);
    const planned = plannedByRef.get(r) ?? null;
    const existing = existingByRef.get(r) ?? null;
    const libId = planned?.libId ?? existing?.libId ?? null;
    const unit = planned?.unit ?? existing?.unit ?? 1;
    if (!libId) {
      continue;
    }
    const def = await loadDef(libId, unit);
    if (!def || def.pins.length === 0) {
      if (planned) {
        notes.push(`Dropped connect_pin_net ${op.ref}.${op.pin} (unable to load pins for ${libId} unit ${unit})`);
        continue;
      }
      out.push(op);
      continue;
    }
    const fixed = fixPin(op.pin, def.pins);
    if (!fixed.ok) {
      notes.push(`Dropped connect_pin_net ${op.ref}.${op.pin} (pin not found on ${libId})`);
      continue;
    }
    if (fixed.note) notes.push(`${op.ref}: ${fixed.note}`);
    out.push({ ...op, pin: fixed.pin });
  }
  opts.plan.ops = out;
  const dropped = before - out.length;
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} connect_pin_net ops with invalid pins.`);
  for (const n of notes.slice(0, 12)) opts.plan.assumptions.push(n);
  if (notes.length > 12) opts.plan.assumptions.push(`... and ${notes.length - 12} more pin fixes/drops`);
  return opts.plan;
}
function netNameForPart(role, value) {
  const r = role.toLowerCase();
  const v = value.toLowerCase();
  if (r.includes("up") || v.includes("up")) return "BTN_UP";
  if (r.includes("down") || v.includes("down")) return "BTN_DOWN";
  return null;
}
async function augmentRoleBasedWiring(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const have = new Set(
    opts.plan.ops.filter((o) => o.type === "connect_pin_net").map((o) => `${normRef2(o.ref)}::${String(o.pin).toLowerCase()}::${o.net}`)
  );
  const add = (op) => {
    const key = `${normRef2(op.ref)}::${String(op.pin).toLowerCase()}::${op.net}`;
    if (have.has(key)) return;
    have.add(key);
    opts.plan.ops.push({ type: "connect_pin_net", ref: op.ref, pin: op.pin, net: op.net, style: "label_stub", stubLen: op.stubLen });
  };
  for (const p of opts.plannedParts) {
    const r = p.role.toLowerCase();
    if (r.includes("usb")) {
      add({ ref: p.ref, pin: "VBUS", net: "VCC", stubLen: 2.54 });
      add({ ref: p.ref, pin: "GND", net: "GND", stubLen: 2.54 });
    }
  }
  for (const p of opts.plannedParts) {
    const r = p.role.toLowerCase();
    if (!(r.includes("push") || r.includes("button") || p.libId === "Switch:SW_Push")) continue;
    const n = netNameForPart(p.role, p.value);
    if (!n) continue;
    add({ ref: p.ref, pin: "1", net: n, stubLen: 2.54 });
    add({ ref: p.ref, pin: "2", net: "GND", stubLen: 2.54 });
  }
  const upInv = opts.plannedParts.find((p) => p.libId === "74xx:74HC14" && (p.role.toLowerCase().includes("up") || p.value.toLowerCase().includes("up")));
  const dnInv = opts.plannedParts.find((p) => p.libId === "74xx:74HC14" && (p.role.toLowerCase().includes("down") || p.value.toLowerCase().includes("down")));
  if (upInv) {
    add({ ref: upInv.ref, pin: "1", net: "BTN_UP", stubLen: 2.54 });
    add({ ref: upInv.ref, pin: "2", net: "BTN_UP_DB", stubLen: 2.54 });
  }
  if (dnInv) {
    add({ ref: dnInv.ref, pin: "1", net: "BTN_DOWN", stubLen: 2.54 });
    add({ ref: dnInv.ref, pin: "2", net: "BTN_DOWN_DB", stubLen: 2.54 });
  }
  for (const p of opts.plannedParts) {
    if (!(p.libId === "74xx:74HC193" || p.libId === "74xx:74LS192" || p.libId === "74xx:74LS193")) continue;
    add({ ref: p.ref, pin: "UP", net: "BTN_UP_DB", stubLen: 2.54 });
    add({ ref: p.ref, pin: "DOWN", net: "BTN_DOWN_DB", stubLen: 2.54 });
    add({ ref: p.ref, pin: "VCC", net: "VCC", stubLen: 2.54 });
    add({ ref: p.ref, pin: "GND", net: "GND", stubLen: 2.54 });
  }
  return opts.plan;
}
async function augmentTwoDigit7SegCounterWiring(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const byRole = /* @__PURE__ */ new Map();
  for (const p of opts.plannedParts) {
    const r = p.role.toLowerCase();
    byRole.set(r, [...byRole.get(r) ?? [], p]);
  }
  const findRole = (needle) => opts.plannedParts.find((p) => p.role.toLowerCase().includes(needle)) ?? null;
  const findAllRole = (needle) => opts.plannedParts.filter((p) => p.role.toLowerCase().includes(needle));
  const hasUnits = Boolean(findRole("counter_units"));
  const hasTens = Boolean(findRole("counter_tens"));
  const hasMux = Boolean(findRole("bcd_mux"));
  const hasDecoder = Boolean(findRole("bcd_to_7seg"));
  if (!(hasUnits && hasTens && hasMux && hasDecoder)) return opts.plan;
  const have = new Set(
    opts.plan.ops.filter((o) => o.type === "connect_pin_net").map((o) => `${normRef2(o.ref)}::${String(o.pin).toLowerCase()}::${o.net}`)
  );
  const add = (op) => {
    const key = `${normRef2(op.ref)}::${String(op.pin).toLowerCase()}::${op.net}`;
    if (have.has(key)) return;
    have.add(key);
    opts.plan.ops.push({ type: "connect_pin_net", ref: op.ref, pin: op.pin, net: op.net, style: "label_stub", stubLen: op.stubLen ?? 2.54 });
  };
  const usb = findRole("usb_c_power") ?? findRole("usb_c_power_in") ?? opts.plannedParts.find((p) => p.libId.includes("USB_C_Receptacle")) ?? null;
  if (usb) {
    add({ ref: usb.ref, pin: "VBUS", net: "VCC" });
    add({ ref: usb.ref, pin: "GND", net: "GND" });
  }
  const rcc1 = findRole("cc1");
  const rcc2 = findRole("cc2");
  if (usb && rcc1) {
    add({ ref: usb.ref, pin: "CC1", net: "CC1" });
    add({ ref: rcc1.ref, pin: "1", net: "CC1" });
    add({ ref: rcc1.ref, pin: "2", net: "GND" });
  }
  if (usb && rcc2) {
    add({ ref: usb.ref, pin: "CC2", net: "CC2" });
    add({ ref: rcc2.ref, pin: "1", net: "CC2" });
    add({ ref: rcc2.ref, pin: "2", net: "GND" });
  }
  const schText = await readText(path10.join(s.project.root, s.activeSchematic));
  const parsed = parseSexp(schText);
  const display = symbols(parsed.root).find((x) => (x.libId ?? "") === "Display_Character:ELD-426SYGWA") ?? null;
  const displayRef = display?.ref ?? "U1";
  const units = findRole("counter_units");
  const tens = findRole("counter_tens");
  const mux = findRole("bcd_mux");
  const dec = findRole("bcd_to_7seg");
  if (!units || !tens || !mux || !dec) return opts.plan;
  for (const p of [units, tens, mux, dec, findRole("digit_scan_ff"), findRole("debounce_schmitt")].filter(Boolean)) {
    add({ ref: p.ref, pin: "VCC", net: "VCC" });
    add({ ref: p.ref, pin: "GND", net: "GND" });
    add({ ref: p.ref, pin: "VDD", net: "VCC" });
    add({ ref: p.ref, pin: "VSS", net: "GND" });
  }
  const bUp = findRole("pushbutton_up") ?? null;
  const bDn = findRole("pushbutton_down") ?? null;
  if (bUp) {
    add({ ref: bUp.ref, pin: "1", net: "BTN_UP" });
    add({ ref: bUp.ref, pin: "2", net: "GND" });
  }
  if (bDn) {
    add({ ref: bDn.ref, pin: "1", net: "BTN_DOWN" });
    add({ ref: bDn.ref, pin: "2", net: "GND" });
  }
  const inv = findRole("debounce_schmitt");
  if (inv) {
    add({ ref: inv.ref, pin: "1", net: "BTN_UP" });
    add({ ref: inv.ref, pin: "2", net: "BTN_UP_DB" });
    add({ ref: inv.ref, pin: "3", net: "BTN_DOWN" });
    add({ ref: inv.ref, pin: "4", net: "BTN_DOWN_DB" });
  }
  add({ ref: units.ref, pin: "UP", net: "BTN_UP_DB" });
  add({ ref: units.ref, pin: "DOWN", net: "BTN_DOWN_DB" });
  const digit0 = {
    QA: "D0_A",
    QB: "D0_B",
    QC: "D0_C",
    QD: "D0_D"
  };
  const digit1 = {
    QA: "D1_A",
    QB: "D1_B",
    QC: "D1_C",
    QD: "D1_D"
  };
  for (const [pin, net] of Object.entries(digit0)) add({ ref: units.ref, pin, net });
  for (const [pin, net] of Object.entries(digit1)) add({ ref: tens.ref, pin, net });
  const bcd = [
    { bit: "A", d0: "D0_A", d1: "D1_A", i0: "I0a", i1: "I1a", z: "Za" },
    { bit: "B", d0: "D0_B", d1: "D1_B", i0: "I0b", i1: "I1b", z: "Zb" },
    { bit: "C", d0: "D0_C", d1: "D1_C", i0: "I0c", i1: "I1c", z: "Zc" },
    { bit: "D", d0: "D0_D", d1: "D1_D", i0: "I0d", i1: "I1d", z: "Zd" }
  ];
  for (const w of bcd) {
    add({ ref: mux.ref, pin: w.i0, net: w.d0 });
    add({ ref: mux.ref, pin: w.i1, net: w.d1 });
    add({ ref: mux.ref, pin: w.z, net: `BCD_${w.bit}` });
  }
  add({ ref: mux.ref, pin: "S", net: "DIGSEL" });
  add({ ref: dec.ref, pin: "A", net: "BCD_A" });
  add({ ref: dec.ref, pin: "B", net: "BCD_B" });
  add({ ref: dec.ref, pin: "C", net: "BCD_C" });
  add({ ref: dec.ref, pin: "D", net: "BCD_D" });
  const segRes = /* @__PURE__ */ new Map();
  for (const p of findAllRole("segment_res_")) {
    const m = p.role.toLowerCase().match(/segment_res_([a-g])/)?.[1] ?? null;
    if (!m) continue;
    segRes.set(m.toUpperCase(), p);
  }
  const segMap = [
    { s: "A", decPin: "a", dispPin: "a" },
    { s: "B", decPin: "b", dispPin: "b" },
    { s: "C", decPin: "c", dispPin: "c" },
    { s: "D", decPin: "d", dispPin: "d" },
    { s: "E", decPin: "e", dispPin: "e" },
    { s: "F", decPin: "f", dispPin: "f" },
    { s: "G", decPin: "g", dispPin: "g" }
  ];
  for (const m of segMap) {
    const r = segRes.get(m.s);
    if (!r) continue;
    add({ ref: dec.ref, pin: m.decPin, net: `SEG_${m.s}_DRV` });
    add({ ref: r.ref, pin: "1", net: `SEG_${m.s}_DRV` });
    add({ ref: r.ref, pin: "2", net: `SEG_${m.s}` });
    add({ ref: displayRef, pin: m.dispPin, net: `SEG_${m.s}` });
  }
  const q0 = findRole("digit0_high_side");
  const q1 = findRole("digit1_high_side");
  const rb0 = findRole("digit0_base_res");
  const rb1 = findRole("digit1_base_res");
  if (q0 && rb0) {
    add({ ref: q0.ref, pin: "E", net: "VCC" });
    add({ ref: q0.ref, pin: "C", net: "CA_D1" });
    add({ ref: displayRef, pin: "CA_D1", net: "CA_D1" });
    add({ ref: rb0.ref, pin: "1", net: "DIG0_CTRL" });
    add({ ref: rb0.ref, pin: "2", net: "DIG0_BASE" });
    add({ ref: q0.ref, pin: "B", net: "DIG0_BASE" });
  }
  if (q1 && rb1) {
    add({ ref: q1.ref, pin: "E", net: "VCC" });
    add({ ref: q1.ref, pin: "C", net: "CA_D2" });
    add({ ref: displayRef, pin: "CA_D2", net: "CA_D2" });
    add({ ref: rb1.ref, pin: "1", net: "DIG1_CTRL" });
    add({ ref: rb1.ref, pin: "2", net: "DIG1_BASE" });
    add({ ref: q1.ref, pin: "B", net: "DIG1_BASE" });
  }
  const ff = findRole("digit_scan_ff");
  if (ff) {
    add({ ref: ff.ref, pin: "Q", net: "DIGSEL" });
    add({ ref: ff.ref, pin: "~Q", net: "DIGSEL_N" });
    add({ ref: ff.ref, pin: "Q", net: "DIG1_CTRL" });
    add({ ref: ff.ref, pin: "~Q", net: "DIG0_CTRL" });
  }
  return opts.plan;
}
async function validateAndFixFootprintsInPlan(opts) {
  const fpByRef = new Map(opts.resolvedParts.filter((p) => p.footprint).map((p) => [normRef2(p.ref), p.footprint]));
  const existsCache = /* @__PURE__ */ new Map();
  const resolvedByRef = new Map(opts.resolvedParts.map((p) => [normRef2(p.ref), p]));
  const padCache = /* @__PURE__ */ new Map();
  const symbolLibsCache = {
    loaded: false,
    libByName: /* @__PURE__ */ new Map(),
    libTextByPath: /* @__PURE__ */ new Map()
  };
  const ensureSymbolLibs = async () => {
    if (symbolLibsCache.loaded) return;
    const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot });
    symbolLibsCache.libByName = new Map(libs.map((l) => [l.name, l.absPath]));
    symbolLibsCache.loaded = true;
  };
  const loadSymbolDef = async (libId, unit) => {
    await ensureSymbolLibs();
    const [lib, name] = libId.split(":", 2);
    if (!lib || !name) return null;
    const abs = symbolLibsCache.libByName.get(lib);
    if (!abs) return null;
    const txt = symbolLibsCache.libTextByPath.get(abs) ?? await readText(abs);
    symbolLibsCache.libTextByPath.set(abs, txt);
    return extractSymbolDefFromLibText(txt, name, unit);
  };
  const footprintPads = async (id) => {
    const key = id.trim();
    if (!key) return null;
    const c = padCache.get(key);
    if (c) return c;
    const pads = await readFootprintPadNumbers({ projectRoot: opts.projectRoot, footprintId: key });
    padCache.set(key, pads);
    return pads;
  };
  const footprintHasAllSymbolPads = async (p, footprintId) => {
    const def = await loadSymbolDef(p.libId, p.unit ?? 1);
    if (!def) return { ok: true, missing: [] };
    const wantPins = Array.from(new Set(def.pins.map((x) => x.number).filter((x) => x && x.trim())));
    if (wantPins.length === 0) return { ok: true, missing: [] };
    const pads = await footprintPads(footprintId);
    if (!pads) return { ok: true, missing: [] };
    const missing = wantPins.filter((n) => !pads.has(n));
    return { ok: missing.length === 0, missing };
  };
  const fallbackFootprintFor = async (p) => {
    const name = p.libId.split(":", 2)[1] ?? "";
    const dipByName = {
      "74HC14": 14,
      "74LS14": 14,
      "74HC193": 16,
      "74LS192": 16,
      "74LS193": 16,
      "74LS47": 16,
      "4511": 16
    };
    const dipN = dipByName[name] ?? null;
    if (dipN && (p.libId.startsWith("74xx:") || p.libId.startsWith("4xxx:") || p.libId.startsWith("4xxx_IEEE:"))) {
      const exact = `Package_DIP:DIP-${dipN}_W7.62mm`;
      const hits = await searchFootprints({ query: exact, limit: 10 });
      return hits.includes(exact) ? exact : hits[0] ?? null;
    }
    if (p.role.toLowerCase().includes("push") || p.role.toLowerCase().includes("button") || p.libId === "Switch:SW_Push") {
      const exact = "Button_Switch_THT:SW_PUSH_6mm";
      const hits = await searchFootprints({ query: "SW_PUSH_6mm", limit: 20 });
      return hits.includes(exact) ? exact : hits[0] ?? null;
    }
    return null;
  };
  const footprintExists = async (id) => {
    const key = id.trim();
    if (!key) return false;
    const c = existsCache.get(key);
    if (typeof c === "boolean") return c;
    const hits = await searchFootprints({ query: key, limit: 50 });
    const ok = hits.includes(key);
    existsCache.set(key, ok);
    return ok;
  };
  const before = opts.plan.ops.length;
  const out = [];
  for (const op of opts.plan.ops) {
    if (op.type === "add_symbol") {
      const want = fpByRef.get(normRef2(op.ref)) ?? op.footprint ?? null;
      if (want && await footprintExists(want)) {
        const rp = resolvedByRef.get(normRef2(op.ref)) ?? null;
        if (rp) {
          const ok = await footprintHasAllSymbolPads(rp, want);
          if (!ok.ok) {
            const fb = await fallbackFootprintFor(rp);
            if (fb && await footprintExists(fb)) {
              const ok2 = await footprintHasAllSymbolPads(rp, fb);
              if (ok2.ok) {
                opts.plan.assumptions.push(`Replaced footprint for ${op.ref}: ${want} -> ${fb} (missing pads: ${ok.missing.slice(0, 6).join(", ")}${ok.missing.length > 6 ? "..." : ""})`);
                out.push({ ...op, footprint: fb });
                continue;
              }
            }
            opts.plan.assumptions.push(`Dropped incompatible footprint for ${op.ref}: ${want} (missing pads: ${ok.missing.slice(0, 6).join(", ")}${ok.missing.length > 6 ? "..." : ""})`);
            out.push({ ...op, footprint: void 0 });
            continue;
          }
        }
        out.push({ ...op, footprint: want });
      } else if (want) {
        opts.plan.assumptions.push(`Dropped invalid footprint for ${op.ref}: ${want}`);
        out.push({ ...op, footprint: void 0 });
      } else {
        out.push(op);
      }
      continue;
    }
    if (op.type === "set_footprint") {
      const want = fpByRef.get(normRef2(op.ref)) ?? op.footprint;
      if (await footprintExists(want)) {
        const rp = resolvedByRef.get(normRef2(op.ref)) ?? null;
        if (rp) {
          const ok = await footprintHasAllSymbolPads(rp, want);
          if (!ok.ok) {
            const fb = await fallbackFootprintFor(rp);
            if (fb && await footprintExists(fb)) {
              const ok2 = await footprintHasAllSymbolPads(rp, fb);
              if (ok2.ok) {
                opts.plan.assumptions.push(`Replaced set_footprint for ${op.ref}: ${want} -> ${fb} (missing pads: ${ok.missing.slice(0, 6).join(", ")}${ok.missing.length > 6 ? "..." : ""})`);
                out.push({ ...op, footprint: fb });
                continue;
              }
            }
            opts.plan.assumptions.push(`Dropped set_footprint for ${op.ref} (incompatible footprint: ${want})`);
            continue;
          }
        }
        out.push({ ...op, footprint: want });
      } else {
        opts.plan.assumptions.push(`Dropped set_footprint for ${op.ref} (unknown footprint: ${want})`);
      }
      continue;
    }
    out.push(op);
  }
  opts.plan.ops = out;
  const dropped = before - out.length;
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} footprint ops with unknown ids.`);
  return opts.plan;
}
async function autofillMissingFootprintsInPlan(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const projectRoot = s.project.root;
  const spec = s.designSpec ?? null;
  const passivesPref = spec?.assembly?.passives === "SMD" ? "SMD" : "THT";
  const txPref = spec?.assembly?.transistors ?? "TO-92";
  const schText = await readText(path10.join(projectRoot, s.activeSchematic));
  const parsed = parseSexp(schText);
  const existing = symbols(parsed.root);
  const existingByRef = new Map(existing.map((x) => [normRef2(x.ref), x]));
  const existsCache = /* @__PURE__ */ new Map();
  const footprintExists = async (id) => {
    const key = id.trim();
    if (!key) return false;
    const c = existsCache.get(key);
    if (typeof c === "boolean") return c;
    const hits = await searchFootprints({ query: key, limit: 50 });
    const ok = hits.includes(key);
    existsCache.set(key, ok);
    return ok;
  };
  const pickFirstFootprint = async (candidates2, searchQueries) => {
    for (const id of candidates2) {
      if (await footprintExists(id)) return id;
    }
    for (const q of searchQueries) {
      const hits = await searchFootprints({ query: q, limit: 25 });
      if (hits.length) return hits[0];
    }
    return null;
  };
  const pickDefaultFootprint = async (p) => {
    const libId = (p.libId ?? "").trim();
    const ref = normRef2(p.ref);
    const val = (p.value ?? "").trim().toLowerCase();
    if (libId === "Device:R" || ref.startsWith("R")) {
      if (passivesPref === "SMD") {
        return await pickFirstFootprint(["Resistor_SMD:R_0805_2012Metric"], ["R_0805", "Resistor_SMD"]);
      }
      return await pickFirstFootprint(["Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal"], ["DIN0207", "R_Axial_P7.62", "Resistor_THT"]);
    }
    if (libId === "Device:C" || ref.startsWith("C")) {
      const isElectro = val.includes("uf") || val.includes("\xB5f") || val.includes("10u") || val.includes("47u") || val.includes("100u");
      if (passivesPref === "SMD") {
        return await pickFirstFootprint(["Capacitor_SMD:C_0805_2012Metric"], ["C_0805", "Capacitor_SMD"]);
      }
      if (isElectro) {
        return await pickFirstFootprint(
          ["Capacitor_THT:CP_Radial_D5.0mm_P2.50mm"],
          ["CP_Radial_D5.0mm_P2.50mm", "CP_Radial", "Capacitor_THT"]
        );
      }
      return await pickFirstFootprint(
        ["Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm"],
        ["C_Disc_P5.00mm", "C_Disc", "Capacitor_THT"]
      );
    }
    if (libId === "Device:L" || ref.startsWith("L")) {
      if (passivesPref === "SMD") {
        return await pickFirstFootprint(["Inductor_SMD:L_0805_2012Metric"], ["L_0805", "Inductor_SMD"]);
      }
      return await pickFirstFootprint(["Inductor_THT:L_Radial_D7.0mm_P5.00mm"], ["Inductor_THT", "L_Radial_P5.00mm", "L_Radial"]);
    }
    if (libId.startsWith("Device:Q_") || ref.startsWith("Q")) {
      if (txPref === "None") return null;
      if (txPref === "SOT-23") {
        return await pickFirstFootprint(["Package_TO_SOT_SMD:SOT-23"], ["Package_TO_SOT_SMD:SOT-23", "SOT-23"]);
      }
      return await pickFirstFootprint(["Package_TO_SOT_THT:TO-92_Inline"], ["TO-92_Inline", "TO-92", "Package_TO_SOT_THT"]);
    }
    return null;
  };
  let changed = 0;
  for (const op of opts.plan.ops) {
    if (op.type === "add_symbol") {
      const fp = (op.footprint ?? "").trim();
      if (fp) continue;
      const picked = await pickDefaultFootprint({ libId: op.libId, ref: op.ref, value: op.value });
      if (picked) {
        op.footprint = picked;
        changed++;
      }
      continue;
    }
    if (op.type === "add_passive") {
      const fp = (op.footprint ?? "").trim();
      if (fp) continue;
      const libId = op.kind === "R" ? "Device:R" : op.kind === "C" ? "Device:C" : "Device:L";
      const picked = await pickDefaultFootprint({ libId, ref: op.ref, value: op.value });
      if (picked) {
        op.footprint = picked;
        changed++;
      }
      continue;
    }
  }
  const alreadySet = new Set(
    opts.plan.ops.filter((o) => o.type === "set_footprint").map((o) => normRef2(o.ref))
  );
  const addSymbolFp = new Map(
    opts.plan.ops.filter((o) => o.type === "add_symbol" && o.footprint).map((o) => [normRef2(o.ref), String(o.footprint)])
  );
  const inserts = [];
  for (const sym of existingByRef.values()) {
    const cur = (sym.footprint ?? "").trim();
    if (cur) continue;
    const r = normRef2(sym.ref);
    if (alreadySet.has(r)) continue;
    if (addSymbolFp.has(r)) continue;
    const picked = await pickDefaultFootprint({ libId: sym.libId ?? "", ref: sym.ref, value: sym.value });
    if (!picked) continue;
    inserts.push({ type: "set_footprint", ref: sym.ref, footprint: picked });
    changed++;
  }
  if (inserts.length) {
    opts.plan.ops = [...inserts, ...opts.plan.ops];
  }
  if (changed > 0) opts.plan.assumptions.push(`Auto-assigned ${changed} default footprints for passives/discretes missing footprints.`);
  const padChecked = [];
  for (const op of opts.plan.ops) {
    if (op.type !== "add_symbol") continue;
    const fp = (op.footprint ?? "").trim();
    if (!fp) continue;
    const key = `${normRef2(op.ref)}::${fp}`;
    if (padChecked.includes(key)) continue;
    padChecked.push(key);
    const pads = await readFootprintPadNumbers({ projectRoot, footprintId: fp });
    if (!pads) continue;
    if (op.libId === "Device:R" || op.libId === "Device:C" || op.libId === "Device:L") {
      if (!pads.has("1") || !pads.has("2")) {
        opts.plan.assumptions.push(`Warning: chosen footprint for ${op.ref} (${fp}) does not have pads 1/2.`);
      }
    }
  }
  return opts.plan;
}
function dedupeCreationOps(plan) {
  const seenAddSymbol = /* @__PURE__ */ new Set();
  const seenAddPassive = /* @__PURE__ */ new Set();
  const hasAddSymbolForRef = /* @__PURE__ */ new Set();
  for (const op of plan.ops) {
    if (op.type === "add_symbol") hasAddSymbolForRef.add(normRef2(op.ref));
  }
  const before = plan.ops.length;
  const out = [];
  for (const op of plan.ops) {
    if (op.type === "add_passive") {
      const r = normRef2(op.ref);
      if (hasAddSymbolForRef.has(r)) {
        plan.assumptions.push(`Dropped add_passive for ${op.ref} because add_symbol for ${op.ref} is present.`);
        continue;
      }
      if (seenAddPassive.has(r)) {
        plan.assumptions.push(`Dropped duplicate add_passive for ${op.ref}.`);
        continue;
      }
      seenAddPassive.add(r);
      out.push(op);
      continue;
    }
    if (op.type === "add_symbol") {
      const r = normRef2(op.ref);
      if (seenAddSymbol.has(r)) {
        plan.assumptions.push(`Dropped duplicate add_symbol for ${op.ref}.`);
        continue;
      }
      seenAddSymbol.add(r);
      out.push(op);
      continue;
    }
    out.push(op);
  }
  plan.ops = out;
  const dropped = before - out.length;
  if (dropped > 0) plan.assumptions.push(`Dropped ${dropped} duplicate creation ops (add_symbol/add_passive).`);
  return plan;
}
async function dropCreationOpsForExistingRefs(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const existing = await existingRefSet(s);
  if (existing.size === 0) return opts.plan;
  const before = opts.plan.ops.length;
  const droppedRefs = /* @__PURE__ */ new Set();
  opts.plan.ops = opts.plan.ops.filter((op) => {
    if (op.type !== "add_symbol" && op.type !== "add_passive") return true;
    const r = normRef2(op.ref);
    if (!existing.has(r)) return true;
    droppedRefs.add(r);
    return false;
  });
  const dropped = before - opts.plan.ops.length;
  if (dropped > 0) {
    const sample = Array.from(droppedRefs).slice(0, 8).join(", ");
    const more = droppedRefs.size > 8 ? ` (+${droppedRefs.size - 8} more)` : "";
    opts.plan.assumptions.push(`Dropped ${dropped} creation ops for refs that already exist in the schematic (${sample}${more}).`);
  }
  return opts.plan;
}
async function dropOpsReferencingUnknownRefs(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const existing = await existingRefSet(s);
  const created = /* @__PURE__ */ new Set();
  for (const op of opts.plan.ops) {
    if (op.type === "add_symbol" || op.type === "add_passive") created.add(normRef2(op.ref));
  }
  const ok = /* @__PURE__ */ new Set([...existing, ...created]);
  const before = opts.plan.ops.length;
  let dropped = 0;
  opts.plan.ops = opts.plan.ops.filter((op) => {
    const ref = op.ref;
    if (typeof ref !== "string") return true;
    const r = normRef2(ref);
    const keep = ok.has(r);
    if (keep) return true;
    if (op.type === "connect_pin_net" || op.type === "set_footprint" || op.type === "set_value" || op.type === "set_property") {
      dropped++;
      return false;
    }
    return true;
  });
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} ops that referenced symbols not present in schematic and not created by this plan.`);
  const after = opts.plan.ops.length;
  if (before !== after && dropped === 0) {
  }
  return opts.plan;
}
async function normalizeAddPassiveFootprints(opts) {
  const existsCache = /* @__PURE__ */ new Map();
  const footprintExists = async (id) => {
    const key = id.trim();
    if (!key) return false;
    const c = existsCache.get(key);
    if (typeof c === "boolean") return c;
    const hits = await searchFootprints({ query: key, limit: 50 });
    const ok = hits.includes(key);
    existsCache.set(key, ok);
    return ok;
  };
  let cleared = 0;
  for (const op of opts.plan.ops) {
    if (op.type !== "add_passive") continue;
    const fp = (op.footprint ?? "").trim();
    if (!fp) continue;
    if (!await footprintExists(fp)) {
      op.footprint = void 0;
      cleared++;
    }
  }
  if (cleared > 0) opts.plan.assumptions.push(`Cleared ${cleared} invalid add_passive.footprint values (will auto-assign defaults).`);
  return opts.plan;
}
async function fixTransistorSymbolFootprintMismatch(opts) {
  const s = opts.session;
  if (!s.project || !s.activeSchematic) return opts.plan;
  const projectRoot = s.project.root;
  const schText = await readText(path10.join(projectRoot, s.activeSchematic));
  const parsed = parseSexp(schText);
  const existing = symbols(parsed.root);
  const swaps = [];
  for (const sym of existing) {
    const libId = (sym.libId ?? "").trim();
    const fp = (sym.footprint ?? "").trim();
    if (!libId || !fp) continue;
    const fpl = fp.toLowerCase();
    const isCommonNumberedFootprint = fpl.includes("to-92") || fpl.includes("sot-23");
    if (libId === "Device:Q_NPN" && isCommonNumberedFootprint) {
      swaps.push({ type: "swap_symbol", ref: sym.ref, libId: "Transistor_BJT:Q_NPN_EBC" });
    }
    if (libId === "Device:Q_PNP" && isCommonNumberedFootprint) {
      swaps.push({ type: "swap_symbol", ref: sym.ref, libId: "Transistor_BJT:Q_PNP_EBC" });
    }
  }
  if (swaps.length) {
    opts.plan.ops = [...swaps, ...opts.plan.ops];
    opts.plan.assumptions.push(`Inserted ${swaps.length} swap_symbol ops to fix transistor symbol/footprint pin-number mismatches.`);
  }
  let fixedAdds = 0;
  for (const op of opts.plan.ops) {
    if (op.type !== "add_symbol") continue;
    const fp = (op.footprint ?? "").trim().toLowerCase();
    if (!(fp.includes("to-92") || fp.includes("sot-23"))) continue;
    if (op.libId === "Device:Q_NPN") {
      op.libId = "Transistor_BJT:Q_NPN_EBC";
      fixedAdds++;
    }
    if (op.libId === "Device:Q_PNP") {
      op.libId = "Transistor_BJT:Q_PNP_EBC";
      fixedAdds++;
    }
  }
  if (fixedAdds > 0) opts.plan.assumptions.push(`Adjusted ${fixedAdds} add_symbol ops to use Transistor_BJT:* symbols compatible with TO-92 footprints.`);
  return opts.plan;
}
function parseLibId2(libId) {
  const [lib, name] = libId.split(":", 2);
  return { lib: lib ?? "", name: name ?? "" };
}
function scoreCandidate(opts) {
  const { lib, name } = parseLibId2(opts.libId);
  const q = opts.query.trim();
  const ql = q.toLowerCase();
  const nl = name.toLowerCase();
  let score = 0;
  if (q && name === q) score += 8;
  if (q && nl.includes(ql)) score += 3;
  const role = opts.role.toLowerCase();
  const libl = lib.toLowerCase();
  const pins = opts.pinsText.toLowerCase();
  const preferLib = (...names) => {
    for (const n of names) if (libl === n.toLowerCase()) score += 4;
  };
  const preferSym = (...names) => {
    for (const n of names) if (name.toLowerCase() === n.toLowerCase()) score += 6;
  };
  const requirePins = (...names) => {
    for (const n of names) if (pins.includes(String(n).toLowerCase())) score += 2;
  };
  if (role.includes("usb")) {
    preferLib("Connector");
    preferSym("USB_C_Receptacle_PowerOnly_24P", "USB_C_Receptacle_PowerOnly_6P", "USB_C_Receptacle");
    requirePins("vbus", "gnd");
  }
  if (role.includes("push") || role.includes("button") || role.includes("switch")) {
    preferLib("Switch");
    preferSym("SW_Push");
  }
  if (role.includes("schmitt") || role.includes("debounce")) {
    preferLib("74xx");
    preferSym("74HC14");
  }
  if (role.includes("counter")) {
    preferLib("74xx");
    preferSym("74HC193", "74LS192", "74LS193");
  }
  if (role.includes("7seg") || role.includes("7-seg") || role.includes("decoder")) {
    preferLib("74xx", "4xxx_IEEE");
    preferSym("74LS47", "4511");
  }
  return score;
}
async function resolveBlueprintParts(opts) {
  const s = opts.session;
  if (!s.project) return { parts: [], notes: ["(no project open)"] };
  if (!s.activeSchematic) return { parts: [], notes: ["(no active schematic)"] };
  const projectRoot = s.project.root;
  const schText = await readText(path10.join(projectRoot, s.activeSchematic));
  const parsed = parseSexp(schText);
  const syms = symbols(parsed.root);
  const existingByRef = new Map(syms.map((x) => [normRef2(x.ref), x]));
  const anchor = (() => {
    const displays = syms.filter((x) => (x.libId ?? "").startsWith("Display_") || (x.value ?? "").toLowerCase().includes("7"));
    const pts = displays.map((d) => d.at).filter(Boolean);
    if (pts.length === 0) {
      const any = syms.map((x) => x.at).filter(Boolean);
      if (any.length === 0) return { x: 0, y: 0 };
      return { x: any[0].x, y: any[0].y };
    }
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    return { x: Math.round(cx * 1e3) / 1e3, y: Math.round(cy * 1e3) / 1e3 };
  })();
  const libs = await discoverSymbolLibs({ projectRoot });
  const libByName = new Map(libs.map((l) => [l.name, l.absPath]));
  const libTextByPath = /* @__PURE__ */ new Map();
  const getDef = async (libId, unit) => {
    const { lib, name } = parseLibId2(libId);
    if (!lib || !name) return null;
    const absPath = libByName.get(lib);
    if (!absPath) return null;
    const txt = libTextByPath.get(absPath) ?? await readText(absPath);
    libTextByPath.set(absPath, txt);
    const def = extractSymbolDefFromLibText(txt, name, unit);
    return def;
  };
  const pickAt = (idx, role) => {
    const baseX = anchor.x;
    const baseY = anchor.y;
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const dx = 25.4 * (col + 1);
    const dy = 20.32 * row;
    const left = role.toLowerCase().includes("usb") ? -50.8 : -25.4;
    return { x: baseX + left - dx, y: baseY + dy, rot: 0 };
  };
  const out = [];
  const notes = [];
  const pickFootprint = async (part, hint) => {
    const pickExactOrFirst = async (query, exact) => {
      const hits = await searchFootprints({ query, limit: 25 });
      if (hits.length === 0) return null;
      if (exact) {
        const e = hits.find((h) => h === exact);
        if (e) return e;
      }
      return hits[0];
    };
    if (hint && hint.trim()) {
      const hits = await searchFootprints({ query: hint.trim(), limit: 10 });
      return hits[0] ?? null;
    }
    const role = part.role.toLowerCase();
    const libId = part.libId;
    const name = libId.split(":", 2)[1] ?? "";
    const dipByName = {
      "74HC14": 14,
      "74LS14": 14,
      "74HC193": 16,
      "74LS192": 16,
      "74LS193": 16,
      "74LS47": 16,
      "4511": 16
    };
    const dipN = dipByName[name] ?? null;
    if (dipN && (libId.startsWith("74xx:") || libId.startsWith("4xxx:") || libId.startsWith("4xxx_IEEE:"))) {
      const exact = `Package_DIP:DIP-${dipN}_W7.62mm`;
      return await pickExactOrFirst(`DIP-${dipN}_W7.62mm`, exact);
    }
    if (role.includes("push") || role.includes("button") || libId === "Switch:SW_Push") {
      return await pickExactOrFirst("SW_PUSH_6mm", "Button_Switch_THT:SW_PUSH_6mm");
    }
    if (role.includes("usb") || libId.toLowerCase().includes("usb_c_receptacle")) {
      return await pickExactOrFirst("USB_C_Receptacle");
    }
    if (libId.startsWith("74xx:") || libId.startsWith("4xxx:") || libId.startsWith("4xxx_IEEE:")) {
      const n = part.pinCount;
      if (n >= 8 && n <= 40) {
        const exact = `Package_DIP:DIP-${n}_W7.62mm`;
        return await pickExactOrFirst(`DIP-${n}_W7.62mm`, exact);
      }
    }
    return null;
  };
  for (let i = 0; i < opts.blueprint.parts.length; i++) {
    const part = opts.blueprint.parts[i];
    const unit = part.unit ?? 1;
    const existing = existingByRef.get(normRef2(part.ref)) ?? null;
    if (existing?.libId) {
      const chosen2 = existing.libId;
      const def2 = await getDef(chosen2, existing.unit ?? unit);
      if (!def2) {
        notes.push(`Failed to load symbol def for existing ${part.ref}: ${chosen2}`);
        continue;
      }
      const pinsSample2 = def2.pins.slice(0, 18).map((p) => `${p.number}=${(p.name ?? "").trim()}`.replace(/\s+/g, " ")).filter((x) => x !== "").join(", ");
      const pinCount2 = new Set(def2.pins.map((p) => p.number)).size;
      const footprint2 = existing.footprint?.trim() ? existing.footprint : await pickFootprint({ role: part.role, libId: chosen2, pinCount: pinCount2 }, part.footprintHint);
      out.push({
        role: part.role,
        ref: existing.ref,
        value: existing.value ?? part.value,
        libId: chosen2,
        unit: existing.unit ?? unit,
        footprintHint: part.footprintHint,
        footprint: footprint2 ?? void 0,
        at: existing.at ? { x: existing.at.x, y: existing.at.y, rot: existing.at.rot } : pickAt(i, part.role),
        pinsSample: pinsSample2,
        existing: true
      });
      notes.push(`Reusing existing symbol ${existing.ref} (${chosen2}) from schematic.`);
      continue;
    }
    if (isPassiveRef(part.ref)) {
      const libId = passiveLibIdForRef(part.ref);
      if (!libId) {
        notes.push(`Failed to infer passive libId for ${part.ref}`);
        continue;
      }
      out.push({
        role: part.role,
        ref: part.ref,
        value: part.value,
        libId,
        unit: 1,
        footprintHint: part.footprintHint,
        footprint: void 0,
        at: pickAt(i, part.role),
        pinsSample: "1=1, 2=2"
      });
      notes.push(`Resolved ${part.ref} as passive (${libId}).`);
      continue;
    }
    const query = aliasQueryForCommonSymbols(part.query);
    const hits = await searchSymbols({ projectRoot, query, limit: 20 });
    if (hits.length === 0) {
      notes.push(`No symbol hits for ${part.ref} (${part.query}). Try /symbols search ${JSON.stringify(query)}.`);
      continue;
    }
    let best = null;
    for (const h of hits.slice(0, 12)) {
      const def2 = await getDef(h.libId, unit);
      if (!def2) continue;
      const pinsSample2 = def2.pins.slice(0, 18).map((p) => `${p.number}=${(p.name ?? "").trim()}`.replace(/\s+/g, " ")).filter((x) => x !== "").join(", ");
      const score = scoreCandidate({ role: part.role, query, libId: h.libId, pinsText: pinsSample2 });
      if (!best || score > best.score) best = { libId: h.libId, score, pinsSample: pinsSample2 };
    }
    const chosen = best?.libId ?? hits[0].libId;
    const def = await getDef(chosen, unit);
    if (!def) {
      notes.push(`Failed to load symbol def for ${part.ref}: ${chosen}`);
      continue;
    }
    const pinsSample = best?.pinsSample ? best.pinsSample : def.pins.slice(0, 18).map((p) => `${p.number}=${(p.name ?? "").trim()}`.replace(/\s+/g, " ")).filter((x) => x !== "").join(", ");
    const pinCount = new Set(def.pins.map((p) => p.number)).size;
    const footprint = await pickFootprint({ role: part.role, libId: chosen, pinCount }, part.footprintHint);
    out.push({
      role: part.role,
      ref: part.ref,
      value: part.value,
      libId: chosen,
      unit,
      footprintHint: part.footprintHint,
      footprint: footprint ?? void 0,
      at: pickAt(i, part.role),
      pinsSample
    });
  }
  return { parts: out, notes };
}
async function callBlueprint(s, request, extra) {
  if (!s.provider) throw new Error("No provider configured. See README for ~/.config/kikrab/config.json");
  const ctx = await buildContext(s);
  const history = s.history.slice(-6).map((m) => ({ role: m.role, content: m.content }));
  const libHints = await buildLibraryHints(s, request);
  const specBlock = s.designSpec ? `DesignSpec:
${JSON.stringify(s.designSpec, null, 2)}` : "";
  const answersBlock = (extra?.contextAnswers ?? "").trim() ? `ContextAnswers:
${String(extra?.contextAnswers ?? "").trim()}` : "";
  const userContent = `UserRequest: ${request}

Context:
${ctx}${answersBlock ? `

${answersBlock}` : ""}

LibraryHints:
${libHints}${specBlock ? `

${specBlock}` : ""}`;
  const messages = [{ role: "system", content: KIKRAB_BLUEPRINT_PROMPT }, ...history, { role: "user", content: userContent }];
  const result = await s.provider.chat(messages);
  const bp = parseBlueprintJson(result.content);
  return BlueprintSchema.parse(bp);
}
function enforceRequiredBlueprintParts(opts) {
  const req = opts.request.toLowerCase();
  const bp = opts.blueprint;
  const roles = new Set(bp.parts.map((p) => p.role.toLowerCase()));
  const hasRole = (needle) => Array.from(roles).some((r) => r.includes(needle));
  if ((req.includes("usb") || req.includes("usb-c") || req.includes("type-c")) && !hasRole("usb")) {
    bp.parts.push({ role: "usb_c_power_in", ref: "J1", value: "USB-C Power", query: "USB_C_Receptacle_PowerOnly_24P" });
  }
  if ((req.includes("button") || req.includes("push") || req.includes("up/down") || req.includes("up down")) && !hasRole("pushbutton")) {
    bp.parts.push({ role: "pushbutton_up", ref: "S1", value: "pushbutton_up", query: "SW_Push" });
    bp.parts.push({ role: "pushbutton_down", ref: "S2", value: "pushbutton_down", query: "SW_Push" });
  }
  return bp;
}
function looksLikeTwoDigit7SegCounterRequest(request) {
  const r = request.toLowerCase();
  const wantsCounter = r.includes("counter") || r.includes("count");
  const wants7seg = r.includes("7-seg") || r.includes("7seg") || r.includes("seven segment") || r.includes("7 segment");
  const wantsTwo = r.includes("2-digit") || r.includes("two digit") || r.includes("2 digit") || r.includes("2-digit") || r.includes("00");
  return wantsCounter && wants7seg && wantsTwo;
}
async function detectSharedSegmentCommonAnodeDisplay(s) {
  if (!s.project || !s.activeSchematic) return false;
  const schText = await readText(path10.join(s.project.root, s.activeSchematic));
  const parsed = parseSexp(schText);
  const syms = symbols(parsed.root);
  return syms.some((x) => (x.libId ?? "") === "Display_Character:ELD-426SYGWA");
}
function ensureBlueprintPart(bp, part) {
  const wantRef = normRef2(part.ref);
  const wantRole = part.role.toLowerCase();
  const has = bp.parts.some((p) => normRef2(p.ref) === wantRef || p.role.toLowerCase() === wantRole);
  if (!has) bp.parts.push(part);
}
async function enforceTwoDigit7SegCounterBlueprintParts(opts) {
  if (!looksLikeTwoDigit7SegCounterRequest(opts.request)) return opts.blueprint;
  const bp = opts.blueprint;
  const spec = opts.session.designSpec ?? null;
  const wantsUsb = Boolean(spec?.power?.usbC?.enabled);
  const sharedCA = await detectSharedSegmentCommonAnodeDisplay(opts.session);
  if (wantsUsb) ensureBlueprintPart(bp, { role: "usb_c_power_in", ref: "J1", value: "USB-C Power", query: "USB_C_Receptacle_PowerOnly_24P" });
  ensureBlueprintPart(bp, { role: "pushbutton_up", ref: "S1", value: "Pushbutton", query: "SW_Push" });
  ensureBlueprintPart(bp, { role: "pushbutton_down", ref: "S2", value: "Pushbutton", query: "SW_Push" });
  if ((spec?.buttons?.debounce ?? "SchmittRc") === "SchmittRc") {
    ensureBlueprintPart(bp, { role: "debounce_schmitt", ref: "U2", value: "74HC14", query: "74HC14" });
  }
  ensureBlueprintPart(bp, { role: "counter_units", ref: "U3", value: "74HC192", query: "74HC192" });
  ensureBlueprintPart(bp, { role: "counter_tens", ref: "U4", value: "74HC192", query: "74HC192" });
  if (sharedCA) {
    ensureBlueprintPart(bp, { role: "bcd_mux", ref: "U5", value: "74LS157", query: "74LS157" });
    ensureBlueprintPart(bp, { role: "bcd_to_7seg", ref: "U6", value: "74LS47", query: "74LS47" });
    ensureBlueprintPart(bp, { role: "digit_scan_ff", ref: "U7", value: "74HC74", query: "74HC74" });
  } else {
    ensureBlueprintPart(bp, { role: "bcd_to_7seg", ref: "U6", value: "74LS47", query: "74LS47" });
  }
  if (wantsUsb && (spec?.power?.usbC?.addCcPulldowns ?? true)) {
    ensureBlueprintPart(bp, { role: "usb_cc1_pd", ref: "R10", value: "5.1k", query: "R" });
    ensureBlueprintPart(bp, { role: "usb_cc2_pd", ref: "R11", value: "5.1k", query: "R" });
  }
  if (sharedCA) {
    const segs = ["A", "B", "C", "D", "E", "F", "G"];
    for (let i = 0; i < segs.length; i++) {
      ensureBlueprintPart(bp, { role: `segment_res_${segs[i].toLowerCase()}`, ref: `R${i + 1}`, value: "330", query: "R" });
    }
  }
  if (sharedCA) {
    if ((spec?.assembly?.transistors ?? "TO-92") !== "None") {
      ensureBlueprintPart(bp, { role: "digit0_high_side", ref: "Q1", value: "2N3906", query: "2N3906" });
      ensureBlueprintPart(bp, { role: "digit1_high_side", ref: "Q2", value: "2N3906", query: "2N3906" });
      ensureBlueprintPart(bp, { role: "digit0_base_res", ref: "R20", value: "4.7k", query: "R" });
      ensureBlueprintPart(bp, { role: "digit1_base_res", ref: "R21", value: "4.7k", query: "R" });
    }
  }
  ensureBlueprintPart(bp, { role: "decoupling_cap", ref: "C1", value: "100nF", query: "C" });
  return bp;
}
function assertResolverCoverageOrThrow(opts) {
  const req = opts.request.toLowerCase();
  const parts = opts.resolvedParts;
  const hasUsb = parts.some((p) => p.role.toLowerCase().includes("usb") || p.libId.toLowerCase().includes("usb"));
  const btnCount = parts.filter((p) => {
    const r = p.role.toLowerCase();
    return r.includes("pushbutton") || r.includes("button") || r.includes("switch") || p.libId === "Switch:SW_Push";
  }).length;
  const hasCounter = parts.some((p) => {
    const r = p.role.toLowerCase();
    return r.includes("counter") || ["74xx:74HC193", "74xx:74LS192", "74xx:74LS193"].includes(p.libId);
  });
  const wantsUsb = req.includes("usb") || req.includes("usb-c") || req.includes("type-c");
  const wantsButtons = req.includes("button") || req.includes("push") || req.includes("up/down") || req.includes("up down");
  const wantsCounter = req.includes("counter");
  const missing = [];
  if (wantsUsb && !hasUsb) missing.push("USB-C power input");
  if (wantsButtons && btnCount < 2) missing.push("two pushbuttons");
  if (wantsCounter && !hasCounter) missing.push("counter");
  if (missing.length === 0) return;
  const hints = opts.resolverNotes.filter(Boolean).slice(0, 4).map((n) => `- ${n}`).join("\n");
  const extra = hints ? `
Resolver notes:
${hints}` : "";
  throw new Error(`Blocked: missing required resolved parts (${missing.join(", ")}).
This usually means the symbol search returned no local hits for a required role. Try /symbols search for the missing part names and re-run /plan.${extra}`);
}
function pickBestSymbolHit(symName, hits) {
  const want = symName.trim();
  if (!want) return hits[0]?.libId ?? null;
  const exact = hits.find((h) => h.libId.split(":", 2)[1] === want);
  return (exact ?? hits[0])?.libId ?? null;
}
function enforceResolvedPartsOnPlan(plan, parts) {
  const map = new Map(parts.map((p) => [normRef2(p.ref), p]));
  const present = /* @__PURE__ */ new Set();
  const nextOps = [];
  for (const op of plan.ops) {
    if (op.type !== "add_symbol") {
      nextOps.push(op);
      continue;
    }
    const p = map.get(normRef2(op.ref));
    if (!p) {
      plan.assumptions.push(`Dropped add_symbol for ${op.ref} (${op.libId}) because it was not in resolved parts list.`);
      continue;
    }
    if (p.existing) {
      plan.assumptions.push(`Dropped add_symbol for ${op.ref} (${op.libId}) because ${op.ref} already exists in the schematic.`);
      continue;
    }
    present.add(normRef2(op.ref));
    op.libId = p.libId;
    op.value = p.value;
    op.at = { x: p.at.x, y: p.at.y, rot: p.at.rot };
    op.unit = p.unit;
    if (p.footprint) op.footprint = p.footprint;
    nextOps.push(op);
  }
  const inserts = [];
  for (const p of parts) {
    if (p.existing) continue;
    if (present.has(normRef2(p.ref))) continue;
    inserts.push({
      type: "add_symbol",
      libId: p.libId,
      ref: p.ref,
      value: p.value,
      footprint: p.footprint,
      at: { x: p.at.x, y: p.at.y, rot: p.at.rot ?? 0 },
      unit: p.unit
    });
  }
  plan.ops = [...inserts, ...nextOps];
  return plan;
}
async function normalizePlanSymbolLibIds(opts) {
  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot });
  const libByName = new Map(libs.map((l) => [l.name, l.absPath]));
  const libTextByPath = /* @__PURE__ */ new Map();
  const exists = async (libId, unit) => {
    const [libName, symName] = libId.split(":", 2);
    if (!libName || !symName) return false;
    const absPath = libByName.get(libName);
    if (!absPath) return false;
    const txt = libTextByPath.get(absPath) ?? await readText(absPath);
    libTextByPath.set(absPath, txt);
    const def = extractSymbolDefFromLibText(txt, symName, unit ?? 1);
    return Boolean(def);
  };
  const fixes = [];
  const unresolved = [];
  for (const op of opts.plan.ops) {
    if (op.type !== "add_symbol") continue;
    const ok = await exists(op.libId, op.unit);
    if (ok) continue;
    const parts = op.libId.split(":", 2);
    const symName = (parts[1] ?? parts[0] ?? "").trim();
    if (!symName) continue;
    const hits = await searchSymbols({ projectRoot: opts.projectRoot, query: symName, limit: 12 });
    if (hits.length === 0) {
      unresolved.push({ ref: op.ref, libId: op.libId, query: symName });
      continue;
    }
    const chosen = pickBestSymbolHit(symName, hits);
    if (!chosen || chosen === op.libId) continue;
    const ok2 = await exists(chosen, op.unit);
    if (!ok2) continue;
    fixes.push({ ref: op.ref, from: op.libId, to: chosen });
    op.libId = chosen;
  }
  if (unresolved.length) {
    const bad = new Set(unresolved.map((u) => normRef2(u.ref)));
    opts.plan.ops = opts.plan.ops.filter((op) => {
      if (op.type === "add_symbol" && bad.has(normRef2(op.ref))) return false;
      if (op.type === "connect_pin_net" && bad.has(normRef2(op.ref))) return false;
      return true;
    });
    for (const u of unresolved) {
      opts.plan.assumptions.push(`Missing local symbol for ${u.ref} (${u.libId}). Run /symbols search ${u.query} and re-plan.`);
    }
    const qs = unresolved.slice(0, 4).map((u) => `${u.ref}=${u.query}`).join(", ");
    const more = unresolved.length > 4 ? ` (+${unresolved.length - 4} more)` : "";
    opts.plan.summary = `${opts.plan.summary} I couldn't find some symbols in your local libraries (${qs}${more}). Run /symbols search <term> for those parts and re-run /plan.`;
  }
  return { fixes, unresolved };
}
async function cmdOpen(s, arg) {
  const dir = arg ? path10.resolve(s.cwd, arg) : s.cwd;
  const { config } = await loadConfig({ projectDir: dir });
  s.config = config;
  s.provider = config.provider ? createProvider(config.provider) : null;
  const proj = await openProject(s, dir);
  s.designSpec = await loadDesignSpec(proj.root) ?? null;
  console.log(`Opened ${proj.root}`);
  console.log(`Schematics: ${proj.schematics.length}`);
  if (s.activeSchematic) console.log(`Active: ${s.activeSchematic}`);
}
async function cmdSpec(s, ask, rest) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.");
    return;
  }
  const sub = (rest[0] ?? "").trim().toLowerCase();
  if (!sub || sub === "show") {
    if (!s.designSpec) console.log("(no design spec set)");
    else console.log(JSON.stringify(s.designSpec, null, 2));
    console.log("\nUse /spec set to run the intake wizard.");
    return;
  }
  if (sub === "set" || sub === "wizard") {
    const spec = await ensureDesignSpec({ session: s, ask, mode: "basic", force: true });
    console.log("Saved design spec:");
    console.log(JSON.stringify(spec, null, 2));
    return;
  }
  if (sub === "clear") {
    s.designSpec = null;
    await clearDesignSpec(s.project.root);
    console.log("Cleared design spec.");
    return;
  }
  if (sub === "defaults") {
    const spec = defaultDesignSpec();
    s.designSpec = spec;
    await persistDesignSpec(s.project.root, spec);
    console.log("Wrote default design spec.");
    return;
  }
  console.log("Usage: /spec [show|set|clear|defaults]");
}
function cmdStatus(s) {
  console.log(
    formatStatus({
      cwd: s.cwd,
      projectRoot: s.project?.root,
      proFile: s.project?.proFile,
      schematics: s.project ? String(s.project.schematics.length) : null,
      activeSchematic: s.activeSchematic,
      lastPlanId: s.plan?.id,
      lastApplyAt: s.lastApply?.createdAt
    })
  );
}
function cmdFiles(s) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.");
    return;
  }
  if (s.project.schematics.length === 0) {
    console.log("No .kicad_sch files found.");
    return;
  }
  for (const f of s.project.schematics) {
    const marker = f === s.activeSchematic ? "*" : " ";
    console.log(`${marker} ${f}`);
  }
}
async function cmdPlan(s, request, ask) {
  if (!s.project) throw new Error("No project open. Use /open <path>.");
  if (!s.activeSchematic) throw new Error("No active schematic. Use /open <path> and /files to select one.");
  try {
    if (!s.designSpec && s.project) s.designSpec = await loadDesignSpec(s.project.root) ?? null;
  } catch {
  }
  setStatus("Planning: questions");
  const questionnaire = await callQuestionnaire(s, request);
  let contextAnswers = "";
  if (questionnaire.questions.length) {
    console.log(chalk2.cyan("\n=== Question Phase ==="));
    if (questionnaire.intro.trim()) console.log(questionnaire.intro.trim());
    for (let i = 0; i < questionnaire.questions.length; i++) {
      const q = questionnaire.questions[i];
      const why = (q.why ?? "").trim();
      const def = (q.default ?? "").trim();
      console.log(chalk2.cyan(`${i + 1}) ${q.question.trim()}`));
      if (def) console.log(chalk2.dim(`   default: ${def}`));
      if (why) console.log(chalk2.dim(`   why: ${why}`));
    }
    const lines = [];
    for (let i = 0; i < questionnaire.questions.length; i++) {
      const q = questionnaire.questions[i];
      console.log(chalk2.cyan(`
Q${i + 1}/${questionnaire.questions.length}: ${q.question.trim()}`));
      const def = (q.default ?? "").trim();
      const prompt = def ? `Answer${fmtDefault(def)}: ` : "Answer: ";
      const raw = await ask(prompt);
      const ans = String(raw ?? "").trim();
      const finalAns = ans || def;
      console.log(chalk2.dim(`A${i + 1}/${questionnaire.questions.length}: ${finalAns || ""}`));
      lines.push(`- ${q.id}: ${finalAns || "(no answer)"}`);
    }
    contextAnswers = lines.join("\n");
  }
  setStatus("Planning: blueprint");
  const blueprint0 = await callBlueprint(s, request, { contextAnswers });
  let blueprint = enforceRequiredBlueprintParts({ request, blueprint: blueprint0 });
  setStatus("Planning: archetype");
  blueprint = await enforceTwoDigit7SegCounterBlueprintParts({ session: s, request, blueprint });
  setStatus("Planning: resolve parts");
  const resolved = await resolveBlueprintParts({ session: s, blueprint });
  const sanitized = await sanitizeResolvedPartRefs({ session: s, parts: resolved.parts });
  const renameNotes = Array.from(sanitized.refMap.entries()).map(([from, to]) => `Ref collision: ${from} -> ${to}`);
  assertResolverCoverageOrThrow({ request, resolvedParts: sanitized.parts, resolverNotes: [...resolved.notes, ...renameNotes] });
  setStatus("Planning: model ops");
  const plan0 = await callPlanner(s, request, "plan", {
    resolvedParts: sanitized.parts,
    resolverNotes: [...resolved.notes, ...renameNotes],
    contextAnswers
  });
  let plan = enforceResolvedPartsOnPlan(plan0, sanitized.parts);
  plan = dedupeCreationOps(plan);
  const plannedRefs = new Set(sanitized.parts.map((p) => p.ref));
  setStatus("Planning: augment wiring");
  plan = await augmentRoleBasedWiring({ session: s, plan, plannedParts: sanitized.parts });
  plan = await augmentTwoDigit7SegCounterWiring({ session: s, plan, plannedParts: sanitized.parts });
  setStatus("Planning: sanitize ops");
  plan = await filterDanglingConnectPinNetOps({ session: s, plan, plannedRefs });
  plan = await filterDanglingRefOps({ session: s, plan, plannedRefs });
  plan = await filterInvalidRenameNetOps({ session: s, plan });
  plan = await filterAndFixInvalidConnectPinNetOps({ session: s, plan, plannedParts: sanitized.parts });
  setStatus("Planning: footprints");
  plan = await validateAndFixFootprintsInPlan({ projectRoot: s.project.root, plan, resolvedParts: sanitized.parts });
  plan = await normalizeAddPassiveFootprints({ projectRoot: s.project.root, plan });
  plan = await autofillMissingFootprintsInPlan({ session: s, plan, plannedParts: sanitized.parts });
  setStatus("Planning: symbol fixes");
  plan = await fixTransistorSymbolFootprintMismatch({ session: s, plan });
  setStatus("Planning: finalize");
  plan = await dropCreationOpsForExistingRefs({ session: s, plan });
  plan = await dropOpsReferencingUnknownRefs({ session: s, plan });
  const fixes = s.project ? await normalizePlanSymbolLibIds({ projectRoot: s.project.root, plan }) : { fixes: [], unresolved: [] };
  const id = `${timestamp()}`;
  s.plan = { id, createdAt: (/* @__PURE__ */ new Date()).toISOString(), json: plan };
  s.history.push({ role: "user", content: request });
  s.history.push({ role: "assistant", content: JSON.stringify(plan) });
  console.log(formatPlan(plan));
  if (fixes.fixes.length) {
    for (const f of fixes.fixes.slice(0, 8)) console.log(chalk2.dim(`Resolved ${f.ref}: ${f.from} -> ${f.to}`));
    if (fixes.fixes.length > 8) console.log(chalk2.dim(`Resolved ${fixes.fixes.length - 8} more symbols...`));
  }
  if (plan.ops.length) console.log(chalk2.dim(`
Run /apply to execute plan ${id}`));
}
function planContextDir(s) {
  const root = s.project?.root ?? s.cwd;
  return path10.join(root, "kikrab-context");
}
function hasPathSep(p) {
  return p.includes("/") || p.includes("\\");
}
async function cmdPlanSave(s, name) {
  if (!s.plan) throw new Error("No plan in memory. Use /plan <request> first.");
  const dir = planContextDir(s);
  const defaultName = `plan-${s.plan.id}.json`;
  const base = name && name.trim() || defaultName;
  const filePath = hasPathSep(base) ? path10.resolve(s.cwd, base) : path10.join(dir, base);
  const payload = JSON.stringify(s.plan, null, 2);
  await writeText(filePath, payload);
  console.log(`Saved plan to ${filePath}`);
}
async function cmdPlanLoad(s, p) {
  const dir = planContextDir(s);
  const base = p && p.trim() || "";
  if (!base) {
    console.log("Usage: /plan load <path.json>");
    console.log(`Tip: saved plans default to ${dir}`);
    return;
  }
  const filePath = hasPathSep(base) ? path10.resolve(s.cwd, base) : path10.join(dir, base);
  const txt = await readText(filePath);
  let parsed;
  try {
    parsed = JSON.parse(txt);
  } catch (e) {
    throw new Error(`Invalid JSON in ${filePath}`);
  }
  if (parsed && typeof parsed === "object" && parsed.json && typeof parsed.json === "object") {
    const plan2 = PlanSchema.parse(parsed.json);
    const id2 = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id : `${timestamp()}`;
    const createdAt = typeof parsed.createdAt === "string" && parsed.createdAt.trim() ? parsed.createdAt : (/* @__PURE__ */ new Date()).toISOString();
    s.plan = { id: id2, createdAt, json: plan2 };
    console.log(`Loaded plan ${id2} from ${filePath}`);
    return;
  }
  const plan = PlanSchema.parse(parsed);
  const id = `${timestamp()}`;
  s.plan = { id, createdAt: (/* @__PURE__ */ new Date()).toISOString(), json: plan };
  console.log(`Loaded plan ${id} from ${filePath}`);
}
async function cmdApply(s, planId) {
  if (!s.project) throw new Error("No project open");
  if (!s.plan) throw new Error("No plan in memory. Use /plan <request> first.");
  if (planId && planId !== s.plan.id) throw new Error(`Only last plan is available in-memory (last: ${s.plan.id})`);
  const plan = PlanSchema.parse(s.plan.json);
  if (plan.ops.length === 0) {
    console.log("Plan has no ops to apply.");
    return;
  }
  setStatus("Apply: preflight + write");
  const out = await applyOps({ projectRoot: s.project.root, activeSchematic: s.activeSchematic, ops: plan.ops, validateWithKiCadCli: true });
  setStatus("Apply: done");
  s.lastApply = { createdAt: (/* @__PURE__ */ new Date()).toISOString(), backups: out.backups, diffs: out.diffs };
  await persistLastApply(s.project.root, s.lastApply);
  for (const sum of out.summaries) console.log(sum);
  for (const d of out.diffs) {
    console.log(chalk2.bold(`
Diff: ${d.file}`));
    console.log(d.diff);
  }
  if (out.backups.length) console.log(chalk2.dim(`Backups saved under ${path10.join(s.project.root, ".kikrab", "backups")}`));
}
function cmdDiff(s) {
  if (!s.lastApply) {
    console.log("No diff available. Apply a plan first.");
    return;
  }
  for (const d of s.lastApply.diffs) {
    console.log(chalk2.bold(`Diff: ${d.file}`));
    console.log(d.diff);
  }
}
async function cmdUndo(s) {
  if (!s.project) throw new Error("No project open");
  const rec = s.lastApply ?? await loadLastApply(s.project.root);
  if (!rec) throw new Error("No last apply record found");
  for (const b of rec.backups) {
    const dst = path10.join(s.project.root, b.file);
    const backup = b.backupPath;
    if (!await pathExists(backup)) throw new Error(`Missing backup file: ${backup}`);
    const txt = await readText(backup);
    await writeText(dst, txt);
  }
  console.log("Restored last backups.");
}
function cmdOps(s) {
  if (!s.plan) {
    console.log("No plan in memory.");
    return;
  }
  console.log(JSON.stringify(s.plan.json, null, 2));
}
async function cmdConfig(s) {
  console.log(JSON.stringify(redactConfig(s.config), null, 2));
}
async function cmdFootprintsSearch(query) {
  const hits = await searchFootprints({ query, limit: 50 });
  if (hits.length === 0) {
    console.log("No local footprints found (or KiCad libs not detected).");
    return;
  }
  for (const h of hits) console.log(h);
}
async function cmdLibs(s) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.");
    return;
  }
  const syms = await discoverSymbolLibs({ projectRoot: s.project.root });
  const fps = await discoverFootprintLibs({ projectRoot: s.project.root });
  console.log(`SymbolLibs: ${syms.length}`);
  for (const l of syms.slice(0, 25)) console.log(`- ${l.name}	${l.absPath}`);
  if (syms.length > 25) console.log(`... (${syms.length - 25} more)`);
  console.log(`
FootprintLibs: ${fps.length}`);
  for (const l of fps.slice(0, 25)) console.log(`- ${l.name}	${l.absPath}`);
  if (fps.length > 25) console.log(`... (${fps.length - 25} more)`);
}
async function cmdSymbolsSearch(s, query) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.");
    return;
  }
  const hits = await searchSymbols({ projectRoot: s.project.root, query, limit: 50 });
  if (hits.length === 0) {
    console.log("No symbols found.");
    return;
  }
  for (const h of hits) console.log(h.libId);
}
async function cmdSymbolsPins(s, libId) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.");
    return;
  }
  const parts = libId.split(":", 2);
  const lib = parts[0];
  const name = parts[1];
  if (!lib || !name) {
    console.log("Usage: /symbols pins <Lib:Symbol>");
    return;
  }
  const libs = await discoverSymbolLibs({ projectRoot: s.project.root });
  const entry = libs.find((l) => l.name === lib);
  if (!entry) {
    console.log(`Symbol library not found: ${lib}`);
    return;
  }
  const txt = await readText(entry.absPath);
  const def = extractSymbolDefFromLibText(txt, name, 1);
  if (!def) {
    console.log(`Symbol not found: ${libId}`);
    return;
  }
  for (const p of def.pins) {
    const nm = p.name ?? "";
    console.log(`${p.number}	${nm}	(at ${p.at.x} ${p.at.y} ${p.at.angle})`);
  }
}
function parseCommand(line) {
  const trimmed = line.trim();
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].slice(1);
  const rest = parts.slice(1);
  return { cmd, rest, raw: trimmed };
}
async function runRepl() {
  const cwd = process.cwd();
  const { config } = await loadConfig({ projectDir: cwd });
  const provider = config.provider ? createProvider(config.provider) : null;
  const s = createSession({ cwd, config, provider });
  await tryAutoOpen(s);
  console.log(chalk2.bold("KiKrab"), chalk2.dim("(KiCad schematic planner)"));
  console.log(chalk2.dim("Type /help for commands"));
  if (!s.provider) {
    console.log(chalk2.yellow("No provider configured. Create ~/.config/kikrab/config.json"));
  }
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    historySize: 1e3,
    terminal: true
  });
  let buf = [];
  const ask = (prompt) => new Promise((resolve) => {
    rl.question(prompt, (answer) => resolve(String(answer ?? "")));
  });
  const setPrompt = () => rl.setPrompt(promptLabel(s));
  setPrompt();
  rl.prompt();
  rl.on("line", async (line) => {
    const l = line;
    if (l.endsWith("\\")) {
      buf.push(l.slice(0, -1));
      rl.setPrompt(chalk2.cyan("... "));
      rl.prompt();
      return;
    }
    const full = [...buf, l].join("\n");
    buf = [];
    setPrompt();
    try {
      const t = full.trim();
      if (!t) {
        rl.prompt();
        return;
      }
      if (t.startsWith("/")) {
        const { cmd, rest } = parseCommand(t);
        if (cmd === "help") console.log(HELP);
        else if (cmd === "exit") rl.close();
        else if (cmd === "open") await cmdOpen(s, rest[0]);
        else if (cmd === "status") cmdStatus(s);
        else if (cmd === "files") cmdFiles(s);
        else if (cmd === "plan" && rest[0] === "save") await cmdPlanSave(s, rest.slice(1).join(" "));
        else if (cmd === "plan" && rest[0] === "load") await cmdPlanLoad(s, rest.slice(1).join(" "));
        else if (cmd === "plan") await cmdPlan(s, rest.join(" "), ask);
        else if (cmd === "apply") await cmdApply(s, rest[0]);
        else if (cmd === "diff") cmdDiff(s);
        else if (cmd === "undo") await cmdUndo(s);
        else if (cmd === "ops") cmdOps(s);
        else if (cmd === "config") await cmdConfig(s);
        else if (cmd === "spec") await cmdSpec(s, ask, rest);
        else if (cmd === "libs") await cmdLibs(s);
        else if (cmd === "symbols" && rest[0] === "search") await cmdSymbolsSearch(s, rest.slice(1).join(" "));
        else if (cmd === "symbols" && rest[0] === "pins") await cmdSymbolsPins(s, rest.slice(1).join(" "));
        else if (cmd === "footprints" && rest[0] === "search") await cmdFootprintsSearch(rest.slice(1).join(" "));
        else console.log(`Unknown command: /${cmd}`);
        rl.prompt();
        return;
      }
      await cmdPlan(s, t, ask);
      rl.prompt();
    } catch (e) {
      if (e instanceof ZodError) {
        const issues = e.issues.slice(0, 10).map((iss) => {
          const p = iss.path.length ? iss.path.map(String).join(".") : "(root)";
          return `${p}: ${iss.message}`;
        }).join("\n");
        const more = e.issues.length > 10 ? `
... and ${e.issues.length - 10} more` : "";
        console.error(chalk2.red(`Invalid JSON from model (schema mismatch).
${issues}${more}`));
      } else {
        console.error(chalk2.red(e instanceof Error ? e.message : String(e)));
      }
      rl.prompt();
    }
  });
  rl.on("close", () => {
    console.log(chalk2.dim("bye"));
  });
}
async function initCliSession(opts) {
  const cwd = opts?.cwd ?? process.cwd();
  const { config } = await loadConfig({ projectDir: cwd });
  const provider = config.provider ? createProvider(config.provider) : null;
  const s = createSession({ cwd, config, provider });
  await tryAutoOpen(s);
  return s;
}
async function handleCliLine(opts) {
  const s = opts.session;
  const full = opts.line;
  const t = full.trim();
  if (!t) return { ok: true };
  if (t.startsWith("/")) {
    const { cmd, rest } = parseCommand(t);
    if (cmd === "help") console.log(HELP);
    else if (cmd === "exit") return { ok: true, exit: true };
    else if (cmd === "open") await cmdOpen(s, rest[0]);
    else if (cmd === "status") cmdStatus(s);
    else if (cmd === "files") cmdFiles(s);
    else if (cmd === "plan" && rest[0] === "save") await cmdPlanSave(s, rest.slice(1).join(" "));
    else if (cmd === "plan" && rest[0] === "load") await cmdPlanLoad(s, rest.slice(1).join(" "));
    else if (cmd === "plan") await cmdPlan(s, rest.join(" "), opts.ask);
    else if (cmd === "apply") await cmdApply(s, rest[0]);
    else if (cmd === "diff") cmdDiff(s);
    else if (cmd === "undo") await cmdUndo(s);
    else if (cmd === "ops") cmdOps(s);
    else if (cmd === "config") await cmdConfig(s);
    else if (cmd === "spec") await cmdSpec(s, opts.ask, rest);
    else if (cmd === "libs") await cmdLibs(s);
    else if (cmd === "symbols" && rest[0] === "search") await cmdSymbolsSearch(s, rest.slice(1).join(" "));
    else if (cmd === "symbols" && rest[0] === "pins") await cmdSymbolsPins(s, rest.slice(1).join(" "));
    else if (cmd === "footprints" && rest[0] === "search") await cmdFootprintsSearch(rest.slice(1).join(" "));
    else console.log(`Unknown command: /${cmd}`);
    return { ok: true };
  }
  await cmdPlan(s, t, opts.ask);
  return { ok: true };
}
var QuestionnaireSchema, statusHook;
var init_repl = __esm({
  "kikrab/src/cli/repl.ts"() {
    "use strict";
    init_load();
    init_providers();
    init_prompt();
    init_session();
    init_parse();
    init_schema2();
    init_format();
    init_help();
    init_parse2();
    init_schematic();
    init_fs();
    init_execute();
    init_footprints();
    init_time();
    init_libs();
    init_symbols();
    init_symbols2();
    QuestionnaireSchema = z4.object({
      intro: z4.string().default(""),
      questions: z4.array(
        z4.object({
          id: z4.string().min(1),
          question: z4.string().min(1),
          default: z4.string().optional(),
          why: z4.string().min(1).optional()
        }).passthrough()
      ).max(6).default([])
    }).passthrough();
    statusHook = null;
  }
});

// kikrab/src/cli/tui.ts
var tui_exports = {};
__export(tui_exports, {
  runTui: () => runTui
});
import fs6 from "fs";
import os5 from "os";
import path11 from "path";
import { fileURLToPath } from "url";
import blessed from "neo-blessed";
function escTags(s) {
  return s.replaceAll("{", "\\{").replaceAll("}", "\\}");
}
function looksLikeUnifiedDiff(text) {
  return text.includes("\n+++ ") && text.includes("\n--- ");
}
function colorizeDiffLine(line) {
  if (line.startsWith("+++ ") || line.startsWith("--- ")) return `{bold}${escTags(line)}{/bold}`;
  if (line.startsWith("@@")) return `{cyan-fg}${escTags(line)}{/cyan-fg}`;
  if (line.startsWith("+")) return `{green-fg}${escTags(line)}{/green-fg}`;
  if (line.startsWith("-")) return `{red-fg}${escTags(line)}{/red-fg}`;
  if (line.startsWith("Index:") || line.startsWith("====")) return `{bold}${escTags(line)}{/bold}`;
  return escTags(line);
}
function renderMaybeDiff(text) {
  if (!looksLikeUnifiedDiff(text)) return escTags(text);
  return text.split(/\r?\n/).map(colorizeDiffLine).join("\n");
}
async function runTui() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const mod = await Promise.resolve().then(() => (init_repl(), repl_exports));
    return await mod.runRepl();
  }
  const screen = blessed.screen({
    smartCSR: true,
    fullUnicode: false,
    dockBorders: true,
    title: "KiKrab",
    // Required for mouse wheel events in many Windows terminals.
    mouse: true
  });
  try {
    ;
    screen.enableMouse?.();
  } catch {
  }
  try {
    const prog = screen.program;
    if (prog) {
      prog.setMouse?.({ vt200Mouse: true, sgrMouse: true }, true);
    }
  } catch {
  }
  try {
    ;
    screen.program?.showCursor?.();
  } catch {
  }
  screen.on("resize", () => {
    try {
      screen.render();
    } catch {
    }
  });
  let busy = false;
  let statusMsg = "Idle";
  const spinnerFrames = ["|", "/", "-", "\\"];
  let spinIdx = 0;
  let modalOpen = false;
  let pendingAsk = null;
  let askHintShown = false;
  let editorOpen = false;
  let cmdBuf = "";
  const PASTE_DEBOUNCE_MS = 50;
  let lastCharTime = 0;
  const header = blessed.box({
    top: 0,
    left: 0,
    height: 1,
    width: "100%",
    tags: true,
    style: { fg: "white", bg: "blue" },
    content: " KiKrab "
  });
  const footer = blessed.box({
    bottom: 0,
    left: 0,
    height: 1,
    width: "100%",
    tags: true,
    style: { fg: "white", bg: "blue" },
    content: " "
  });
  const output = blessed.log({
    top: 1,
    left: 0,
    bottom: 3,
    width: "100%",
    tags: true,
    keys: true,
    vi: true,
    mouse: true,
    scrollable: true,
    alwaysScroll: false,
    scrollback: 8e3,
    scrollbar: {
      ch: " ",
      track: { bg: "gray" },
      style: { bg: "cyan" }
    },
    border: { type: "line" },
    label: " Output "
  });
  const palette = blessed.list({
    top: 3,
    left: "center",
    width: "70%",
    height: "50%",
    border: { type: "line" },
    label: " Commands ",
    keys: true,
    mouse: true,
    hidden: true,
    tags: true,
    style: {
      selected: { bg: "cyan", fg: "black" },
      item: { fg: "white" },
      border: { fg: "cyan" }
    }
  });
  const input = blessed.box({
    bottom: 1,
    left: 0,
    height: 3,
    width: "100%",
    // Make focusable so the terminal cursor can live here.
    keys: true,
    mouse: true,
    border: { type: "line" },
    label: " Command ",
    scrollbar: { ch: " " },
    style: {
      fg: "white",
      bg: "black",
      border: { fg: "white" },
      focus: { fg: "white", bg: "black", border: { fg: "cyan" } }
    }
  });
  screen.append(header);
  screen.append(output);
  screen.append(input);
  screen.append(footer);
  screen.append(palette);
  const scrollOutput = (delta) => {
    try {
      ;
      output.scroll?.(delta);
      screen.render();
    } catch {
    }
  };
  output.on("wheelup", () => scrollOutput(-1));
  output.on("wheeldown", () => scrollOutput(1));
  const inBox = (el, data) => {
    try {
      const lpos = el?.lpos;
      if (!lpos) return false;
      const x = Number(data?.x);
      const y = Number(data?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      return x >= lpos.xi && x <= lpos.xl && y >= lpos.yi && y <= lpos.yl;
    } catch {
      return false;
    }
  };
  screen.on("wheelup", (data) => {
    if (inBox(output, data)) scrollOutput(-1);
  });
  screen.on("wheeldown", (data) => {
    if (inBox(output, data)) scrollOutput(1);
  });
  screen.key(["pageup", "C-u"], () => scrollOutput(-10));
  screen.key(["pagedown", "C-d"], () => scrollOutput(10));
  screen.key(["S-up"], () => scrollOutput(-1));
  screen.key(["S-down"], () => scrollOutput(1));
  const renderCommand = () => {
    try {
      if (editorOpen) return;
      const tabc = String(screen.tabc ?? " ");
      const raw = cmdBuf.replace(/\t/g, tabc);
      const lpos = input.lpos ?? input._getCoords?.();
      const screenWidth = Number(screen.width ?? screen.cols ?? 80);
      const fullWidth = lpos ? Number(lpos.xl - lpos.xi) : screenWidth;
      const avail = Math.max(1, fullWidth - 3);
      const shown = raw.length > avail ? raw.slice(-avail) : raw;
      input.setContent?.(shown);
      input.focus();
      screen.program?.showCursor?.();
      try {
        const lpos2 = input.lpos ?? input._getCoords?.();
        if (lpos2) {
          const ileft = Number(input.ileft ?? 0);
          const itop = Number(input.itop ?? 0);
          const x = lpos2.xi + ileft + Math.max(0, shown.length);
          const y = lpos2.yi + itop;
          screen.program?.cup?.(y, x);
        }
      } catch {
      }
    } catch {
    }
  };
  async function openMultilineEditor(initial) {
    return await new Promise((resolve) => {
      editorOpen = true;
      const box = blessed.box({
        parent: screen,
        top: "center",
        left: "center",
        width: "90%",
        height: "80%",
        border: { type: "line" },
        label: " Edit (Ctrl+S to run, Esc to cancel) ",
        style: { border: { fg: "cyan" } }
      });
      const ta = blessed.textarea({
        parent: box,
        top: 0,
        left: 0,
        width: "100%",
        height: "100%",
        keys: true,
        mouse: true,
        // We'll call readInput() explicitly once.
        inputOnFocus: false,
        vi: true,
        scrollbar: { ch: " " },
        style: { fg: "white", bg: "black" }
      });
      try {
        ;
        ta.readEditor = () => {
        };
      } catch {
      }
      ta.setValue(initial);
      ta.focus();
      try {
        ;
        ta.readInput?.();
      } catch {
      }
      ta.key(["return"], () => {
        try {
          if (!ta._reading) return;
          ta._listener?.("\n", { name: "enter" });
        } catch {
        }
      });
      try {
        ;
        screen.program?.showCursor?.();
      } catch {
      }
      screen.render();
      const cleanup = () => {
        editorOpen = false;
        box.destroy();
        screen.render();
      };
      ta.key(["escape"], () => {
        cleanup();
        resolve(null);
      });
      ta.key(["C-s"], () => {
        const v = String(ta.getValue() ?? "");
        cleanup();
        resolve(v);
      });
    });
  }
  const writeLine = (s) => {
    output.add(renderMaybeDiff(s));
    screen.render();
    renderCommand();
  };
  const writeTagged = (s) => {
    output.add(s);
    screen.render();
    renderCommand();
  };
  const writeErr = (s) => {
    output.add(`{red-fg}${escTags(s)}{/red-fg}`);
    screen.render();
    renderCommand();
  };
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args2) => {
    const msg = args2.map((a) => typeof a === "string" ? a : JSON.stringify(a)).join(" ");
    writeLine(msg);
  };
  console.error = (...args2) => {
    const msg = args2.map((a) => typeof a === "string" ? a : JSON.stringify(a)).join(" ");
    writeErr(msg);
  };
  try {
    process.on("uncaughtException", (e) => {
      const msg = e instanceof Error ? e.stack || e.message : String(e);
      writeErr(`uncaughtException: ${msg}`);
    });
    process.on("unhandledRejection", (e) => {
      const msg = e instanceof Error ? e.stack || e.message : String(e);
      writeErr(`unhandledRejection: ${msg}`);
    });
  } catch {
  }
  const setBusy = (b) => {
    busy = b;
    if (!busy) statusMsg = "Idle";
  };
  const setStatus2 = (msg) => {
    statusMsg = msg;
  };
  setStatusHook(setStatus2);
  const timer = setInterval(() => {
    const spin = busy ? spinnerFrames[spinIdx % spinnerFrames.length] : " ";
    if (busy) spinIdx++;
    footer.setContent(` ${escTags(spin + " " + statusMsg)}`);
    screen.render();
    renderCommand();
  }, 120);
  const hidePalette = () => {
    if (palette.hidden) return;
    palette.hide();
    renderCommand();
    screen.render();
  };
  const showPalette = (filter) => {
    const f = filter.trim().toLowerCase();
    const items = COMMANDS.filter((c) => !f ? true : c.usage.toLowerCase().includes(f) || c.desc.toLowerCase().includes(f)).map(
      (c) => `${c.usage}  {gray-fg}${escTags(c.desc)}{/gray-fg}`
    );
    palette.setItems(items.length ? items : ["(no matches)"]);
    palette.select(0);
    palette.show();
    palette.focus();
    screen.render();
  };
  const applyPaletteSelection = () => {
    const idx = palette.selected;
    const raw = palette.getItem(idx)?.content ?? "";
    const usage = raw.split("  ")[0] ?? "";
    if (!usage.startsWith("/")) return;
    cmdBuf = usage + " ";
    renderCommand();
    hidePalette();
    screen.render();
  };
  palette.on("select", () => applyPaletteSelection());
  const session = await initCliSession({ cwd: process.cwd() });
  const ask = async (promptText) => {
    hidePalette();
    const wasBusy = busy;
    setBusy(false);
    modalOpen = true;
    const p = String(promptText ?? "").trim();
    if (p && p.toLowerCase() !== "answer:" && p !== ">" && p !== ">:") {
      writeLine(`QUESTION: ${p}`);
    }
    if (!askHintShown) {
      writeLine("Type your answer in the Command box, then press Enter. Esc skips. Ctrl+E opens multiline editor.");
      askHintShown = true;
    }
    cmdBuf = "";
    renderCommand();
    screen.render();
    const ans = await new Promise((resolve) => {
      pendingAsk = { resolve, wasBusy };
    });
    pendingAsk = null;
    modalOpen = false;
    if (wasBusy) setBusy(true);
    return ans;
  };
  const runLine = async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    hidePalette();
    setBusy(true);
    setStatus2(`Running ${trimmed.split(/\s+/)[0]}`);
    try {
      const r = await handleCliLine({ session, line: trimmed, ask });
      if (r.exit) {
        writeErr(`Exiting (requested by command): ${trimmed}`);
        clearInterval(timer);
        setStatusHook(null);
        console.log = origLog;
        console.error = origErr;
        screen.destroy();
        process.exit(0);
      }
    } catch (e) {
      writeErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      renderCommand();
    }
  };
  const openEditorFromCommandBox = async () => {
    if (editorOpen) return;
    const edited = await openMultilineEditor(cmdBuf);
    if (edited === null) {
      renderCommand();
      screen.render();
      return;
    }
    cmdBuf = "";
    renderCommand();
    screen.render();
    if (pendingAsk) {
      const r = pendingAsk.resolve;
      const wasBusy = pendingAsk.wasBusy;
      pendingAsk = null;
      modalOpen = false;
      if (wasBusy) setBusy(true);
      writeTagged(`{bold}{cyan-fg}> ${escTags(String(edited ?? "").slice(0, 200) || "(empty)")}{/cyan-fg}{/bold}`);
      r(String(edited ?? ""));
      return;
    }
    writeTagged(`{bold}{cyan-fg}> ${escTags(String(edited).slice(0, 200))}{/cyan-fg}{/bold}`);
    await runLine(edited);
  };
  screen.on("keypress", async (ch, key) => {
    try {
      if (editorOpen) return;
      const inAsk = Boolean(pendingAsk) || modalOpen;
      const name = String(key?.name ?? "");
      if (name === "pageup") {
        try {
          ;
          output.scroll?.(-10);
          screen.render();
        } catch {
        }
        return;
      }
      if (name === "pagedown") {
        try {
          ;
          output.scroll?.(10);
          screen.render();
        } catch {
        }
        return;
      }
      if (key?.shift && (name === "up" || name === "down")) {
        try {
          ;
          output.scroll?.(name === "up" ? -1 : 1);
          screen.render();
        } catch {
        }
        return;
      }
      if (inAsk && !palette.hidden) {
        hidePalette();
      }
      if (!palette.hidden) return;
      try {
        input.focus();
        screen.program?.showCursor?.();
      } catch {
      }
      const seq = typeof key?.sequence === "string" ? key.sequence : typeof ch === "string" ? ch : "";
      if (!inAsk && key?.ctrl && name === "p") {
        showPalette(cmdBuf.trim());
        return;
      }
      if (key?.ctrl && (name === "e" || name === "enter" || name === "return")) {
        await openEditorFromCommandBox();
        return;
      }
      if (name === "enter" || name === "return") {
        const now = Date.now();
        if (lastCharTime > 0 && now - lastCharTime < PASTE_DEBOUNCE_MS && cmdBuf.length > 0) {
          cmdBuf += " ";
          renderCommand();
          screen.render();
          return;
        }
        const trimmed = cmdBuf.trimEnd();
        cmdBuf = "";
        renderCommand();
        screen.render();
        if (pendingAsk) {
          const r = pendingAsk.resolve;
          const wasBusy = pendingAsk.wasBusy;
          pendingAsk = null;
          modalOpen = false;
          if (wasBusy) setBusy(true);
          writeTagged(`{bold}{cyan-fg}> ${escTags(trimmed || "(empty)")}{/cyan-fg}{/bold}`);
          r(trimmed);
          return;
        }
        if (!trimmed.trim()) return;
        writeTagged(`{bold}{cyan-fg}> ${escTags(trimmed)}{/cyan-fg}{/bold}`);
        await runLine(trimmed);
        return;
      }
      if (name === "backspace") {
        cmdBuf = cmdBuf.slice(0, -1);
        renderCommand();
        screen.render();
        return;
      }
      if (name === "escape") {
        hidePalette();
        return;
      }
      if (name === "tab") {
        return;
      }
      if (key?.ctrl || key?.meta) return;
      if (seq) {
        const cleaned = String(seq).replace(/\r/g, "").replace(/\n/g, "");
        if (!cleaned) return;
        cmdBuf += cleaned;
        lastCharTime = Date.now();
        renderCommand();
        screen.render();
      }
    } catch (e) {
      writeErr(e instanceof Error ? e.stack || e.message : String(e));
    }
  });
  screen.key(["C-c"], () => {
    clearInterval(timer);
    setStatusHook(null);
    console.log = origLog;
    console.error = origErr;
    screen.destroy();
    process.exit(0);
  });
  screen.key(["escape"], () => {
    if (pendingAsk) {
      const r = pendingAsk.resolve;
      const wasBusy = pendingAsk.wasBusy;
      pendingAsk = null;
      modalOpen = false;
      try {
        ;
        input.setValue?.("");
        input.focus();
        screen.render();
      } catch {
      }
      if (wasBusy) setBusy(true);
      r("");
      return;
    }
    if (!palette.hidden) {
      hidePalette();
      input.focus();
      screen.render();
    }
  });
  try {
    const thisDir = path11.dirname(fileURLToPath(import.meta.url));
    const artPath = path11.resolve(thisDir, "..", "..", "..", "kikrab_asciiart.txt");
    if (fs6.existsSync(artPath)) {
      const art = fs6.readFileSync(artPath, "utf-8");
      for (const line of art.split(/\r?\n/)) {
        writeTagged(`{cyan-fg}${escTags(line)}{/cyan-fg}`);
      }
    }
  } catch {
  }
  writeLine(`KiKrab TUI started (${os5.platform()} ${process.version}).`);
  writeLine("Tip: Ctrl+P opens command palette. Enter runs. Ctrl+E opens multiline editor.");
  input.focus();
  renderCommand();
  screen.render();
}
var COMMANDS;
var init_tui = __esm({
  "kikrab/src/cli/tui.ts"() {
    "use strict";
    init_repl();
    COMMANDS = [
      { usage: "/help", desc: "Show help" },
      { usage: "/open <path>", desc: "Open KiCad project" },
      { usage: "/status", desc: "Show status" },
      { usage: "/files", desc: "List schematics" },
      { usage: "/plan <request>", desc: "Generate plan" },
      { usage: "/plan save [name.json]", desc: "Save last plan" },
      { usage: "/plan load <path.json>", desc: "Load plan JSON" },
      { usage: "/apply", desc: "Apply last plan" },
      { usage: "/diff", desc: "Show last diff" },
      { usage: "/undo", desc: "Undo last apply" },
      { usage: "/ops", desc: "Show ops JSON" },
      { usage: "/spec", desc: "Design preferences" },
      { usage: "/spec set", desc: "Run spec wizard" },
      { usage: "/libs", desc: "List libs" },
      { usage: "/symbols search <q>", desc: "Search symbols" },
      { usage: "/symbols pins <Lib:Symbol>", desc: "Show symbol pins" },
      { usage: "/footprints search <q>", desc: "Search footprints" },
      { usage: "/exit", desc: "Quit" }
    ];
  }
});

// kikrab/src/cli/tui_opentui.tsx
var tui_opentui_exports = {};
__export(tui_opentui_exports, {
  runTuiOpenTUI: () => runTuiOpenTUI
});
import { effect as _$effect } from "@opentui/solid";
import { createComponent as _$createComponent } from "@opentui/solid";
import { use as _$use } from "@opentui/solid";
import { insertNode as _$insertNode } from "@opentui/solid";
import { insert as _$insert } from "@opentui/solid";
import { setProp as _$setProp } from "@opentui/solid";
import { createElement as _$createElement } from "@opentui/solid";
import fs7 from "fs";
import os6 from "os";
import path12 from "path";
import { fileURLToPath as fileURLToPath2 } from "url";
import { render, useKeyboard, useTerminalDimensions, useRenderer } from "@opentui/solid";
import { RGBA, createCliRenderer } from "@opentui/core";
import { createSignal, createEffect, For, onCleanup, onMount } from "solid-js";
function colorForLine(line) {
  switch (line.kind) {
    case "user":
      return colors.cyan;
    case "error":
      return colors.red;
    case "info":
      return colors.textMuted;
    case "diff-add":
      return colors.green;
    case "diff-del":
      return colors.red;
    case "diff-hunk":
      return colors.cyan;
    case "diff-header":
      return colors.text;
    case "banner":
      return colors.cyan;
    case "output":
    default:
      return colors.text;
  }
}
function splitDiffLines(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith("+++ ") || raw.startsWith("--- ")) {
      out.push({
        kind: "diff-header",
        text: raw
      });
    } else if (raw.startsWith("@@")) {
      out.push({
        kind: "diff-hunk",
        text: raw
      });
    } else if (raw.startsWith("+")) {
      out.push({
        kind: "diff-add",
        text: raw
      });
    } else if (raw.startsWith("-")) {
      out.push({
        kind: "diff-del",
        text: raw
      });
    } else if (raw.startsWith("Index:") || raw.startsWith("====")) {
      out.push({
        kind: "diff-header",
        text: raw
      });
    } else {
      out.push({
        kind: "output",
        text: raw
      });
    }
  }
  return out;
}
function looksLikeUnifiedDiff2(text) {
  return text.includes("\n+++ ") && text.includes("\n--- ");
}
function App() {
  const dimensions = useTerminalDimensions();
  const renderer = useRenderer();
  const [transcript, setTranscript] = createSignal([{
    kind: "info",
    text: "KiKrab starting..."
  }]);
  const [statusMsg, setStatusMsg] = createSignal("Idle");
  const [busy, setBusy] = createSignal(false);
  const [spinIdx, setSpinIdx] = createSignal(0);
  const [headerText, setHeaderText] = createSignal(" KiKrab ");
  const [inputFocused, setInputFocused] = createSignal(false);
  const [lastKey, setLastKey] = createSignal("");
  const [lastSubmit, setLastSubmit] = createSignal("");
  const [lastSubmitRawLen, setLastSubmitRawLen] = createSignal(0);
  const [lastSubmitRawPreview, setLastSubmitRawPreview] = createSignal("");
  const debugKeys = !!process.env.KIKRAB_TUI_DEBUG;
  const [stdinRaw, setStdinRaw] = createSignal(!!process.stdin?.isRaw);
  const [inputRows, setInputRows] = createSignal(1);
  const maxInputRows = 6;
  createEffect(() => {
    transcript();
    statusMsg();
    busy();
    headerText();
    inputRows();
    try {
      renderer?.requestRender?.();
    } catch {
    }
  });
  const spinnerFrames = ["|", "/", "-", "\\"];
  let scroll;
  let input;
  let sessionRef = null;
  let pendingAsk = null;
  const addLine = (line) => {
    setTranscript((prev) => [...prev, line]);
    try {
      renderer.requestRender();
    } catch {
    }
  };
  const addLines = (lines) => {
    setTranscript((prev) => [...prev, ...lines]);
    try {
      renderer.requestRender();
    } catch {
    }
  };
  const writeLine = (text) => {
    if (looksLikeUnifiedDiff2(text)) {
      addLines(splitDiffLines(text));
    } else {
      for (const line of text.split(/\r?\n/)) {
        addLine({
          kind: "output",
          text: line
        });
      }
    }
  };
  const writeErr = (text) => {
    for (const line of text.split(/\r?\n/)) {
      addLine({
        kind: "error",
        text: line
      });
    }
  };
  const origLog = console.log;
  const origErr = console.error;
  const safeToString = (v) => {
    if (typeof v === "string") return v;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  };
  console.log = (...args2) => {
    const msg = args2.map(safeToString).join(" ");
    writeLine(msg);
  };
  console.error = (...args2) => {
    const msg = args2.map(safeToString).join(" ");
    writeErr(msg);
  };
  setStatusHook((msg) => setStatusMsg(msg));
  const spinTimer = setInterval(() => {
    if (busy()) setSpinIdx((i) => i + 1);
  }, 120);
  const debugTickTimer = debugKeys ? setInterval(() => {
    addLine({
      kind: "info",
      text: `debug tick ${(/* @__PURE__ */ new Date()).toISOString()}`
    });
    try {
      setStdinRaw(!!process.stdin?.isRaw);
    } catch {
    }
  }, 2e3) : null;
  onCleanup(() => {
    clearInterval(spinTimer);
    if (debugTickTimer) clearInterval(debugTickTimer);
    setStatusHook(null);
    console.log = origLog;
    console.error = origErr;
  });
  const focusInput = () => {
    setTimeout(() => {
      if (!input || input.isDestroyed) return;
      setInputFocused(true);
    }, 1);
  };
  const updateInputRows = () => {
    if (!input || input.isDestroyed) return;
    const lines = input.plainText.split(/\r?\n/).length;
    const rows = Math.max(1, Math.min(maxInputRows, lines));
    setInputRows(rows);
  };
  const ask = async (promptText) => {
    const wasBusy = busy();
    setBusy(false);
    const p = String(promptText ?? "").trim();
    if (p && p.toLowerCase() !== "answer:" && p !== ">" && p !== ">:") {
      addLine({
        kind: "info",
        text: `QUESTION: ${p}`
      });
    }
    addLine({
      kind: "info",
      text: "Type your answer below, then press Enter. Esc skips."
    });
    return new Promise((resolve) => {
      pendingAsk = {
        resolve,
        wasBusy
      };
      focusInput();
    });
  };
  const handleSubmit = async (text) => {
    const trimmed = text.trim();
    if (pendingAsk) {
      const {
        resolve,
        wasBusy
      } = pendingAsk;
      pendingAsk = null;
      addLine({
        kind: "user",
        text: `> ${trimmed || "(empty)"}`
      });
      if (wasBusy) setBusy(true);
      resolve(trimmed);
      return;
    }
    if (!trimmed) return;
    setLastSubmit(trimmed);
    addLine({
      kind: "user",
      text: `> ${trimmed}`
    });
    setBusy(true);
    setStatusMsg(`Running ${trimmed.split(/\s+/)[0]}`);
    try {
      if (!sessionRef) {
        writeErr("Session not initialized yet. Please wait...");
        return;
      }
      const r = await handleCliLine({
        session: sessionRef,
        line: trimmed,
        ask
      });
      if (r.exit) {
        clearInterval(spinTimer);
        setStatusHook(null);
        console.log = origLog;
        console.error = origErr;
        renderer.destroy();
        process.exit(0);
      }
    } catch (e) {
      writeErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setStatusMsg("Idle");
    }
  };
  useKeyboard((evt) => {
    if (debugKeys) {
      const mods = `${evt.ctrl ? "C" : ""}${evt.meta ? "M" : ""}${evt.shift ? "S" : ""}${evt.alt ? "A" : ""}`;
      setLastKey(`${evt.name ?? "?"}${mods ? `(${mods})` : ""}`);
    }
    if (evt.ctrl && evt.name === "c") {
      clearInterval(spinTimer);
      setStatusHook(null);
      console.log = origLog;
      console.error = origErr;
      renderer.destroy();
      process.exit(0);
    }
    if (evt.name === "escape") {
      if (pendingAsk) {
        const {
          resolve,
          wasBusy
        } = pendingAsk;
        pendingAsk = null;
        if (wasBusy) setBusy(true);
        resolve("");
      }
      return;
    }
    if (scroll && !scroll.isDestroyed) {
      if (evt.name === "pageup" || evt.ctrl && evt.name === "u") {
        scroll.scrollBy(-Math.floor(scroll.height / 2));
        return;
      }
      if (evt.name === "pagedown" || evt.ctrl && evt.name === "d") {
        scroll.scrollBy(Math.floor(scroll.height / 2));
        return;
      }
      if (evt.name === "home" && evt.ctrl) {
        scroll.scrollTo(0);
        return;
      }
      if (evt.name === "end" && evt.ctrl) {
        scroll.scrollTo(scroll.scrollHeight);
        return;
      }
    }
  });
  onMount(async () => {
    try {
      const thisDir = path12.dirname(fileURLToPath2(import.meta.url));
      const artPath = path12.resolve(thisDir, "..", "..", "..", "kikrab_asciiart.txt");
      if (fs7.existsSync(artPath)) {
        const art = fs7.readFileSync(artPath, "utf-8");
        for (const line of art.split(/\r?\n/)) {
          addLine({
            kind: "banner",
            text: line
          });
        }
      }
    } catch {
    }
    addLine({
      kind: "info",
      text: `KiKrab TUI started (${os6.platform()} Bun).`
    });
    addLine({
      kind: "info",
      text: "Tip: Enter runs commands. Ctrl+C exits. PageUp/Down scrolls."
    });
    try {
      sessionRef = await initCliSession({
        cwd: process.cwd()
      });
      if (sessionRef.project) {
        setHeaderText(` KiKrab : ${path12.basename(sessionRef.project.root)} `);
        addLine({
          kind: "info",
          text: `Project auto-opened: ${sessionRef.project.root}`
        });
      }
    } catch (e) {
      writeErr(`Failed to init session: ${e instanceof Error ? e.message : String(e)}`);
    }
    focusInput();
  });
  const footerContent = () => {
    const spin = busy() ? spinnerFrames[spinIdx() % spinnerFrames.length] ?? "|" : " ";
    const base = ` ${spin} ${statusMsg()}`;
    if (!debugKeys) return base;
    return `${base}  |  focus:${inputFocused() ? "y" : "n"} raw:${stdinRaw() ? "y" : "n"} key:${lastKey() || "-"} lines:${transcript().length} submit:${lastSubmit() || "-"} rawlen:${lastSubmitRawLen()} rawtxt:${lastSubmitRawPreview() || "-"}`;
  };
  return (() => {
    var _el$ = _$createElement("box"), _el$2 = _$createElement("box"), _el$3 = _$createElement("text"), _el$4 = _$createElement("scrollbox"), _el$5 = _$createElement("box"), _el$6 = _$createElement("textarea"), _el$7 = _$createElement("box"), _el$8 = _$createElement("text");
    _$insertNode(_el$, _el$2);
    _$insertNode(_el$, _el$4);
    _$insertNode(_el$, _el$5);
    _$insertNode(_el$, _el$7);
    _$setProp(_el$, "flexDirection", "column");
    _$setProp(_el$, "width", "100%");
    _$setProp(_el$, "height", "100%");
    _$insertNode(_el$2, _el$3);
    _$setProp(_el$2, "height", 1);
    _$setProp(_el$2, "flexShrink", 0);
    _$insert(_el$3, headerText);
    _$use((r) => scroll = r, _el$4);
    _$setProp(_el$4, "flexGrow", 1);
    _$setProp(_el$4, "live", true);
    _$setProp(_el$4, "stickyScroll", true);
    _$setProp(_el$4, "stickyStart", "bottom");
    _$setProp(_el$4, "scrollAcceleration", new CustomSpeedScroll(3));
    _$setProp(_el$4, "viewportOptions", {
      paddingRight: 1
    });
    _$insert(_el$4, _$createComponent(For, {
      get each() {
        return transcript();
      },
      children: (line) => (() => {
        var _el$9 = _$createElement("text");
        _$insert(_el$9, () => line.text);
        _$effect((_$p) => _$setProp(_el$9, "fg", colorForLine(line), _$p));
        return _el$9;
      })()
    }));
    _$insertNode(_el$5, _el$6);
    _$setProp(_el$5, "flexShrink", 0);
    _$setProp(_el$5, "border", true);
    _$use((r) => {
      input = r;
      focusInput();
    }, _el$6);
    _$setProp(_el$6, "placeholder", "Type a command (e.g. /help, /plan add buttons)...");
    _$setProp(_el$6, "showCursor", true);
    _$setProp(_el$6, "minHeight", 1);
    _$setProp(_el$6, "maxHeight", maxInputRows);
    _$setProp(_el$6, "keyBindings", [
      {
        name: "return",
        action: "submit"
      },
      {
        name: "linefeed",
        action: "submit"
      },
      // Many terminals don't distinguish Ctrl+Enter; add anyway.
      {
        name: "return",
        ctrl: true,
        action: "newline"
      },
      {
        name: "linefeed",
        ctrl: true,
        action: "newline"
      },
      {
        name: "return",
        shift: true,
        action: "newline"
      },
      {
        name: "linefeed",
        shift: true,
        action: "newline"
      }
    ]);
    _$setProp(_el$6, "onContentChange", () => {
      updateInputRows();
    });
    _$setProp(_el$6, "onKeyDown", () => {
      if (!inputFocused()) setInputFocused(true);
    });
    _$setProp(_el$6, "onSubmit", async () => {
      const text = input.plainText;
      if (debugKeys) {
        setLastSubmitRawLen(text.length);
        setLastSubmitRawPreview(text.replace(/\r?\n/g, "\\n").slice(0, 40));
      }
      await handleSubmit(text);
      input.clear();
      setInputRows(1);
    });
    _$insertNode(_el$7, _el$8);
    _$setProp(_el$7, "height", 1);
    _$setProp(_el$7, "flexShrink", 0);
    _$insert(_el$8, footerContent);
    _$effect((_p$) => {
      var _v$ = colors.bg, _v$2 = colors.headerBg, _v$3 = colors.primary, _v$4 = {
        paddingLeft: 1,
        visible: true,
        trackOptions: {
          backgroundColor: colors.bgElement,
          foregroundColor: colors.border
        }
      }, _v$5 = inputRows() + 2, _v$6 = colors.borderActive, _v$7 = colors.bgPanel, _v$8 = inputFocused(), _v$9 = colors.text, _v$0 = colors.text, _v$1 = colors.primary, _v$10 = colors.bgPanel, _v$11 = inputRows(), _v$12 = colors.footerBg, _v$13 = colors.textMuted;
      _v$ !== _p$.e && (_p$.e = _$setProp(_el$, "backgroundColor", _v$, _p$.e));
      _v$2 !== _p$.t && (_p$.t = _$setProp(_el$2, "backgroundColor", _v$2, _p$.t));
      _v$3 !== _p$.a && (_p$.a = _$setProp(_el$3, "fg", _v$3, _p$.a));
      _v$4 !== _p$.o && (_p$.o = _$setProp(_el$4, "verticalScrollbarOptions", _v$4, _p$.o));
      _v$5 !== _p$.i && (_p$.i = _$setProp(_el$5, "height", _v$5, _p$.i));
      _v$6 !== _p$.n && (_p$.n = _$setProp(_el$5, "borderColor", _v$6, _p$.n));
      _v$7 !== _p$.s && (_p$.s = _$setProp(_el$5, "backgroundColor", _v$7, _p$.s));
      _v$8 !== _p$.h && (_p$.h = _$setProp(_el$6, "focused", _v$8, _p$.h));
      _v$9 !== _p$.r && (_p$.r = _$setProp(_el$6, "textColor", _v$9, _p$.r));
      _v$0 !== _p$.d && (_p$.d = _$setProp(_el$6, "focusedTextColor", _v$0, _p$.d));
      _v$1 !== _p$.l && (_p$.l = _$setProp(_el$6, "cursorColor", _v$1, _p$.l));
      _v$10 !== _p$.u && (_p$.u = _$setProp(_el$6, "focusedBackgroundColor", _v$10, _p$.u));
      _v$11 !== _p$.c && (_p$.c = _$setProp(_el$6, "height", _v$11, _p$.c));
      _v$12 !== _p$.w && (_p$.w = _$setProp(_el$7, "backgroundColor", _v$12, _p$.w));
      _v$13 !== _p$.m && (_p$.m = _$setProp(_el$8, "fg", _v$13, _p$.m));
      return _p$;
    }, {
      e: void 0,
      t: void 0,
      a: void 0,
      o: void 0,
      i: void 0,
      n: void 0,
      s: void 0,
      h: void 0,
      r: void 0,
      d: void 0,
      l: void 0,
      u: void 0,
      c: void 0,
      w: void 0,
      m: void 0
    });
    return _el$;
  })();
}
async function runTuiOpenTUI() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const mod = await Promise.resolve().then(() => (init_repl(), repl_exports));
    return await mod.runRepl();
  }
  const forceOpenTui = process.env.KIKRAB_FORCE_OPENTUI === "1" || process.env.KIKRAB_FORCE_OPENTUI === "true";
  try {
    ;
    process.stdin.setRawMode?.(true);
    process.stdin.resume();
  } catch {
  }
  let renderer = null;
  try {
    renderer = await createCliRenderer({
      targetFps: 60,
      exitOnCtrlC: false,
      autoFocus: true,
      // Kitty keyboard can be flaky on some Windows terminals when spawned.
      // Prefer the default parser unless explicitly enabled.
      useKittyKeyboard: process.env.KIKRAB_KITTY_KEYS ? {} : null,
      useConsole: false
    });
    renderer.disableStdoutInterception();
    const stdinAny = process.stdin;
    const hasSetRaw = typeof stdinAny?.setRawMode === "function";
    const isRaw = stdinAny?.isRaw;
    const mightBeCooked = process.platform === "win32" && (!hasSetRaw || isRaw === false);
    if (mightBeCooked) {
      renderer.prependInputHandler((sequence) => {
        if (!sequence) return false;
        if (sequence.length <= 1) return false;
        if (sequence.includes("\x1B")) return false;
        for (const ch of sequence) {
          renderer._internalKeyInput.processInput(ch);
        }
        renderer.requestRender();
        return true;
      });
    }
  } catch (e) {
    console.error(`[kikrab] OpenTUI init failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (renderer) {
    const stdinAny = process.stdin;
    const hasSetRaw = typeof stdinAny?.setRawMode === "function";
    const isRaw = stdinAny?.isRaw;
    if (!forceOpenTui && hasSetRaw && isRaw === false) {
      console.error("[kikrab] OpenTUI could not enable raw terminal input. Falling back to neo-blessed TUI.");
      console.error("         Set KIKRAB_FORCE_OPENTUI=1 to bypass this check (useful for debugging).");
      try {
        renderer.destroy();
      } catch {
      }
    } else {
      await render(() => _$createComponent(App, {}), renderer);
      return;
    }
  }
  const {
    runTui: runTui2
  } = await Promise.resolve().then(() => (init_tui(), tui_exports));
  return runTui2();
}
var colors, CustomSpeedScroll;
var init_tui_opentui = __esm({
  "kikrab/src/cli/tui_opentui.tsx"() {
    "use strict";
    init_repl();
    colors = {
      bg: RGBA.fromHex("#1e1e2e"),
      bgPanel: RGBA.fromHex("#282838"),
      bgElement: RGBA.fromHex("#313244"),
      text: RGBA.fromHex("#cdd6f4"),
      textMuted: RGBA.fromHex("#6c7086"),
      primary: RGBA.fromHex("#89b4fa"),
      accent: RGBA.fromHex("#f5c2e7"),
      error: RGBA.fromHex("#f38ba8"),
      success: RGBA.fromHex("#a6e3a1"),
      warning: RGBA.fromHex("#f9e2af"),
      border: RGBA.fromHex("#45475a"),
      borderActive: RGBA.fromHex("#89b4fa"),
      cyan: RGBA.fromHex("#89dceb"),
      green: RGBA.fromHex("#a6e3a1"),
      red: RGBA.fromHex("#f38ba8"),
      headerBg: RGBA.fromHex("#313244"),
      footerBg: RGBA.fromHex("#313244")
    };
    CustomSpeedScroll = class {
      constructor(speed) {
        this.speed = speed;
      }
      tick(_now) {
        return this.speed;
      }
      reset() {
      }
    };
  }
});

// kikrab/src/cli/bin_bun.ts
init_repl();
import fs8 from "fs";
import path13 from "path";
import { fileURLToPath as fileURLToPath3 } from "url";
var args = process.argv.slice(2);
var wantPlain = args.includes("--plain") || args.includes("-p");
var wantBlessed = args.includes("--blessed");
var wantVersion = args.includes("--version") || args.includes("-v");
function readVersion() {
  try {
    const __filename = fileURLToPath3(import.meta.url);
    const __dirname = path13.dirname(__filename);
    const pkgPath = path13.join(__dirname, "..", "..", "..", "package.json");
    const text = fs8.readFileSync(pkgPath, "utf-8");
    const pkg = JSON.parse(text);
    return pkg.version || "(unknown)";
  } catch {
    return "(unknown)";
  }
}
async function main() {
  if (wantVersion) {
    console.log(readVersion());
    return;
  }
  if (wantPlain) return runRepl();
  if (wantBlessed) {
    const { runTui: runTui2 } = await Promise.resolve().then(() => (init_tui(), tui_exports));
    return runTui2();
  }
  const { runTuiOpenTUI: runTuiOpenTUI2 } = await Promise.resolve().then(() => (init_tui_opentui(), tui_opentui_exports));
  return runTuiOpenTUI2();
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
//# sourceMappingURL=bin_bun.js.map