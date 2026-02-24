import readline from "node:readline"
import path from "node:path"
import os from "node:os"
import chalk from "chalk"
import { z, ZodError } from "zod"
import { loadConfig, redactConfig } from "../config/load.js"
import { createProvider } from "../providers/index.js"
import { KIKRAB_BLUEPRINT_PROMPT, KIKRAB_QUESTIONNAIRE_PROMPT, KIKRAB_SYSTEM_PROMPT } from "../providers/prompt.js"
import type { ChatMessage } from "../providers/types.js"
import {
  createSession,
  openProject,
  persistLastApply,
  loadLastApply,
  loadDesignSpec,
  persistDesignSpec,
  clearDesignSpec,
  defaultDesignSpec,
  type DesignSpec,
  type Session,
} from "../core/session.js"
import { parseBlueprintJson, parsePlanJson } from "../kicad/ops/parse.js"
import { BlueprintSchema, PlanSchema, type Blueprint, type Plan } from "../kicad/ops/schema.js"
import { formatPlan, formatStatus } from "./format.js"
import { HELP } from "./help.js"
import { parseSexp } from "../kicad/sexp/parse.js"
import { findPropertyValueNode, symbols, netLabels } from "../kicad/schematic.js"
import { readText, writeText, pathExists } from "../utils/fs.js"
import { applyOps } from "../kicad/ops/execute.js"
import { searchFootprints, readFootprintPadNumbers } from "../core/footprints.js"
import { timestamp } from "../utils/time.js"
import { discoverFootprintLibs, discoverSymbolLibs } from "../../../kikrab_ext/kicad/libs.js"
import { extractSymbolDefFromLibText } from "../../../kikrab_ext/kicad/symbols.js"
import { searchSymbols } from "../../../kikrab_ext/search/symbols.js"

const QuestionnaireSchema = z
  .object({
    intro: z.string().default(""),
    questions: z
      .array(
        z
          .object({
            id: z.string().min(1),
            question: z.string().min(1),
            default: z.string().optional(),
            why: z.string().min(1).optional(),
          })
          .passthrough(),
      )
      .max(6)
      .default([]),
  })
  .passthrough()

type Questionnaire = z.infer<typeof QuestionnaireSchema>

export type AskFn = (prompt: string) => Promise<string>

let statusHook: ((msg: string) => void) | null = null

export function setStatusHook(fn: ((msg: string) => void) | null) {
  statusHook = fn
}

function setStatus(msg: string) {
  try {
    statusHook?.(msg)
  } catch {
    // ignore UI hook failures
  }
}

function promptLabel(s: Session) {
  const proj = s.project ? path.basename(s.project.root) : null
  const sch = s.activeSchematic ? path.basename(s.activeSchematic) : null
  if (!proj) return chalk.cyan("kikrab") + "> "
  return chalk.cyan(`kikrab:${proj}${sch ? ":" + sch : ""}`) + "> "
}

function normRef(r: string) {
  return r.trim().toUpperCase()
}

async function tryAutoOpen(s: Session) {
  const p = await openProject(s, s.cwd)
  if (p.schematics.length === 0) {
    s.project = null
    s.activeSchematic = null
    s.designSpec = null
    return
  }
  s.designSpec = (await loadDesignSpec(p.root)) ?? null
}

function fmtDefault(v: string) {
  return v ? ` [${v}]` : ""
}

async function ensureDesignSpec(opts: { session: Session; ask: AskFn; mode?: "basic" | "advanced"; force?: boolean }) {
  const s = opts.session
  if (!s.project) return null
  if (!opts.force) {
    if (s.designSpec) return s.designSpec as DesignSpec
    s.designSpec = (await loadDesignSpec(s.project.root)) ?? null
    if (s.designSpec) return s.designSpec as DesignSpec
  }

  const spec = defaultDesignSpec()
  const askChoice = async (q: string, choices: string[], defIdx: number) => {
    const def = choices[defIdx] ?? choices[0]!

    // UI-friendly: make the default choice index 1 by ordering it first.
    const ordered = [def, ...choices.filter((c) => c !== def)]
    const label = ordered.map((c, i) => `${i + 1}) ${c}`).join("  ")
    const ans = (await opts.ask(`${q} ${label}${fmtDefault("1")}: `)).trim()
    if (!ans) return ordered[0]!
    const n = Number(ans)
    if (Number.isFinite(n) && n >= 1 && n <= ordered.length) return ordered[n - 1]!
    const hit = ordered.find((c) => c.toLowerCase() === ans.toLowerCase())
    return hit ?? ordered[0]!
  }
  const askYesNo = async (q: string, defYes: boolean) => {
    const def = defYes ? "Y" : "N"
    const ans = (await opts.ask(`${q} (Y/N)${fmtDefault(def)}: `)).trim().toLowerCase()
    if (!ans) return defYes
    if (ans === "y" || ans === "yes" || ans === "true" || ans === "1") return true
    if (ans === "n" || ans === "no" || ans === "false" || ans === "0") return false
    return defYes
  }
  const askNumber = async (q: string, def: number) => {
    const ans = (await opts.ask(`${q}${fmtDefault(String(def))}: `)).trim()
    if (!ans) return def
    const n = Number(ans)
    return Number.isFinite(n) ? n : def
  }

  // Basic intake: quick, high-leverage choices.
  const passives = await askChoice("Passives package?", ["THT", "SMD"], spec.assembly.passives === "THT" ? 0 : 1)
  spec.assembly.passives = passives as any

  const ics = await askChoice("Logic IC package?", ["DIP", "SOIC", "Mixed"], spec.assembly.ics === "DIP" ? 0 : spec.assembly.ics === "SOIC" ? 1 : 2)
  spec.assembly.ics = ics as any

  const tx = await askChoice("Transistor package?", ["TO-92", "SOT-23", "None"], spec.assembly.transistors === "TO-92" ? 0 : spec.assembly.transistors === "SOT-23" ? 1 : 2)
  spec.assembly.transistors = tx as any

  const vcc = await askChoice("VCC voltage?", ["5", "3.3"], spec.power.vcc === 5 ? 0 : 1)
  spec.power.vcc = (vcc === "3.3" ? 3.3 : 5) as any

  spec.power.usbC.enabled = await askYesNo("Use USB-C as power input?", spec.power.usbC.enabled)
  if (spec.power.usbC.enabled) {
    spec.power.usbC.powerOnly = await askYesNo("USB-C power-only symbol (no data pins)?", spec.power.usbC.powerOnly)
    spec.power.usbC.addCcPulldowns = await askYesNo("Add USB-C CC pulldown resistors?", spec.power.usbC.addCcPulldowns)
  }

  spec.ui.useExistingDisplay = await askYesNo("Reuse existing display symbol in schematic?", spec.ui.useExistingDisplay)
  const mux = await askChoice("Digit multiplexing?", ["Auto", "Force", "Off"], spec.ui.multiplex === "Auto" ? 0 : spec.ui.multiplex === "Force" ? 1 : 2)
  spec.ui.multiplex = mux as any
  spec.ui.useDecimalPoint = await askYesNo("Use decimal point (DP) segment?", spec.ui.useDecimalPoint)

  const wiring = await askChoice(
    "Button wiring?",
    ["PullupToVcc_ButtonToGnd", "PulldownToGnd_ButtonToVcc"],
    spec.buttons.wiring === "PullupToVcc_ButtonToGnd" ? 0 : 1,
  )
  spec.buttons.wiring = wiring as any
  const deb = await askChoice("Debounce strategy?", ["SchmittRc", "None", "Other"], spec.buttons.debounce === "SchmittRc" ? 0 : spec.buttons.debounce === "None" ? 1 : 2)
  spec.buttons.debounce = deb as any

  const reset = await askChoice("Reset behavior?", ["None", "ResetButton", "PowerOnReset"], spec.behavior.reset === "None" ? 0 : spec.behavior.reset === "ResetButton" ? 1 : 2)
  spec.behavior.reset = reset as any

  // Keep these defaults unless user explicitly wants firmware.
  spec.constraints.noMcu = true

  s.designSpec = spec
  await persistDesignSpec(s.project.root, spec)
  return spec
}

function buildContext(s: Session) {
  const project = s.project
  const active = s.activeSchematic
  if (!project || !active) return "No project is open. Ask the user to /open a KiCad project folder."
  const abs = path.join(project.root, active)
  return readText(abs)
    .then((txt) => {
      const parsed = parseSexp(txt)
      const all = symbols(parsed.root)
      const take = all.slice(0, s.config.maxContextSymbols)
      const syms = take
        .map((x) => {
          const at = x.at ? `${x.at.x},${x.at.y},${x.at.rot}` : "-"
          const lib = x.libId ?? ""
          const desc = (() => {
            const n = findPropertyValueNode(x.node, "Description")
            const v = n?.valueNode.value ?? ""
            return v ? v.replace(/\s+/g, " ").slice(0, 100) : ""
          })()
          return `${x.ref}\t${lib}\t${x.value ?? ""}\t(at ${at})\t${desc}`
        })
        .join("\n")

      const bbox = (() => {
        const pts = all.map((x) => x.at).filter(Boolean) as Array<{ x: number; y: number; rot: number }>
        if (pts.length === 0) return "-"
        const xs = pts.map((p) => p.x)
        const ys = pts.map((p) => p.y)
        const minX = Math.min(...xs)
        const maxX = Math.max(...xs)
        const minY = Math.min(...ys)
        const maxY = Math.max(...ys)
        const cx = Math.round(((minX + maxX) / 2) * 1000) / 1000
        const cy = Math.round(((minY + maxY) / 2) * 1000) / 1000
        return `bbox(${minX},${minY})-(${maxX},${maxY}) center(${cx},${cy})`
      })()

      const nets = netLabels(parsed.root)
        .slice(0, 50)
        .map((n) => n.nameNode.value)
        .join(", ")
      return [
        `ProjectRoot: ${project.root}`,
        `ActiveSchematic: ${active}`,
        `Schematics: ${project.schematics.join(", ")}`,
        `SymbolsBbox: ${bbox}`,
        "Symbols(ref\tlibId\tvalue\t(at x,y,rot)\tDescription):",
        syms || "(none)",
        `NetLabels(sample): ${nets}`,
      ].join("\n")
    })
    .catch((e) => `Context unavailable: ${e instanceof Error ? e.message : String(e)}`)
}

async function callPlanner(
  s: Session,
  request: string,
  mode: "plan" | "apply",
  extra?: { resolvedParts?: ResolvedPart[]; resolverNotes?: string[]; contextAnswers?: string },
): Promise<Plan> {
  if (!s.provider) throw new Error("No provider configured. See README for ~/.config/kikrab/config.json")
  const ctx = await buildContext(s)
  const history = s.history.slice(-10).map((m) => ({ role: m.role, content: m.content }))

  const libHints = await buildLibraryHints(s, request)
  const resolvedBlock = (() => {
    const parts = extra?.resolvedParts ?? []
    if (parts.length === 0) return ""
    const lines = parts
      .map((p) => `- ${p.ref}\t${p.role}\t${p.libId}\t${p.value}\t(at ${p.at.x},${p.at.y},${p.at.rot ?? 0})\tPins: ${p.pinsSample}`)
      .join("\n")
    const fps = parts
      .filter((p) => p.footprint)
      .map((p) => `- ${p.ref}\t${p.footprint}`)
      .join("\n")
    const notes = (extra?.resolverNotes ?? []).map((n) => `- ${n}`).join("\n")
    return [
      "ResolvedParts (MUST use these exact libIds for add_symbol):",
      lines || "(none)",
      fps ? `ResolvedFootprints (use these exact Footprint ids for add_symbol):\n${fps}` : "",
      notes ? `ResolverNotes:\n${notes}` : "",
    ]
      .filter(Boolean)
      .join("\n")
  })()

  const specBlock = s.designSpec ? `DesignSpec:\n${JSON.stringify(s.designSpec, null, 2)}` : ""
  const answersBlock = (extra?.contextAnswers ?? "").trim() ? `ContextAnswers:\n${String(extra?.contextAnswers ?? "").trim()}` : ""

  const userContent = `Mode: ${mode}\n\nUserRequest: ${request}\n\nContext:\n${ctx}${answersBlock ? `\n\n${answersBlock}` : ""}\n\nLibraryHints:\n${libHints}${resolvedBlock ? `\n\n${resolvedBlock}` : ""}${specBlock ? `\n\n${specBlock}` : ""}`
  const messages: ChatMessage[] = [{ role: "system", content: KIKRAB_SYSTEM_PROMPT }, ...history, { role: "user", content: userContent }]
  const result = await s.provider.chat(messages)
  const plan = parsePlanJson(result.content)
  return PlanSchema.parse({ ...plan, mode })
}

async function callQuestionnaire(s: Session, request: string): Promise<Questionnaire> {
  if (!s.provider) throw new Error("No provider configured. See README for ~/.config/kikrab/config.json")
  const ctx = await buildContext(s)
  const libHints = await buildLibraryHints(s, request)
  const specBlock = s.designSpec ? `DesignSpec:\n${JSON.stringify(s.designSpec, null, 2)}` : ""
  const history = s.history.slice(-6).map((m) => ({ role: m.role, content: m.content }))
  const userContent = `UserRequest: ${request}\n\nContext:\n${ctx}\n\nLibraryHints:\n${libHints}${specBlock ? `\n\n${specBlock}` : ""}`
  const messages: ChatMessage[] = [{ role: "system", content: KIKRAB_QUESTIONNAIRE_PROMPT }, ...history, { role: "user", content: userContent }]
  const result = await s.provider.chat(messages)
  try {
    const obj = JSON.parse(result.content.trim())
    const parsed = QuestionnaireSchema.safeParse(obj)
    if (!parsed.success) return { intro: "", questions: [] }
    return parsed.data
  } catch {
    return { intro: "", questions: [] }
  }
}

function extractQueryTokens(request: string) {
  const req = request.toLowerCase()

  // Prefer intent keywords first (these are more likely to match KiCad library symbol names).
  const preferred: string[] = []
  if (req.includes("usb")) preferred.push("USB_C", "USB_C_Receptacle", "usb-c", "usb")
  if (req.includes("7seg") || req.includes("7-seg") || req.includes("7 seg")) preferred.push("7seg", "7-seg", "7Segment", "display")
  if (req.includes("button") || req.includes("push") || req.includes("switch")) preferred.push("SW_Push", "switch", "button")
  if (req.includes("debounce") || req.includes("debouncing")) preferred.push("debounce", "schmitt")
  if (req.includes("counter")) preferred.push("counter")

  // Then add part-ish tokens (contain digits).
  const partish: string[] = []
  for (const m of request.matchAll(/[A-Za-z0-9][A-Za-z0-9_-]{2,}/g)) {
    const t = m[0]
    if (!t) continue
    if (/[0-9]/.test(t)) partish.push(t)
  }

  const out: string[] = []
  const seen = new Set<string>()
  for (const t of [...preferred, ...partish]) {
    if (!t) continue
    if (seen.has(t)) continue
    seen.add(t)
    out.push(t)
    if (out.length >= 8) break
  }
  return out
}

async function buildLibraryHints(s: Session, request: string) {
  if (!s.project) return "(no project open)"
  const tokens = extractQueryTokens(request)
  if (tokens.length === 0) return "(no tokens extracted)"
  const lines: string[] = []

  // Also include a few pin maps for top symbol hits, so the planner can reference
  // pins by *name* (e.g. VCC/GND/QA) rather than memorizing pin numbers.
  const pinHintsWanted: string[] = []
  const pinHintsSeen = new Set<string>()

  const libs = await discoverSymbolLibs({ projectRoot: s.project.root })
  const libByName = new Map(libs.map((l) => [l.name, l.absPath] as const))

  const pinHintForLibId = async (libId: string) => {
    const [libName, symName] = libId.split(":", 2)
    if (!libName || !symName) return null
    const p = libByName.get(libName)
    if (!p) return null
    const txt = await readText(p)
    const def = extractSymbolDefFromLibText(txt, symName, 1)
    if (!def) return null
    const pairs = def.pins
      .slice(0, 18)
      .map((x) => `${x.number}=${(x.name ?? "").trim()}`.replace(/\s+/g, " "))
      .filter((x) => x !== "")
    if (pairs.length === 0) return null
    const shown = pairs.slice(0, 14)
    const more = pairs.length > shown.length ? " ..." : ""
    return `Pins(${libId}): ${shown.join(", ")}${more}`
  }

  for (const t of tokens) {
    try {
      const hits = await searchSymbols({ projectRoot: s.project.root, query: t, limit: 5 })
      if (hits.length) lines.push(`Symbols(${t}): ${hits.map((h) => h.libId).join(", ")}`)

      for (const h of hits.slice(0, 2)) {
        if (pinHintsSeen.has(h.libId)) continue
        pinHintsSeen.add(h.libId)
        pinHintsWanted.push(h.libId)
        if (pinHintsWanted.length >= 6) break
      }
    } catch {
      // ignore
    }
  }

  for (const libId of pinHintsWanted) {
    try {
      const ph = await pinHintForLibId(libId)
      if (ph) lines.push(ph)
    } catch {
      // ignore
    }
  }

  return lines.join("\n") || "(no symbol hits)"
}

type ResolvedPart = {
  role: string
  ref: string
  value: string
  libId: string
  unit: number
  footprintHint?: string
  footprint?: string
  at: { x: number; y: number; rot?: number }
  pinsSample: string
  existing?: boolean
}

function sanitizeSymbolQuery(q: string) {
  let s = (q ?? "").trim()
  if (!s) return ""
  // If the blueprint accidentally emits a libId-ish string like "Connector:USB_C_Receptacle",
  // searchSymbols() won't match it because it only scans symbol names.
  if (s.includes(":")) s = s.split(":").slice(-1)[0] ?? s
  s = s.trim().replace(/^"|"$/g, "")
  return s
}

function aliasQueryForCommonSymbols(q: string) {
  const s = sanitizeSymbolQuery(q)
  const sl = s.toLowerCase()

  // 74HC4511 is usually named "4511" in KiCad libraries (e.g. 4xxx_IEEE:4511).
  if (sl.includes("4511")) return "4511"
  return s
}

function splitRef(ref: string) {
  const m = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/)
  if (!m) return null
  return { prefix: m[1]!, n: Number(m[2]!) }
}

function isPassiveRef(ref: string) {
  const p = splitRef(ref)
  if (!p) return false
  return p.prefix === "R" || p.prefix === "C" || p.prefix === "L"
}

function passiveLibIdForRef(ref: string) {
  const p = splitRef(ref)
  const prefix = p?.prefix ?? ref.trim().toUpperCase().slice(0, 1)
  if (prefix === "R") return "Device:R"
  if (prefix === "C") return "Device:C"
  if (prefix === "L") return "Device:L"
  return null
}

function nextAvailableRef(opts: { used: Set<string>; desired: string }) {
  const d = opts.desired.trim().toUpperCase()
  if (!opts.used.has(d)) return d
  const parsed = splitRef(d)
  const prefix = parsed?.prefix ?? (d.replace(/[0-9]+$/, "") || d)
  let n = parsed?.n ?? 1
  // Try a reasonable range.
  for (let i = 0; i < 500; i++) {
    n++
    const cand = `${prefix}${n}`
    if (!opts.used.has(cand)) return cand
  }
  // Fallback: append suffix.
  for (let i = 2; i < 500; i++) {
    const cand = `${d}_${i}`
    if (!opts.used.has(cand)) return cand
  }
  return d
}

async function existingRefSet(s: Session) {
  if (!s.project || !s.activeSchematic) return new Set<string>()
  const schText = await readText(path.join(s.project.root, s.activeSchematic))
  const parsed = parseSexp(schText)
  return new Set(symbols(parsed.root).map((x) => normRef(x.ref)))
}

async function sanitizeResolvedPartRefs(opts: { session: Session; parts: ResolvedPart[] }) {
  const used = await existingRefSet(opts.session)
  const map = new Map<string, string>()
  const out: ResolvedPart[] = []
  for (const p of opts.parts) {
    const want = normRef(p.ref)
    const got = nextAvailableRef({ used, desired: want })
    used.add(got)
    if (got !== want) map.set(want, got)
    out.push({ ...p, ref: got })
  }
  return { parts: out, refMap: map }
}

async function filterDanglingConnectPinNetOps(opts: { session: Session; plan: Plan; plannedRefs: Set<string> }) {
  const existing = await existingRefSet(opts.session)
  const ok = new Set<string>([...existing, ...opts.plannedRefs].map((r) => normRef(r)))
  const before = opts.plan.ops.length
  opts.plan.ops = opts.plan.ops.filter((op) => op.type !== "connect_pin_net" || ok.has(normRef(op.ref)))
  const dropped = before - opts.plan.ops.length
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} connect_pin_net ops that referenced unknown symbols.`)
  return opts.plan
}

async function filterDanglingRefOps(opts: { session: Session; plan: Plan; plannedRefs: Set<string> }) {
  const existing = await existingRefSet(opts.session)
  const ok = new Set<string>([...existing, ...opts.plannedRefs].map((r) => normRef(r)))
  const before = opts.plan.ops.length
  opts.plan.ops = opts.plan.ops.filter((op) => {
    if (op.type === "set_footprint") return ok.has(normRef(op.ref))
    if (op.type === "set_value") return ok.has(normRef(op.ref))
    if (op.type === "set_property") return ok.has(normRef(op.ref))
    return true
  })
  const dropped = before - opts.plan.ops.length
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} ops that referenced unknown symbols (set_value/set_property/set_footprint).`)
  return opts.plan
}

async function filterInvalidRenameNetOps(opts: { session: Session; plan: Plan }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan
  const schText = await readText(path.join(s.project.root, s.activeSchematic))
  const parsed = parseSexp(schText)
  const existing = new Set(netLabels(parsed.root).map((n) => n.nameNode.value))
  const before = opts.plan.ops.length
  opts.plan.ops = opts.plan.ops.filter((op) => op.type !== "rename_net" || existing.has(op.from))
  const dropped = before - opts.plan.ops.length
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} rename_net ops where the source net label did not exist.`)
  return opts.plan
}

function canonPin(s: string) {
  return s
    .trim()
    .toLowerCase()
    .replaceAll(" ", "")
    .replaceAll("_", "")
    .replaceAll("-", "")
    .replaceAll("{", "")
    .replaceAll("}", "")
}

async function filterAndFixInvalidConnectPinNetOps(opts: { session: Session; plan: Plan; plannedParts: ResolvedPart[] }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan

  const projectRoot = s.project.root
  const schText = await readText(path.join(projectRoot, s.activeSchematic))
  const parsed = parseSexp(schText)
  const instSyms = symbols(parsed.root)

  const plannedByRef = new Map(opts.plannedParts.map((p) => [normRef(p.ref), p] as const))
  const existingByRef = new Map(instSyms.map((x) => [normRef(x.ref), x] as const))

  const libs = await discoverSymbolLibs({ projectRoot })
  const libByName = new Map(libs.map((l) => [l.name, l.absPath] as const))
  const libTextByPath = new Map<string, string>()

  const loadDef = async (libId: string, unit: number) => {
    const [lib, name] = libId.split(":", 2)
    if (!lib || !name) return null
    const abs = libByName.get(lib)
    if (!abs) return null
    const txt = libTextByPath.get(abs) ?? (await readText(abs))
    libTextByPath.set(abs, txt)
    return extractSymbolDefFromLibText(txt, name, unit)
  }

  const fixPin = (want: string, defPins: Array<{ number: string; name: string | null }>) => {
    const w = want.trim()
    // Exact by number.
    if (/^[A-Za-z0-9]+$/.test(w)) {
      const byNum = defPins.find((p) => p.number === w)
      if (byNum) return { ok: true as const, pin: w, note: null as string | null }
    }
    // Exact by name (case-insensitive).
    const wl = w.toLowerCase()
    const byNameExact = defPins.find((p) => (p.name ?? "").trim().toLowerCase() === wl)
    if (byNameExact) return { ok: true as const, pin: byNameExact.name ?? w, note: null as string | null }

    // Canonical match to handle KiCad names like ~{CO} vs ~CO.
    const wc = canonPin(w)
    const hits = defPins.filter((p) => canonPin((p.name ?? "").trim()) === wc && (p.name ?? "").trim() !== "")
    if (hits.length === 1) {
      return { ok: true as const, pin: hits[0]!.name!, note: `Pin name normalized: ${w} -> ${hits[0]!.name}` }
    }
    return { ok: false as const, pin: w, note: null as string | null }
  }

  const before = opts.plan.ops.length
  const notes: string[] = []
  const out: Plan["ops"] = []
  for (const op of opts.plan.ops) {
    if (op.type !== "connect_pin_net") {
      out.push(op)
      continue
    }

    const r = normRef(op.ref)
    const planned = plannedByRef.get(r) ?? null
    const existing = existingByRef.get(r) ?? null
    const libId = planned?.libId ?? existing?.libId ?? null
    const unit = planned?.unit ?? existing?.unit ?? 1
    if (!libId) {
      // Unknown symbol refs are handled by filterDanglingConnectPinNetOps.
      continue
    }

    const def = await loadDef(libId, unit)
    if (!def || def.pins.length === 0) {
      // If we can't validate for a planned symbol, drop it to avoid apply-time failure.
      if (planned) {
        notes.push(`Dropped connect_pin_net ${op.ref}.${op.pin} (unable to load pins for ${libId} unit ${unit})`)
        continue
      }
      // For existing symbols, keep the op (apply preflight will catch it).
      out.push(op)
      continue
    }

    const fixed = fixPin(op.pin, def.pins)
    if (!fixed.ok) {
      notes.push(`Dropped connect_pin_net ${op.ref}.${op.pin} (pin not found on ${libId})`)
      continue
    }
    if (fixed.note) notes.push(`${op.ref}: ${fixed.note}`)
    out.push({ ...op, pin: fixed.pin })
  }

  opts.plan.ops = out
  const dropped = before - out.length
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} connect_pin_net ops with invalid pins.`)
  for (const n of notes.slice(0, 12)) opts.plan.assumptions.push(n)
  if (notes.length > 12) opts.plan.assumptions.push(`... and ${notes.length - 12} more pin fixes/drops`)
  return opts.plan
}

function netNameForPart(role: string, value: string) {
  const r = role.toLowerCase()
  const v = value.toLowerCase()
  if (r.includes("up") || v.includes("up")) return "BTN_UP"
  if (r.includes("down") || v.includes("down")) return "BTN_DOWN"
  return null
}

async function augmentRoleBasedWiring(opts: { session: Session; plan: Plan; plannedParts: ResolvedPart[] }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan

  // Add minimal, deterministic wiring so "plan" doesn't devolve into only add_symbol ops.
  // This is intentionally conservative: power + obvious button/debounce/counter hookups.
  const have = new Set(
    opts.plan.ops
      .filter((o) => o.type === "connect_pin_net")
      .map((o) => `${normRef((o as any).ref)}::${String((o as any).pin).toLowerCase()}::${(o as any).net}`),
  )

  const add = (op: { ref: string; pin: string; net: string; stubLen?: number }) => {
    const key = `${normRef(op.ref)}::${String(op.pin).toLowerCase()}::${op.net}`
    if (have.has(key)) return
    have.add(key)
    opts.plan.ops.push({ type: "connect_pin_net", ref: op.ref, pin: op.pin, net: op.net, style: "label_stub", stubLen: op.stubLen } as any)
  }

  // USB-C power: VBUS -> VCC, GND -> GND
  for (const p of opts.plannedParts) {
    const r = p.role.toLowerCase()
    if (r.includes("usb")) {
      add({ ref: p.ref, pin: "VBUS", net: "VCC", stubLen: 2.54 })
      add({ ref: p.ref, pin: "GND", net: "GND", stubLen: 2.54 })
    }
  }

  // Pushbuttons: pin 1 to BTN_UP/BTN_DOWN, pin 2 to GND
  for (const p of opts.plannedParts) {
    const r = p.role.toLowerCase()
    if (!(r.includes("push") || r.includes("button") || p.libId === "Switch:SW_Push")) continue
    const n = netNameForPart(p.role, p.value)
    if (!n) continue
    add({ ref: p.ref, pin: "1", net: n, stubLen: 2.54 })
    add({ ref: p.ref, pin: "2", net: "GND", stubLen: 2.54 })
  }

  // Schmitt debounce (74HC14 unit1): pin1 in, pin2 out.
  // We only do the up/down first gate; power pins are a separate unit in KiCad libs.
  const upInv = opts.plannedParts.find((p) => p.libId === "74xx:74HC14" && (p.role.toLowerCase().includes("up") || p.value.toLowerCase().includes("up")))
  const dnInv = opts.plannedParts.find((p) => p.libId === "74xx:74HC14" && (p.role.toLowerCase().includes("down") || p.value.toLowerCase().includes("down")))
  if (upInv) {
    add({ ref: upInv.ref, pin: "1", net: "BTN_UP", stubLen: 2.54 })
    add({ ref: upInv.ref, pin: "2", net: "BTN_UP_DB", stubLen: 2.54 })
  }
  if (dnInv) {
    add({ ref: dnInv.ref, pin: "1", net: "BTN_DOWN", stubLen: 2.54 })
    add({ ref: dnInv.ref, pin: "2", net: "BTN_DOWN_DB", stubLen: 2.54 })
  }

  // Counters: UP/DOWN clocks to debounced nets; also wire VCC/GND by pin name.
  for (const p of opts.plannedParts) {
    if (!(p.libId === "74xx:74HC193" || p.libId === "74xx:74LS192" || p.libId === "74xx:74LS193")) continue
    add({ ref: p.ref, pin: "UP", net: "BTN_UP_DB", stubLen: 2.54 })
    add({ ref: p.ref, pin: "DOWN", net: "BTN_DOWN_DB", stubLen: 2.54 })
    add({ ref: p.ref, pin: "VCC", net: "VCC", stubLen: 2.54 })
    add({ ref: p.ref, pin: "GND", net: "GND", stubLen: 2.54 })
  }

  return opts.plan
}

async function augmentTwoDigit7SegCounterWiring(opts: { session: Session; plan: Plan; plannedParts: ResolvedPart[] }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan

  const byRole = new Map<string, ResolvedPart[]>()
  for (const p of opts.plannedParts) {
    const r = p.role.toLowerCase()
    byRole.set(r, [...(byRole.get(r) ?? []), p])
  }
  const findRole = (needle: string) => opts.plannedParts.find((p) => p.role.toLowerCase().includes(needle)) ?? null
  const findAllRole = (needle: string) => opts.plannedParts.filter((p) => p.role.toLowerCase().includes(needle))

  // Only trigger if blueprint enforcement likely ran.
  const hasUnits = Boolean(findRole("counter_units"))
  const hasTens = Boolean(findRole("counter_tens"))
  const hasMux = Boolean(findRole("bcd_mux"))
  const hasDecoder = Boolean(findRole("bcd_to_7seg"))
  if (!(hasUnits && hasTens && hasMux && hasDecoder)) return opts.plan

  const have = new Set(
    opts.plan.ops
      .filter((o) => o.type === "connect_pin_net")
      .map((o) => `${normRef((o as any).ref)}::${String((o as any).pin).toLowerCase()}::${(o as any).net}`),
  )
  const add = (op: { ref: string; pin: string; net: string; stubLen?: number }) => {
    const key = `${normRef(op.ref)}::${String(op.pin).toLowerCase()}::${op.net}`
    if (have.has(key)) return
    have.add(key)
    opts.plan.ops.push({ type: "connect_pin_net", ref: op.ref, pin: op.pin, net: op.net, style: "label_stub", stubLen: op.stubLen ?? 2.54 } as any)
  }

  const usb = findRole("usb_c_power") ?? findRole("usb_c_power_in") ?? opts.plannedParts.find((p) => p.libId.includes("USB_C_Receptacle")) ?? null
  if (usb) {
    add({ ref: usb.ref, pin: "VBUS", net: "VCC" })
    add({ ref: usb.ref, pin: "GND", net: "GND" })
  }

  // CC pulldowns.
  const rcc1 = findRole("cc1")
  const rcc2 = findRole("cc2")
  if (usb && rcc1) {
    add({ ref: usb.ref, pin: "CC1", net: "CC1" })
    add({ ref: rcc1.ref, pin: "1", net: "CC1" })
    add({ ref: rcc1.ref, pin: "2", net: "GND" })
  }
  if (usb && rcc2) {
    add({ ref: usb.ref, pin: "CC2", net: "CC2" })
    add({ ref: rcc2.ref, pin: "1", net: "CC2" })
    add({ ref: rcc2.ref, pin: "2", net: "GND" })
  }

  // Display ref: prefer existing U1.
  const schText = await readText(path.join(s.project.root, s.activeSchematic))
  const parsed = parseSexp(schText)
  const display = symbols(parsed.root).find((x) => (x.libId ?? "") === "Display_Character:ELD-426SYGWA") ?? null
  const displayRef = display?.ref ?? "U1"

  const units = findRole("counter_units")
  const tens = findRole("counter_tens")
  const mux = findRole("bcd_mux")
  const dec = findRole("bcd_to_7seg")
  if (!units || !tens || !mux || !dec) return opts.plan

  // Power pins by name (best-effort).
  for (const p of [units, tens, mux, dec, findRole("digit_scan_ff"), findRole("debounce_schmitt")].filter(Boolean) as ResolvedPart[]) {
    add({ ref: p.ref, pin: "VCC", net: "VCC" })
    add({ ref: p.ref, pin: "GND", net: "GND" })
    add({ ref: p.ref, pin: "VDD", net: "VCC" })
    add({ ref: p.ref, pin: "VSS", net: "GND" })
  }

  // Button -> debounce -> counter clocks (best-effort).
  const bUp = findRole("pushbutton_up") ?? null
  const bDn = findRole("pushbutton_down") ?? null
  if (bUp) {
    add({ ref: bUp.ref, pin: "1", net: "BTN_UP" })
    add({ ref: bUp.ref, pin: "2", net: "GND" })
  }
  if (bDn) {
    add({ ref: bDn.ref, pin: "1", net: "BTN_DOWN" })
    add({ ref: bDn.ref, pin: "2", net: "GND" })
  }
  const inv = findRole("debounce_schmitt")
  if (inv) {
    add({ ref: inv.ref, pin: "1", net: "BTN_UP" })
    add({ ref: inv.ref, pin: "2", net: "BTN_UP_DB" })
    add({ ref: inv.ref, pin: "3", net: "BTN_DOWN" })
    add({ ref: inv.ref, pin: "4", net: "BTN_DOWN_DB" })
  }
  add({ ref: units.ref, pin: "UP", net: "BTN_UP_DB" })
  add({ ref: units.ref, pin: "DOWN", net: "BTN_DOWN_DB" })

  // Counter outputs to digit nets.
  const digit0 = {
    QA: "D0_A",
    QB: "D0_B",
    QC: "D0_C",
    QD: "D0_D",
  }
  const digit1 = {
    QA: "D1_A",
    QB: "D1_B",
    QC: "D1_C",
    QD: "D1_D",
  }
  for (const [pin, net] of Object.entries(digit0)) add({ ref: units.ref, pin, net })
  for (const [pin, net] of Object.entries(digit1)) add({ ref: tens.ref, pin, net })

  // BCD mux wiring (74LS157 conventions: I0a/I1a -> Za, select S).
  const bcd = [
    { bit: "A", d0: "D0_A", d1: "D1_A", i0: "I0a", i1: "I1a", z: "Za" },
    { bit: "B", d0: "D0_B", d1: "D1_B", i0: "I0b", i1: "I1b", z: "Zb" },
    { bit: "C", d0: "D0_C", d1: "D1_C", i0: "I0c", i1: "I1c", z: "Zc" },
    { bit: "D", d0: "D0_D", d1: "D1_D", i0: "I0d", i1: "I1d", z: "Zd" },
  ]
  for (const w of bcd) {
    add({ ref: mux.ref, pin: w.i0, net: w.d0 })
    add({ ref: mux.ref, pin: w.i1, net: w.d1 })
    add({ ref: mux.ref, pin: w.z, net: `BCD_${w.bit}` })
  }
  add({ ref: mux.ref, pin: "S", net: "DIGSEL" })

  // Decoder inputs.
  add({ ref: dec.ref, pin: "A", net: "BCD_A" })
  add({ ref: dec.ref, pin: "B", net: "BCD_B" })
  add({ ref: dec.ref, pin: "C", net: "BCD_C" })
  add({ ref: dec.ref, pin: "D", net: "BCD_D" })

  // Segment resistors and display segment pins.
  const segRes = new Map<string, ResolvedPart>()
  for (const p of findAllRole("segment_res_")) {
    const m = p.role.toLowerCase().match(/segment_res_([a-g])/)?.[1] ?? null
    if (!m) continue
    segRes.set(m.toUpperCase(), p)
  }
  const segMap = [
    { s: "A", decPin: "a", dispPin: "a" },
    { s: "B", decPin: "b", dispPin: "b" },
    { s: "C", decPin: "c", dispPin: "c" },
    { s: "D", decPin: "d", dispPin: "d" },
    { s: "E", decPin: "e", dispPin: "e" },
    { s: "F", decPin: "f", dispPin: "f" },
    { s: "G", decPin: "g", dispPin: "g" },
  ]
  for (const m of segMap) {
    const r = segRes.get(m.s)
    if (!r) continue
    add({ ref: dec.ref, pin: m.decPin, net: `SEG_${m.s}_DRV` })
    add({ ref: r.ref, pin: "1", net: `SEG_${m.s}_DRV` })
    add({ ref: r.ref, pin: "2", net: `SEG_${m.s}` })
    add({ ref: displayRef, pin: m.dispPin, net: `SEG_${m.s}` })
  }

  // Digit anode drivers (common anode): connect CA pins through PNP transistors.
  const q0 = findRole("digit0_high_side")
  const q1 = findRole("digit1_high_side")
  const rb0 = findRole("digit0_base_res")
  const rb1 = findRole("digit1_base_res")
  if (q0 && rb0) {
    add({ ref: q0.ref, pin: "E", net: "VCC" })
    add({ ref: q0.ref, pin: "C", net: "CA_D1" })
    add({ ref: displayRef, pin: "CA_D1", net: "CA_D1" })
    add({ ref: rb0.ref, pin: "1", net: "DIG0_CTRL" })
    add({ ref: rb0.ref, pin: "2", net: "DIG0_BASE" })
    add({ ref: q0.ref, pin: "B", net: "DIG0_BASE" })
  }
  if (q1 && rb1) {
    add({ ref: q1.ref, pin: "E", net: "VCC" })
    add({ ref: q1.ref, pin: "C", net: "CA_D2" })
    add({ ref: displayRef, pin: "CA_D2", net: "CA_D2" })
    add({ ref: rb1.ref, pin: "1", net: "DIG1_CTRL" })
    add({ ref: rb1.ref, pin: "2", net: "DIG1_BASE" })
    add({ ref: q1.ref, pin: "B", net: "DIG1_BASE" })
  }

  // Digit select FF outputs (best-effort): Q and ~Q.
  const ff = findRole("digit_scan_ff")
  if (ff) {
    add({ ref: ff.ref, pin: "Q", net: "DIGSEL" })
    add({ ref: ff.ref, pin: "~Q", net: "DIGSEL_N" })
    // Drive digit controls; PNP bases need active-low to turn on.
    add({ ref: ff.ref, pin: "Q", net: "DIG1_CTRL" })
    add({ ref: ff.ref, pin: "~Q", net: "DIG0_CTRL" })
  }

  return opts.plan
}

async function validateAndFixFootprintsInPlan(opts: { projectRoot: string; plan: Plan; resolvedParts: ResolvedPart[] }) {
  // NOTE: footprint existence checks use a global search; pad checks use fp-lib-table / install libs.
  const fpByRef = new Map(opts.resolvedParts.filter((p) => p.footprint).map((p) => [normRef(p.ref), p.footprint!] as const))
  const existsCache = new Map<string, boolean>()

  const resolvedByRef = new Map(opts.resolvedParts.map((p) => [normRef(p.ref), p] as const))
  const padCache = new Map<string, Set<string> | null>()

  const symbolLibsCache: { loaded: boolean; libByName: Map<string, string>; libTextByPath: Map<string, string> } = {
    loaded: false,
    libByName: new Map(),
    libTextByPath: new Map(),
  }

  const ensureSymbolLibs = async () => {
    if (symbolLibsCache.loaded) return
    const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot })
    symbolLibsCache.libByName = new Map(libs.map((l) => [l.name, l.absPath] as const))
    symbolLibsCache.loaded = true
  }

  const loadSymbolDef = async (libId: string, unit: number) => {
    await ensureSymbolLibs()
    const [lib, name] = libId.split(":", 2)
    if (!lib || !name) return null
    const abs = symbolLibsCache.libByName.get(lib)
    if (!abs) return null
    const txt = symbolLibsCache.libTextByPath.get(abs) ?? (await readText(abs))
    symbolLibsCache.libTextByPath.set(abs, txt)
    return extractSymbolDefFromLibText(txt, name, unit)
  }

  const footprintPads = async (id: string) => {
    const key = id.trim()
    if (!key) return null
    const c = padCache.get(key)
    if (c) return c
    const pads = await readFootprintPadNumbers({ projectRoot: opts.projectRoot, footprintId: key })
    padCache.set(key, pads)
    return pads
  }

  const footprintHasAllSymbolPads = async (p: ResolvedPart, footprintId: string) => {
    const def = await loadSymbolDef(p.libId, p.unit ?? 1)
    if (!def) return { ok: true as const, missing: [] as string[] }
    const wantPins = Array.from(new Set(def.pins.map((x) => x.number).filter((x) => x && x.trim())))
    if (wantPins.length === 0) return { ok: true as const, missing: [] as string[] }
    const pads = await footprintPads(footprintId)
    if (!pads) return { ok: true as const, missing: [] as string[] }
    const missing = wantPins.filter((n) => !pads.has(n))
    return { ok: missing.length === 0, missing }
  }

  const fallbackFootprintFor = async (p: ResolvedPart) => {
    const name = p.libId.split(":", 2)[1] ?? ""
    const dipByName: Record<string, number> = {
      "74HC14": 14,
      "74LS14": 14,
      "74HC193": 16,
      "74LS192": 16,
      "74LS193": 16,
      "74LS47": 16,
      "4511": 16,
    }
    const dipN = dipByName[name] ?? null
    if (dipN && (p.libId.startsWith("74xx:") || p.libId.startsWith("4xxx:") || p.libId.startsWith("4xxx_IEEE:"))) {
      const exact = `Package_DIP:DIP-${dipN}_W7.62mm`
      const hits = await searchFootprints({ query: exact, limit: 10 })
      return hits.includes(exact) ? exact : (hits[0] ?? null)
    }
    if (p.role.toLowerCase().includes("push") || p.role.toLowerCase().includes("button") || p.libId === "Switch:SW_Push") {
      const exact = "Button_Switch_THT:SW_PUSH_6mm"
      const hits = await searchFootprints({ query: "SW_PUSH_6mm", limit: 20 })
      return hits.includes(exact) ? exact : (hits[0] ?? null)
    }
    return null
  }

  const footprintExists = async (id: string) => {
    const key = id.trim()
    if (!key) return false
    const c = existsCache.get(key)
    if (typeof c === "boolean") return c
    const hits = await searchFootprints({ query: key, limit: 50 })
    const ok = hits.includes(key)
    existsCache.set(key, ok)
    return ok
  }

  const before = opts.plan.ops.length
  const out: Plan["ops"] = []
  for (const op of opts.plan.ops) {
    if (op.type === "add_symbol") {
      const want = fpByRef.get(normRef(op.ref)) ?? op.footprint ?? null
      if (want && (await footprintExists(want))) {
        const rp = resolvedByRef.get(normRef(op.ref)) ?? null
        if (rp) {
          const ok = await footprintHasAllSymbolPads(rp, want)
          if (!ok.ok) {
            const fb = await fallbackFootprintFor(rp)
            if (fb && (await footprintExists(fb))) {
              const ok2 = await footprintHasAllSymbolPads(rp, fb)
              if (ok2.ok) {
                opts.plan.assumptions.push(`Replaced footprint for ${op.ref}: ${want} -> ${fb} (missing pads: ${ok.missing.slice(0, 6).join(", ")}${ok.missing.length > 6 ? "..." : ""})`)
                out.push({ ...op, footprint: fb })
                continue
              }
            }
            opts.plan.assumptions.push(`Dropped incompatible footprint for ${op.ref}: ${want} (missing pads: ${ok.missing.slice(0, 6).join(", ")}${ok.missing.length > 6 ? "..." : ""})`)
            out.push({ ...op, footprint: undefined })
            continue
          }
        }
        out.push({ ...op, footprint: want })
      } else if (want) {
        opts.plan.assumptions.push(`Dropped invalid footprint for ${op.ref}: ${want}`)
        out.push({ ...op, footprint: undefined })
      } else {
        out.push(op)
      }
      continue
    }
    if (op.type === "set_footprint") {
      const want = fpByRef.get(normRef(op.ref)) ?? op.footprint
      if (await footprintExists(want)) {
        const rp = resolvedByRef.get(normRef(op.ref)) ?? null
        if (rp) {
          const ok = await footprintHasAllSymbolPads(rp, want)
          if (!ok.ok) {
            const fb = await fallbackFootprintFor(rp)
            if (fb && (await footprintExists(fb))) {
              const ok2 = await footprintHasAllSymbolPads(rp, fb)
              if (ok2.ok) {
                opts.plan.assumptions.push(`Replaced set_footprint for ${op.ref}: ${want} -> ${fb} (missing pads: ${ok.missing.slice(0, 6).join(", ")}${ok.missing.length > 6 ? "..." : ""})`)
                out.push({ ...op, footprint: fb })
                continue
              }
            }
            opts.plan.assumptions.push(`Dropped set_footprint for ${op.ref} (incompatible footprint: ${want})`)
            continue
          }
        }
        out.push({ ...op, footprint: want })
      } else {
        opts.plan.assumptions.push(`Dropped set_footprint for ${op.ref} (unknown footprint: ${want})`)
      }
      continue
    }
    out.push(op)
  }

  opts.plan.ops = out
  const dropped = before - out.length
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} footprint ops with unknown ids.`)
  return opts.plan
}

async function autofillMissingFootprintsInPlan(opts: { session: Session; plan: Plan; plannedParts: ResolvedPart[] }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan
  const projectRoot = s.project.root

  const spec = (s.designSpec ?? null) as DesignSpec | null
  const passivesPref = spec?.assembly?.passives === "SMD" ? "SMD" : "THT"
  const txPref = (spec?.assembly?.transistors ?? "TO-92") as any

  const schText = await readText(path.join(projectRoot, s.activeSchematic))
  const parsed = parseSexp(schText)
  const existing = symbols(parsed.root)
  const existingByRef = new Map(existing.map((x) => [normRef(x.ref), x] as const))

  const existsCache = new Map<string, boolean>()
  const footprintExists = async (id: string) => {
    const key = id.trim()
    if (!key) return false
    const c = existsCache.get(key)
    if (typeof c === "boolean") return c
    const hits = await searchFootprints({ query: key, limit: 50 })
    const ok = hits.includes(key)
    existsCache.set(key, ok)
    return ok
  }

  const pickFirstFootprint = async (candidates: string[], searchQueries: string[]) => {
    for (const id of candidates) {
      if (await footprintExists(id)) return id
    }
    for (const q of searchQueries) {
      const hits = await searchFootprints({ query: q, limit: 25 })
      if (hits.length) return hits[0]!
    }
    return null
  }

  const pickDefaultFootprint = async (p: { libId: string; ref: string; value: string | null }) => {
    const libId = (p.libId ?? "").trim()
    const ref = normRef(p.ref)
    const val = (p.value ?? "").trim().toLowerCase()

    if (libId === "Device:R" || ref.startsWith("R")) {
      if (passivesPref === "SMD") {
        return await pickFirstFootprint(["Resistor_SMD:R_0805_2012Metric"], ["R_0805", "Resistor_SMD"])
      }
      return await pickFirstFootprint(["Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal"], ["DIN0207", "R_Axial_P7.62", "Resistor_THT"])
    }

    if (libId === "Device:C" || ref.startsWith("C")) {
      const isElectro = val.includes("uf") || val.includes("µf") || val.includes("10u") || val.includes("47u") || val.includes("100u")
      if (passivesPref === "SMD") {
        // Use a simple default for decoupling caps.
        return await pickFirstFootprint(["Capacitor_SMD:C_0805_2012Metric"], ["C_0805", "Capacitor_SMD"])
      }
      if (isElectro) {
        return await pickFirstFootprint(
          ["Capacitor_THT:CP_Radial_D5.0mm_P2.50mm"],
          ["CP_Radial_D5.0mm_P2.50mm", "CP_Radial", "Capacitor_THT"],
        )
      }
      return await pickFirstFootprint(
        ["Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm"],
        ["C_Disc_P5.00mm", "C_Disc", "Capacitor_THT"],
      )
    }

    if (libId === "Device:L" || ref.startsWith("L")) {
      if (passivesPref === "SMD") {
        return await pickFirstFootprint(["Inductor_SMD:L_0805_2012Metric"], ["L_0805", "Inductor_SMD"])
      }
      return await pickFirstFootprint(["Inductor_THT:L_Radial_D7.0mm_P5.00mm"], ["Inductor_THT", "L_Radial_P5.00mm", "L_Radial"])
    }

    if (libId.startsWith("Device:Q_") || ref.startsWith("Q")) {
      if (txPref === "None") return null
      if (txPref === "SOT-23") {
        return await pickFirstFootprint(["Package_TO_SOT_SMD:SOT-23"], ["Package_TO_SOT_SMD:SOT-23", "SOT-23"])
      }
      return await pickFirstFootprint(["Package_TO_SOT_THT:TO-92_Inline"], ["TO-92_Inline", "TO-92", "Package_TO_SOT_THT"])
    }

    return null
  }

  // Apply to planned additions first (prefer adding footprint directly to add_symbol/add_passive).
  let changed = 0
  for (const op of opts.plan.ops) {
    if (op.type === "add_symbol") {
      const fp = (op.footprint ?? "").trim()
      if (fp) continue
      const picked = await pickDefaultFootprint({ libId: op.libId, ref: op.ref, value: op.value })
      if (picked) {
        op.footprint = picked
        changed++
      }
      continue
    }
    if (op.type === "add_passive") {
      const fp = (op.footprint ?? "").trim()
      if (fp) continue
      const libId = op.kind === "R" ? "Device:R" : op.kind === "C" ? "Device:C" : "Device:L"
      const picked = await pickDefaultFootprint({ libId, ref: op.ref, value: op.value })
      if (picked) {
        op.footprint = picked
        changed++
      }
      continue
    }
  }

  // Now ensure existing symbols that are missing footprints get a set_footprint op.
  const alreadySet = new Set(
    opts.plan.ops
      .filter((o) => o.type === "set_footprint")
      .map((o) => normRef((o as any).ref)),
  )
  const addSymbolFp = new Map(
    opts.plan.ops
      .filter((o) => o.type === "add_symbol" && (o as any).footprint)
      .map((o) => [normRef((o as any).ref), String((o as any).footprint)] as const),
  )

  const inserts: Plan["ops"] = []
  for (const sym of existingByRef.values()) {
    const cur = (sym.footprint ?? "").trim()
    if (cur) continue
    const r = normRef(sym.ref)
    if (alreadySet.has(r)) continue
    if (addSymbolFp.has(r)) continue
    const picked = await pickDefaultFootprint({ libId: sym.libId ?? "", ref: sym.ref, value: sym.value })
    if (!picked) continue
    inserts.push({ type: "set_footprint", ref: sym.ref, footprint: picked })
    changed++
  }
  if (inserts.length) {
    // Put these early so downstream tools see footprints on the symbols.
    opts.plan.ops = [...inserts, ...opts.plan.ops]
  }
  if (changed > 0) opts.plan.assumptions.push(`Auto-assigned ${changed} default footprints for passives/discretes missing footprints.`)

  // Best-effort pad validation for newly assigned footprints on add_symbol ops (avoid obvious mismatches).
  const padChecked: string[] = []
  for (const op of opts.plan.ops) {
    if (op.type !== "add_symbol") continue
    const fp = (op.footprint ?? "").trim()
    if (!fp) continue
    const key = `${normRef(op.ref)}::${fp}`
    if (padChecked.includes(key)) continue
    padChecked.push(key)
    const pads = await readFootprintPadNumbers({ projectRoot, footprintId: fp })
    if (!pads) continue
    // For common passives/discretes, just ensure pad 1/2 exist (or B/C/E not meaningful).
    if (op.libId === "Device:R" || op.libId === "Device:C" || op.libId === "Device:L") {
      if (!pads.has("1") || !pads.has("2")) {
        opts.plan.assumptions.push(`Warning: chosen footprint for ${op.ref} (${fp}) does not have pads 1/2.`)
      }
    }
  }

  return opts.plan
}

function dedupeCreationOps(plan: Plan) {
  // If the model emits both add_symbol and add_passive for the same ref, keep add_symbol.
  // Also drop duplicate add_symbol/add_passive entries per ref.
  const seenAddSymbol = new Set<string>()
  const seenAddPassive = new Set<string>()
  const hasAddSymbolForRef = new Set<string>()
  for (const op of plan.ops) {
    if (op.type === "add_symbol") hasAddSymbolForRef.add(normRef(op.ref))
  }

  const before = plan.ops.length
  const out: Plan["ops"] = []
  for (const op of plan.ops) {
    if (op.type === "add_passive") {
      const r = normRef(op.ref)
      if (hasAddSymbolForRef.has(r)) {
        plan.assumptions.push(`Dropped add_passive for ${op.ref} because add_symbol for ${op.ref} is present.`)
        continue
      }
      if (seenAddPassive.has(r)) {
        plan.assumptions.push(`Dropped duplicate add_passive for ${op.ref}.`)
        continue
      }
      seenAddPassive.add(r)
      out.push(op)
      continue
    }
    if (op.type === "add_symbol") {
      const r = normRef(op.ref)
      if (seenAddSymbol.has(r)) {
        plan.assumptions.push(`Dropped duplicate add_symbol for ${op.ref}.`)
        continue
      }
      seenAddSymbol.add(r)
      out.push(op)
      continue
    }
    out.push(op)
  }
  plan.ops = out
  const dropped = before - out.length
  if (dropped > 0) plan.assumptions.push(`Dropped ${dropped} duplicate creation ops (add_symbol/add_passive).`)
  return plan
}

async function dropCreationOpsForExistingRefs(opts: { session: Session; plan: Plan }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan
  const existing = await existingRefSet(s)
  if (existing.size === 0) return opts.plan

  const before = opts.plan.ops.length
  const droppedRefs = new Set<string>()
  opts.plan.ops = opts.plan.ops.filter((op) => {
    if (op.type !== "add_symbol" && op.type !== "add_passive") return true
    const r = normRef(op.ref)
    if (!existing.has(r)) return true
    droppedRefs.add(r)
    return false
  })
  const dropped = before - opts.plan.ops.length
  if (dropped > 0) {
    const sample = Array.from(droppedRefs).slice(0, 8).join(", ")
    const more = droppedRefs.size > 8 ? ` (+${droppedRefs.size - 8} more)` : ""
    opts.plan.assumptions.push(`Dropped ${dropped} creation ops for refs that already exist in the schematic (${sample}${more}).`)
  }
  return opts.plan
}

async function dropOpsReferencingUnknownRefs(opts: { session: Session; plan: Plan }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan

  const existing = await existingRefSet(s)
  const created = new Set<string>()
  for (const op of opts.plan.ops) {
    if (op.type === "add_symbol" || op.type === "add_passive") created.add(normRef(op.ref))
  }
  const ok = new Set<string>([...existing, ...created])

  const before = opts.plan.ops.length
  let dropped = 0
  opts.plan.ops = opts.plan.ops.filter((op) => {
    const ref = (op as any).ref
    if (typeof ref !== "string") return true
    const r = normRef(ref)
    const keep = ok.has(r)
    if (keep) return true
    if (op.type === "connect_pin_net" || op.type === "set_footprint" || op.type === "set_value" || op.type === "set_property") {
      dropped++
      return false
    }
    return true
  })
  if (dropped > 0) opts.plan.assumptions.push(`Dropped ${dropped} ops that referenced symbols not present in schematic and not created by this plan.`)
  const after = opts.plan.ops.length
  if (before !== after && dropped === 0) {
    // no-op
  }
  return opts.plan
}

async function normalizeAddPassiveFootprints(opts: { projectRoot: string; plan: Plan }) {
  // Some models mistakenly put a *libId* (e.g. "Device:R") in add_passive.footprint.
  // If the footprint doesn't exist, clear it so our autofill can assign a real footprint id.
  const existsCache = new Map<string, boolean>()
  const footprintExists = async (id: string) => {
    const key = id.trim()
    if (!key) return false
    const c = existsCache.get(key)
    if (typeof c === "boolean") return c
    const hits = await searchFootprints({ query: key, limit: 50 })
    const ok = hits.includes(key)
    existsCache.set(key, ok)
    return ok
  }

  let cleared = 0
  for (const op of opts.plan.ops) {
    if (op.type !== "add_passive") continue
    const fp = (op.footprint ?? "").trim()
    if (!fp) continue
    if (!(await footprintExists(fp))) {
      op.footprint = undefined
      cleared++
    }
  }
  if (cleared > 0) opts.plan.assumptions.push(`Cleared ${cleared} invalid add_passive.footprint values (will auto-assign defaults).`)
  return opts.plan
}

async function fixTransistorSymbolFootprintMismatch(opts: { session: Session; plan: Plan }) {
  const s = opts.session
  if (!s.project || !s.activeSchematic) return opts.plan
  const projectRoot = s.project.root

  const schText = await readText(path.join(projectRoot, s.activeSchematic))
  const parsed = parseSexp(schText)
  const existing = symbols(parsed.root)

  const swaps: Plan["ops"] = []
  for (const sym of existing) {
    const libId = (sym.libId ?? "").trim()
    const fp = (sym.footprint ?? "").trim()
    if (!libId || !fp) continue

    // Device:Q_NPN uses pin numbers B/C/E which do not match common TO-92 footprints (pads 1/2/3).
    // Prefer Transistor_BJT:Q_NPN_EBC (pins 1/2/3) when using TO-92 footprints.
    const fpl = fp.toLowerCase()
    const isCommonNumberedFootprint = fpl.includes("to-92") || fpl.includes("sot-23")
    if (libId === "Device:Q_NPN" && isCommonNumberedFootprint) {
      swaps.push({ type: "swap_symbol", ref: sym.ref, libId: "Transistor_BJT:Q_NPN_EBC" } as any)
    }
    if (libId === "Device:Q_PNP" && isCommonNumberedFootprint) {
      swaps.push({ type: "swap_symbol", ref: sym.ref, libId: "Transistor_BJT:Q_PNP_EBC" } as any)
    }
  }
  if (swaps.length) {
    opts.plan.ops = [...swaps, ...opts.plan.ops]
    opts.plan.assumptions.push(`Inserted ${swaps.length} swap_symbol ops to fix transistor symbol/footprint pin-number mismatches.`)
  }

  // Also fix newly-added symbols in the same plan.
  let fixedAdds = 0
  for (const op of opts.plan.ops) {
    if (op.type !== "add_symbol") continue
    const fp = (op.footprint ?? "").trim().toLowerCase()
    if (!(fp.includes("to-92") || fp.includes("sot-23"))) continue
    if (op.libId === "Device:Q_NPN") {
      op.libId = "Transistor_BJT:Q_NPN_EBC"
      fixedAdds++
    }
    if (op.libId === "Device:Q_PNP") {
      op.libId = "Transistor_BJT:Q_PNP_EBC"
      fixedAdds++
    }
  }
  if (fixedAdds > 0) opts.plan.assumptions.push(`Adjusted ${fixedAdds} add_symbol ops to use Transistor_BJT:* symbols compatible with TO-92 footprints.`)

  return opts.plan
}

function parseLibId(libId: string) {
  const [lib, name] = libId.split(":", 2)
  return { lib: lib ?? "", name: name ?? "" }
}

function scoreCandidate(opts: { role: string; query: string; libId: string; pinsText: string }) {
  const { lib, name } = parseLibId(opts.libId)
  const q = opts.query.trim()
  const ql = q.toLowerCase()
  const nl = name.toLowerCase()
  let score = 0
  if (q && name === q) score += 8
  if (q && nl.includes(ql)) score += 3

  const role = opts.role.toLowerCase()
  const libl = lib.toLowerCase()
  const pins = opts.pinsText.toLowerCase()

  const preferLib = (...names: string[]) => {
    for (const n of names) if (libl === n.toLowerCase()) score += 4
  }
  const preferSym = (...names: string[]) => {
    for (const n of names) if (name.toLowerCase() === n.toLowerCase()) score += 6
  }
  const requirePins = (...names: string[]) => {
    for (const n of names) if (pins.includes(String(n).toLowerCase())) score += 2
  }

  if (role.includes("usb")) {
    preferLib("Connector")
    preferSym("USB_C_Receptacle_PowerOnly_24P", "USB_C_Receptacle_PowerOnly_6P", "USB_C_Receptacle")
    requirePins("vbus", "gnd")
  }
  if (role.includes("push") || role.includes("button") || role.includes("switch")) {
    preferLib("Switch")
    preferSym("SW_Push")
  }
  if (role.includes("schmitt") || role.includes("debounce")) {
    preferLib("74xx")
    preferSym("74HC14")
  }
  if (role.includes("counter")) {
    preferLib("74xx")
    preferSym("74HC193", "74LS192", "74LS193")
  }
  if (role.includes("7seg") || role.includes("7-seg") || role.includes("decoder")) {
    preferLib("74xx", "4xxx_IEEE")
    // For common-anode displays, 74LS47 is a strong default.
    preferSym("74LS47", "4511")
  }

  return score
}

async function resolveBlueprintParts(opts: { session: Session; blueprint: Blueprint }) {
  const s = opts.session
  if (!s.project) return { parts: [] as ResolvedPart[], notes: ["(no project open)"] }
  if (!s.activeSchematic) return { parts: [] as ResolvedPart[], notes: ["(no active schematic)"] }

  const projectRoot = s.project.root
  const schText = await readText(path.join(projectRoot, s.activeSchematic))
  const parsed = parseSexp(schText)
  const syms = symbols(parsed.root)
  const existingByRef = new Map(syms.map((x) => [normRef(x.ref), x] as const))

  const anchor = (() => {
    const displays = syms.filter((x) => (x.libId ?? "").startsWith("Display_") || (x.value ?? "").toLowerCase().includes("7") )
    const pts = displays.map((d) => d.at).filter(Boolean) as Array<{ x: number; y: number; rot: number }>
    if (pts.length === 0) {
      const any = syms.map((x) => x.at).filter(Boolean) as Array<{ x: number; y: number; rot: number }>
      if (any.length === 0) return { x: 0, y: 0 }
      return { x: any[0]!.x, y: any[0]!.y }
    }
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length
    return { x: Math.round(cx * 1000) / 1000, y: Math.round(cy * 1000) / 1000 }
  })()

  const libs = await discoverSymbolLibs({ projectRoot })
  const libByName = new Map(libs.map((l) => [l.name, l.absPath] as const))
  const libTextByPath = new Map<string, string>()

  const getDef = async (libId: string, unit: number) => {
    const { lib, name } = parseLibId(libId)
    if (!lib || !name) return null
    const absPath = libByName.get(lib)
    if (!absPath) return null
    const txt = libTextByPath.get(absPath) ?? (await readText(absPath))
    libTextByPath.set(absPath, txt)
    const def = extractSymbolDefFromLibText(txt, name, unit)
    return def
  }

  const pickAt = (idx: number, role: string) => {
    const baseX = anchor.x
    const baseY = anchor.y
    const col = idx % 3
    const row = Math.floor(idx / 3)
    const dx = 25.4 * (col + 1)
    const dy = 20.32 * row
    // Put power/connectors slightly left.
    const left = role.toLowerCase().includes("usb") ? -50.8 : -25.4
    return { x: baseX + left - dx, y: baseY + dy, rot: 0 }
  }

  const out: ResolvedPart[] = []
  const notes: string[] = []

  const pickFootprint = async (part: { role: string; libId: string; pinCount: number }, hint?: string) => {
    const pickExactOrFirst = async (query: string, exact?: string) => {
      const hits = await searchFootprints({ query, limit: 25 })
      if (hits.length === 0) return null
      if (exact) {
        const e = hits.find((h) => h === exact)
        if (e) return e
      }
      return hits[0]!
    }

    if (hint && hint.trim()) {
      const hits = await searchFootprints({ query: hint.trim(), limit: 10 })
      return hits[0] ?? null
    }

    const role = part.role.toLowerCase()
    const libId = part.libId

    // Common multi-unit/logic parts: infer package from part name, not unit pin count.
    const name = libId.split(":", 2)[1] ?? ""
    const dipByName: Record<string, number> = {
      "74HC14": 14,
      "74LS14": 14,
      "74HC193": 16,
      "74LS192": 16,
      "74LS193": 16,
      "74LS47": 16,
      "4511": 16,
    }
    const dipN = dipByName[name] ?? null
    if (dipN && (libId.startsWith("74xx:") || libId.startsWith("4xxx:") || libId.startsWith("4xxx_IEEE:"))) {
      const exact = `Package_DIP:DIP-${dipN}_W7.62mm`
      return await pickExactOrFirst(`DIP-${dipN}_W7.62mm`, exact)
    }

    if (role.includes("push") || role.includes("button") || libId === "Switch:SW_Push") {
      return await pickExactOrFirst("SW_PUSH_6mm", "Button_Switch_THT:SW_PUSH_6mm")
    }
    if (role.includes("usb") || libId.toLowerCase().includes("usb_c_receptacle")) {
      return await pickExactOrFirst("USB_C_Receptacle")
    }
    if (libId.startsWith("74xx:") || libId.startsWith("4xxx:") || libId.startsWith("4xxx_IEEE:")) {
      const n = part.pinCount
      if (n >= 8 && n <= 40) {
        const exact = `Package_DIP:DIP-${n}_W7.62mm`
        return await pickExactOrFirst(`DIP-${n}_W7.62mm`, exact)
      }
    }
    return null
  }

  for (let i = 0; i < opts.blueprint.parts.length; i++) {
    const part = opts.blueprint.parts[i]!
    const unit = part.unit ?? 1

    const existing = existingByRef.get(normRef(part.ref)) ?? null
    if (existing?.libId) {
      const chosen = existing.libId
      const def = await getDef(chosen, existing.unit ?? unit)
      if (!def) {
        notes.push(`Failed to load symbol def for existing ${part.ref}: ${chosen}`)
        continue
      }
      const pinsSample = def.pins
        .slice(0, 18)
        .map((p) => `${p.number}=${(p.name ?? "").trim()}`.replace(/\s+/g, " "))
        .filter((x) => x !== "")
        .join(", ")
      const pinCount = new Set(def.pins.map((p) => p.number)).size
      const footprint = existing.footprint?.trim() ? existing.footprint : await pickFootprint({ role: part.role, libId: chosen, pinCount }, part.footprintHint)

      out.push({
        role: part.role,
        ref: existing.ref,
        value: existing.value ?? part.value,
        libId: chosen,
        unit: existing.unit ?? unit,
        footprintHint: part.footprintHint,
        footprint: footprint ?? undefined,
        at: existing.at ? { x: existing.at.x, y: existing.at.y, rot: existing.at.rot } : pickAt(i, part.role),
        pinsSample,
        existing: true,
      })
      notes.push(`Reusing existing symbol ${existing.ref} (${chosen}) from schematic.`)
      continue
    }

    // Passives: do not symbol-search by value/query; always use Device library symbols.
    if (isPassiveRef(part.ref)) {
      const libId = passiveLibIdForRef(part.ref)
      if (!libId) {
        notes.push(`Failed to infer passive libId for ${part.ref}`)
        continue
      }
      // Use a stable placement near the anchor. PinsSample is only informational for the planner.
      out.push({
        role: part.role,
        ref: part.ref,
        value: part.value,
        libId,
        unit: 1,
        footprintHint: part.footprintHint,
        footprint: undefined,
        at: pickAt(i, part.role),
        pinsSample: "1=1, 2=2",
      })
      notes.push(`Resolved ${part.ref} as passive (${libId}).`)
      continue
    }

    const query = aliasQueryForCommonSymbols(part.query)
    const hits = await searchSymbols({ projectRoot, query, limit: 20 })
    if (hits.length === 0) {
      notes.push(`No symbol hits for ${part.ref} (${part.query}). Try /symbols search ${JSON.stringify(query)}.`)
      continue
    }

    let best: { libId: string; score: number; pinsSample: string } | null = null
    for (const h of hits.slice(0, 12)) {
      const def = await getDef(h.libId, unit)
      if (!def) continue
      const pinsSample = def.pins
        .slice(0, 18)
        .map((p) => `${p.number}=${(p.name ?? "").trim()}`.replace(/\s+/g, " "))
        .filter((x) => x !== "")
        .join(", ")
      const score = scoreCandidate({ role: part.role, query, libId: h.libId, pinsText: pinsSample })
      if (!best || score > best.score) best = { libId: h.libId, score, pinsSample }
    }

    const chosen = best?.libId ?? hits[0]!.libId
    const def = await getDef(chosen, unit)
    if (!def) {
      notes.push(`Failed to load symbol def for ${part.ref}: ${chosen}`)
      continue
    }
    const pinsSample = best?.pinsSample
      ? best.pinsSample
      : def.pins
          .slice(0, 18)
          .map((p) => `${p.number}=${(p.name ?? "").trim()}`.replace(/\s+/g, " "))
          .filter((x) => x !== "")
          .join(", ")

    const pinCount = new Set(def.pins.map((p) => p.number)).size
    const footprint = await pickFootprint({ role: part.role, libId: chosen, pinCount }, part.footprintHint)

    out.push({
      role: part.role,
      ref: part.ref,
      value: part.value,
      libId: chosen,
      unit,
      footprintHint: part.footprintHint,
      footprint: footprint ?? undefined,
      at: pickAt(i, part.role),
      pinsSample,
    })
  }

  return { parts: out, notes }
}

async function callBlueprint(s: Session, request: string, extra?: { contextAnswers?: string }): Promise<Blueprint> {
  if (!s.provider) throw new Error("No provider configured. See README for ~/.config/kikrab/config.json")
  const ctx = await buildContext(s)
  const history = s.history.slice(-6).map((m) => ({ role: m.role, content: m.content }))
  const libHints = await buildLibraryHints(s, request)
  const specBlock = s.designSpec ? `DesignSpec:\n${JSON.stringify(s.designSpec, null, 2)}` : ""
  const answersBlock = (extra?.contextAnswers ?? "").trim() ? `ContextAnswers:\n${String(extra?.contextAnswers ?? "").trim()}` : ""
  const userContent = `UserRequest: ${request}\n\nContext:\n${ctx}${answersBlock ? `\n\n${answersBlock}` : ""}\n\nLibraryHints:\n${libHints}${specBlock ? `\n\n${specBlock}` : ""}`
  const messages: ChatMessage[] = [{ role: "system", content: KIKRAB_BLUEPRINT_PROMPT }, ...history, { role: "user", content: userContent }]
  const result = await s.provider.chat(messages)
  const bp = parseBlueprintJson(result.content)
  return BlueprintSchema.parse(bp)
}

function enforceRequiredBlueprintParts(opts: { request: string; blueprint: Blueprint }) {
  const req = opts.request.toLowerCase()
  const bp = opts.blueprint
  const roles = new Set(bp.parts.map((p) => p.role.toLowerCase()))

  const hasRole = (needle: string) => Array.from(roles).some((r) => r.includes(needle))

  if ((req.includes("usb") || req.includes("usb-c") || req.includes("type-c")) && !hasRole("usb")) {
    bp.parts.push({ role: "usb_c_power_in", ref: "J1", value: "USB-C Power", query: "USB_C_Receptacle_PowerOnly_24P" })
  }

  if ((req.includes("button") || req.includes("push") || req.includes("up/down") || req.includes("up down")) && !hasRole("pushbutton")) {
    // Provide explicit up/down roles so wiring heuristics can key off them.
    bp.parts.push({ role: "pushbutton_up", ref: "S1", value: "pushbutton_up", query: "SW_Push" })
    bp.parts.push({ role: "pushbutton_down", ref: "S2", value: "pushbutton_down", query: "SW_Push" })
  }

  return bp
}

function looksLikeTwoDigit7SegCounterRequest(request: string) {
  const r = request.toLowerCase()
  const wantsCounter = r.includes("counter") || r.includes("count")
  const wants7seg = r.includes("7-seg") || r.includes("7seg") || r.includes("seven segment") || r.includes("7 segment")
  const wantsTwo = r.includes("2-digit") || r.includes("two digit") || r.includes("2 digit") || r.includes("2-digit") || r.includes("00")
  return wantsCounter && wants7seg && wantsTwo
}

async function detectSharedSegmentCommonAnodeDisplay(s: Session) {
  if (!s.project || !s.activeSchematic) return false
  const schText = await readText(path.join(s.project.root, s.activeSchematic))
  const parsed = parseSexp(schText)
  const syms = symbols(parsed.root)
  // Heuristic: ELD-426SYGWA is a dual-digit common-anode with shared segments.
  return syms.some((x) => (x.libId ?? "") === "Display_Character:ELD-426SYGWA")
}

function ensureBlueprintPart(bp: Blueprint, part: Blueprint["parts"][number]) {
  const wantRef = normRef(part.ref)
  const wantRole = part.role.toLowerCase()
  const has = bp.parts.some((p) => normRef(p.ref) === wantRef || p.role.toLowerCase() === wantRole)
  if (!has) bp.parts.push(part)
}

async function enforceTwoDigit7SegCounterBlueprintParts(opts: { session: Session; request: string; blueprint: Blueprint }) {
  if (!looksLikeTwoDigit7SegCounterRequest(opts.request)) return opts.blueprint
  const bp = opts.blueprint
  const spec = (opts.session.designSpec ?? null) as DesignSpec | null
  const wantsUsb = Boolean(spec?.power?.usbC?.enabled)

  const sharedCA = await detectSharedSegmentCommonAnodeDisplay(opts.session)

  // Core blocks.
  if (wantsUsb) ensureBlueprintPart(bp, { role: "usb_c_power_in", ref: "J1", value: "USB-C Power", query: "USB_C_Receptacle_PowerOnly_24P" })
  ensureBlueprintPart(bp, { role: "pushbutton_up", ref: "S1", value: "Pushbutton", query: "SW_Push" })
  ensureBlueprintPart(bp, { role: "pushbutton_down", ref: "S2", value: "Pushbutton", query: "SW_Push" })

  // Debounce.
  if ((spec?.buttons?.debounce ?? "SchmittRc") === "SchmittRc") {
    ensureBlueprintPart(bp, { role: "debounce_schmitt", ref: "U2", value: "74HC14", query: "74HC14" })
  }

  // Counter + decode. Prefer BCD-native parts when doing decimal 2-digit.
  ensureBlueprintPart(bp, { role: "counter_units", ref: "U3", value: "74HC192", query: "74HC192" })
  ensureBlueprintPart(bp, { role: "counter_tens", ref: "U4", value: "74HC192", query: "74HC192" })

  if (sharedCA) {
    // Shared segments: must multiplex. Use one decoder + a BCD mux.
    ensureBlueprintPart(bp, { role: "bcd_mux", ref: "U5", value: "74LS157", query: "74LS157" })
    ensureBlueprintPart(bp, { role: "bcd_to_7seg", ref: "U6", value: "74LS47", query: "74LS47" })
    ensureBlueprintPart(bp, { role: "digit_scan_ff", ref: "U7", value: "74HC74", query: "74HC74" })
  } else {
    // Fallback: still add a decoder (let LLM decide multiplexing).
    ensureBlueprintPart(bp, { role: "bcd_to_7seg", ref: "U6", value: "74LS47", query: "74LS47" })
  }

  // USB-C CC pulldowns.
  if (wantsUsb && (spec?.power?.usbC?.addCcPulldowns ?? true)) {
    ensureBlueprintPart(bp, { role: "usb_cc1_pd", ref: "R10", value: "5.1k", query: "R" })
    ensureBlueprintPart(bp, { role: "usb_cc2_pd", ref: "R11", value: "5.1k", query: "R" })
  }

  // Segment resistors: 7 resistors shared across digits for multiplexed shared-segment display.
  if (sharedCA) {
    const segs = ["A", "B", "C", "D", "E", "F", "G"]
    for (let i = 0; i < segs.length; i++) {
      ensureBlueprintPart(bp, { role: `segment_res_${segs[i]!.toLowerCase()}`, ref: `R${i + 1}`, value: "330", query: "R" })
    }
  }

  // Digit enable high-side drivers.
  if (sharedCA) {
    if ((spec?.assembly?.transistors ?? "TO-92") !== "None") {
      ensureBlueprintPart(bp, { role: "digit0_high_side", ref: "Q1", value: "2N3906", query: "2N3906" })
      ensureBlueprintPart(bp, { role: "digit1_high_side", ref: "Q2", value: "2N3906", query: "2N3906" })
      ensureBlueprintPart(bp, { role: "digit0_base_res", ref: "R20", value: "4.7k", query: "R" })
      ensureBlueprintPart(bp, { role: "digit1_base_res", ref: "R21", value: "4.7k", query: "R" })
    }
  }

  // Decoupling caps (at least one; tool can add more later).
  ensureBlueprintPart(bp, { role: "decoupling_cap", ref: "C1", value: "100nF", query: "C" })

  return bp
}

function assertResolverCoverageOrThrow(opts: { request: string; resolvedParts: ResolvedPart[]; resolverNotes: string[] }) {
  const req = opts.request.toLowerCase()
  const parts = opts.resolvedParts

  const hasUsb = parts.some((p) => p.role.toLowerCase().includes("usb") || p.libId.toLowerCase().includes("usb"))
  const btnCount = parts.filter((p) => {
    const r = p.role.toLowerCase()
    return r.includes("pushbutton") || r.includes("button") || r.includes("switch") || p.libId === "Switch:SW_Push"
  }).length
  const hasCounter = parts.some((p) => {
    const r = p.role.toLowerCase()
    return r.includes("counter") || ["74xx:74HC193", "74xx:74LS192", "74xx:74LS193"].includes(p.libId)
  })

  const wantsUsb = req.includes("usb") || req.includes("usb-c") || req.includes("type-c")
  const wantsButtons = req.includes("button") || req.includes("push") || req.includes("up/down") || req.includes("up down")
  const wantsCounter = req.includes("counter")

  const missing: string[] = []
  if (wantsUsb && !hasUsb) missing.push("USB-C power input")
  if (wantsButtons && btnCount < 2) missing.push("two pushbuttons")
  if (wantsCounter && !hasCounter) missing.push("counter")

  if (missing.length === 0) return
  const hints = opts.resolverNotes.filter(Boolean).slice(0, 4).map((n) => `- ${n}`).join("\n")
  const extra = hints ? `\nResolver notes:\n${hints}` : ""
  throw new Error(`Blocked: missing required resolved parts (${missing.join(", ")}).\nThis usually means the symbol search returned no local hits for a required role. Try /symbols search for the missing part names and re-run /plan.${extra}`)
}

function pickBestSymbolHit(symName: string, hits: Array<{ libId: string }>) {
  const want = symName.trim()
  if (!want) return hits[0]?.libId ?? null
  const exact = hits.find((h) => h.libId.split(":", 2)[1] === want)
  return (exact ?? hits[0])?.libId ?? null
}

function enforceResolvedPartsOnPlan(plan: Plan, parts: ResolvedPart[]) {
  const map = new Map(parts.map((p) => [normRef(p.ref), p] as const))
  const present = new Set<string>()
  const nextOps: Plan["ops"] = []

  for (const op of plan.ops) {
    if (op.type !== "add_symbol") {
      nextOps.push(op)
      continue
    }
    const p = map.get(normRef(op.ref))
    if (!p) {
      // Drop unexpected symbol additions; they tend to be hallucinated and will fail apply.
      plan.assumptions.push(`Dropped add_symbol for ${op.ref} (${op.libId}) because it was not in resolved parts list.`)
      continue
    }
    if (p.existing) {
      plan.assumptions.push(`Dropped add_symbol for ${op.ref} (${op.libId}) because ${op.ref} already exists in the schematic.`)
      continue
    }
    present.add(normRef(op.ref))
    // Enforce resolver decisions; do not let the model override libId/unit/value/footprint.
    op.libId = p.libId
    op.value = p.value
    op.at = { x: p.at.x, y: p.at.y, rot: p.at.rot }
    op.unit = p.unit
    if (p.footprint) op.footprint = p.footprint
    nextOps.push(op)
  }

  // Ensure all resolved parts are present.
  const inserts: Plan["ops"] = []
  for (const p of parts) {
    if (p.existing) continue
    if (present.has(normRef(p.ref))) continue
    inserts.push({
      type: "add_symbol",
      libId: p.libId,
      ref: p.ref,
      value: p.value,
      footprint: p.footprint,
      at: { x: p.at.x, y: p.at.y, rot: p.at.rot ?? 0 },
      unit: p.unit,
    })
  }
  plan.ops = [...inserts, ...nextOps]
  return plan
}

async function normalizePlanSymbolLibIds(opts: { projectRoot: string; plan: Plan }) {
  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot })
  const libByName = new Map(libs.map((l) => [l.name, l.absPath] as const))
  const libTextByPath = new Map<string, string>()

  const exists = async (libId: string, unit?: number) => {
    const [libName, symName] = libId.split(":", 2)
    if (!libName || !symName) return false
    const absPath = libByName.get(libName)
    if (!absPath) return false
    const txt = libTextByPath.get(absPath) ?? (await readText(absPath))
    libTextByPath.set(absPath, txt)
    const def = extractSymbolDefFromLibText(txt, symName, unit ?? 1)
    return Boolean(def)
  }

  const fixes: Array<{ ref: string; from: string; to: string }> = []
  const unresolved: Array<{ ref: string; libId: string; query: string }> = []

  for (const op of opts.plan.ops) {
    if (op.type !== "add_symbol") continue
    const ok = await exists(op.libId, op.unit)
    if (ok) continue

    const parts = op.libId.split(":", 2)
    const symName = (parts[1] ?? parts[0] ?? "").trim()
    if (!symName) continue

    const hits = await searchSymbols({ projectRoot: opts.projectRoot, query: symName, limit: 12 })
    if (hits.length === 0) {
      unresolved.push({ ref: op.ref, libId: op.libId, query: symName })
      continue
    }
    const chosen = pickBestSymbolHit(symName, hits)
    if (!chosen || chosen === op.libId) continue

    // Only apply the fix if the chosen libId truly exists.
    const ok2 = await exists(chosen, op.unit)
    if (!ok2) continue

    fixes.push({ ref: op.ref, from: op.libId, to: chosen })
    op.libId = chosen
  }

  if (unresolved.length) {
    const bad = new Set(unresolved.map((u) => normRef(u.ref)))
    opts.plan.ops = opts.plan.ops.filter((op) => {
      if (op.type === "add_symbol" && bad.has(normRef(op.ref))) return false
      if (op.type === "connect_pin_net" && bad.has(normRef(op.ref))) return false
      return true
    })
    for (const u of unresolved) {
      opts.plan.assumptions.push(`Missing local symbol for ${u.ref} (${u.libId}). Run /symbols search ${u.query} and re-plan.`)
    }
    const qs = unresolved
      .slice(0, 4)
      .map((u) => `${u.ref}=${u.query}`)
      .join(", ")
    const more = unresolved.length > 4 ? ` (+${unresolved.length - 4} more)` : ""
    opts.plan.summary = `${opts.plan.summary} I couldn't find some symbols in your local libraries (${qs}${more}). Run /symbols search <term> for those parts and re-run /plan.`
  }

  return { fixes, unresolved }
}

async function cmdOpen(s: Session, arg: string | undefined) {
  const dir = arg ? path.resolve(s.cwd, arg) : s.cwd
  const { config } = await loadConfig({ projectDir: dir })
  s.config = config
  s.provider = config.provider ? createProvider(config.provider) : null
  const proj = await openProject(s, dir)
  s.designSpec = (await loadDesignSpec(proj.root)) ?? null
  console.log(`Opened ${proj.root}`)
  console.log(`Schematics: ${proj.schematics.length}`)
  if (s.activeSchematic) console.log(`Active: ${s.activeSchematic}`)
}

async function cmdSpec(s: Session, ask: AskFn, rest: string[]) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.")
    return
  }
  const sub = (rest[0] ?? "").trim().toLowerCase()
  if (!sub || sub === "show") {
    if (!s.designSpec) console.log("(no design spec set)")
    else console.log(JSON.stringify(s.designSpec, null, 2))
    console.log("\nUse /spec set to run the intake wizard.")
    return
  }
  if (sub === "set" || sub === "wizard") {
    const spec = await ensureDesignSpec({ session: s, ask, mode: "basic", force: true })
    console.log("Saved design spec:")
    console.log(JSON.stringify(spec, null, 2))
    return
  }
  if (sub === "clear") {
    s.designSpec = null
    await clearDesignSpec(s.project.root)
    console.log("Cleared design spec.")
    return
  }
  if (sub === "defaults") {
    const spec = defaultDesignSpec()
    s.designSpec = spec
    await persistDesignSpec(s.project.root, spec)
    console.log("Wrote default design spec.")
    return
  }
  console.log("Usage: /spec [show|set|clear|defaults]")
}

function cmdStatus(s: Session) {
  console.log(
    formatStatus({
      cwd: s.cwd,
      projectRoot: s.project?.root,
      proFile: s.project?.proFile,
      schematics: s.project ? String(s.project.schematics.length) : null,
      activeSchematic: s.activeSchematic,
      lastPlanId: s.plan?.id,
      lastApplyAt: s.lastApply?.createdAt,
    }),
  )
}

function cmdFiles(s: Session) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.")
    return
  }
  if (s.project.schematics.length === 0) {
    console.log("No .kicad_sch files found.")
    return
  }
  for (const f of s.project.schematics) {
    const marker = f === s.activeSchematic ? "*" : " "
    console.log(`${marker} ${f}`)
  }
}

async function cmdPlan(s: Session, request: string, ask: AskFn) {
  if (!s.project) throw new Error("No project open. Use /open <path>.")
  if (!s.activeSchematic) throw new Error("No active schematic. Use /open <path> and /files to select one.")

  // Do not run a hardcoded intake wizard during /plan.
  // If a DesignSpec exists, we'll pass it through. Otherwise the model can ask targeted questions.
  try {
    if (!s.designSpec && s.project) s.designSpec = (await loadDesignSpec(s.project.root)) ?? null
  } catch {
    // ignore
  }

  setStatus("Planning: questions")
  const questionnaire = await callQuestionnaire(s, request)
  let contextAnswers = ""
  if (questionnaire.questions.length) {
    console.log(chalk.cyan("\n=== Question Phase ==="))
    if (questionnaire.intro.trim()) console.log(questionnaire.intro.trim())

    // Show all questions first, then collect answers one-by-one.
    for (let i = 0; i < questionnaire.questions.length; i++) {
      const q = questionnaire.questions[i]!
      const why = (q.why ?? "").trim()
      const def = (q.default ?? "").trim()
      console.log(chalk.cyan(`${i + 1}) ${q.question.trim()}`))
      if (def) console.log(chalk.dim(`   default: ${def}`))
      if (why) console.log(chalk.dim(`   why: ${why}`))
    }

    const lines: string[] = []
    for (let i = 0; i < questionnaire.questions.length; i++) {
      const q = questionnaire.questions[i]!
      console.log(chalk.cyan(`\nQ${i + 1}/${questionnaire.questions.length}: ${q.question.trim()}`))
      const def = (q.default ?? "").trim()
      const prompt = def ? `Answer${fmtDefault(def)}: ` : "Answer: "
      const raw = await ask(prompt)
      const ans = String(raw ?? "").trim()
      const finalAns = ans || def
      console.log(chalk.dim(`A${i + 1}/${questionnaire.questions.length}: ${finalAns || ""}`))
      lines.push(`- ${q.id}: ${finalAns || "(no answer)"}`)
    }
    contextAnswers = lines.join("\n")
  }

  setStatus("Planning: blueprint")
  const blueprint0 = await callBlueprint(s, request, { contextAnswers })
  let blueprint = enforceRequiredBlueprintParts({ request, blueprint: blueprint0 })
  setStatus("Planning: archetype")
  blueprint = await enforceTwoDigit7SegCounterBlueprintParts({ session: s, request, blueprint })
  setStatus("Planning: resolve parts")
  const resolved = await resolveBlueprintParts({ session: s, blueprint })
  const sanitized = await sanitizeResolvedPartRefs({ session: s, parts: resolved.parts })
  const renameNotes = Array.from(sanitized.refMap.entries()).map(([from, to]) => `Ref collision: ${from} -> ${to}`)

   assertResolverCoverageOrThrow({ request, resolvedParts: sanitized.parts, resolverNotes: [...resolved.notes, ...renameNotes] })
  setStatus("Planning: model ops")
  const plan0 = await callPlanner(s, request, "plan", {
    resolvedParts: sanitized.parts,
    resolverNotes: [...resolved.notes, ...renameNotes],
    contextAnswers,
  })
  let plan = enforceResolvedPartsOnPlan(plan0, sanitized.parts)
  plan = dedupeCreationOps(plan)
  const plannedRefs = new Set<string>(sanitized.parts.map((p) => p.ref))
  setStatus("Planning: augment wiring")
  plan = await augmentRoleBasedWiring({ session: s, plan, plannedParts: sanitized.parts })
  plan = await augmentTwoDigit7SegCounterWiring({ session: s, plan, plannedParts: sanitized.parts })
  setStatus("Planning: sanitize ops")
  plan = await filterDanglingConnectPinNetOps({ session: s, plan, plannedRefs })
  plan = await filterDanglingRefOps({ session: s, plan, plannedRefs })
  plan = await filterInvalidRenameNetOps({ session: s, plan })
  plan = await filterAndFixInvalidConnectPinNetOps({ session: s, plan, plannedParts: sanitized.parts })
  setStatus("Planning: footprints")
  plan = await validateAndFixFootprintsInPlan({ projectRoot: s.project.root, plan, resolvedParts: sanitized.parts })
  plan = await normalizeAddPassiveFootprints({ projectRoot: s.project.root, plan })
  plan = await autofillMissingFootprintsInPlan({ session: s, plan, plannedParts: sanitized.parts })
  setStatus("Planning: symbol fixes")
  plan = await fixTransistorSymbolFootprintMismatch({ session: s, plan })
  setStatus("Planning: finalize")
  plan = await dropCreationOpsForExistingRefs({ session: s, plan })
  plan = await dropOpsReferencingUnknownRefs({ session: s, plan })
  const fixes = s.project ? await normalizePlanSymbolLibIds({ projectRoot: s.project.root, plan }) : { fixes: [], unresolved: [] }
  const id = `${timestamp()}`
  s.plan = { id, createdAt: new Date().toISOString(), json: plan }
  s.history.push({ role: "user", content: request })
  s.history.push({ role: "assistant", content: JSON.stringify(plan) })
  console.log(formatPlan(plan))
  if (fixes.fixes.length) {
    for (const f of fixes.fixes.slice(0, 8)) console.log(chalk.dim(`Resolved ${f.ref}: ${f.from} -> ${f.to}`))
    if (fixes.fixes.length > 8) console.log(chalk.dim(`Resolved ${fixes.fixes.length - 8} more symbols...`))
  }
  if (plan.ops.length) console.log(chalk.dim(`\nRun /apply to execute plan ${id}`))
}

function planContextDir(s: Session) {
  const root = s.project?.root ?? s.cwd
  return path.join(root, "kikrab-context")
}

function hasPathSep(p: string) {
  return p.includes("/") || p.includes("\\")
}

async function cmdPlanSave(s: Session, name?: string) {
  if (!s.plan) throw new Error("No plan in memory. Use /plan <request> first.")

  const dir = planContextDir(s)
  const defaultName = `plan-${s.plan.id}.json`
  const base = (name && name.trim()) || defaultName
  const filePath = hasPathSep(base) ? path.resolve(s.cwd, base) : path.join(dir, base)

  const payload = JSON.stringify(s.plan, null, 2)
  await writeText(filePath, payload)
  console.log(`Saved plan to ${filePath}`)
}

async function cmdPlanLoad(s: Session, p?: string) {
  const dir = planContextDir(s)
  const base = (p && p.trim()) || ""
  if (!base) {
    console.log("Usage: /plan load <path.json>")
    console.log(`Tip: saved plans default to ${dir}`)
    return
  }

  const filePath = hasPathSep(base) ? path.resolve(s.cwd, base) : path.join(dir, base)
  const txt = await readText(filePath)
  let parsed: any
  try {
    parsed = JSON.parse(txt)
  } catch (e) {
    throw new Error(`Invalid JSON in ${filePath}`)
  }

  // Accept either a raw Plan object or a wrapped {id, createdAt, json}.
  if (parsed && typeof parsed === "object" && parsed.json && typeof parsed.json === "object") {
    const plan = PlanSchema.parse(parsed.json)
    const id = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id : `${timestamp()}`
    const createdAt = typeof parsed.createdAt === "string" && parsed.createdAt.trim() ? parsed.createdAt : new Date().toISOString()
    s.plan = { id, createdAt, json: plan }
    console.log(`Loaded plan ${id} from ${filePath}`)
    return
  }

  const plan = PlanSchema.parse(parsed)
  const id = `${timestamp()}`
  s.plan = { id, createdAt: new Date().toISOString(), json: plan }
  console.log(`Loaded plan ${id} from ${filePath}`)
}

async function cmdApply(s: Session, planId?: string) {
  if (!s.project) throw new Error("No project open")
  if (!s.plan) throw new Error("No plan in memory. Use /plan <request> first.")
  if (planId && planId !== s.plan.id) throw new Error(`Only last plan is available in-memory (last: ${s.plan.id})`)

  const plan = PlanSchema.parse(s.plan.json)
  if (plan.ops.length === 0) {
    console.log("Plan has no ops to apply.")
    return
  }

  setStatus("Apply: preflight + write")
  const out = await applyOps({ projectRoot: s.project.root, activeSchematic: s.activeSchematic, ops: plan.ops, validateWithKiCadCli: true })
  setStatus("Apply: done")
  s.lastApply = { createdAt: new Date().toISOString(), backups: out.backups, diffs: out.diffs }
  await persistLastApply(s.project.root, s.lastApply)

  for (const sum of out.summaries) console.log(sum)
  for (const d of out.diffs) {
    console.log(chalk.bold(`\nDiff: ${d.file}`))
    console.log(d.diff)
  }
  if (out.backups.length) console.log(chalk.dim(`Backups saved under ${path.join(s.project.root, ".kikrab", "backups")}`))
}

function cmdDiff(s: Session) {
  if (!s.lastApply) {
    console.log("No diff available. Apply a plan first.")
    return
  }
  for (const d of s.lastApply.diffs) {
    console.log(chalk.bold(`Diff: ${d.file}`))
    console.log(d.diff)
  }
}

async function cmdUndo(s: Session) {
  if (!s.project) throw new Error("No project open")
  const rec = s.lastApply ?? (await loadLastApply(s.project.root))
  if (!rec) throw new Error("No last apply record found")
  for (const b of rec.backups) {
    const dst = path.join(s.project.root, b.file)
    const backup = b.backupPath
    if (!(await pathExists(backup))) throw new Error(`Missing backup file: ${backup}`)
    const txt = await readText(backup)
    await writeText(dst, txt)
  }
  console.log("Restored last backups.")
}

function cmdOps(s: Session) {
  if (!s.plan) {
    console.log("No plan in memory.")
    return
  }
  console.log(JSON.stringify(s.plan.json, null, 2))
}

async function cmdConfig(s: Session) {
  console.log(JSON.stringify(redactConfig(s.config), null, 2))
}

async function cmdFootprintsSearch(query: string) {
  const hits = await searchFootprints({ query, limit: 50 })
  if (hits.length === 0) {
    console.log("No local footprints found (or KiCad libs not detected).")
    return
  }
  for (const h of hits) console.log(h)
}

async function cmdLibs(s: Session) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.")
    return
  }
  const syms = await discoverSymbolLibs({ projectRoot: s.project.root })
  const fps = await discoverFootprintLibs({ projectRoot: s.project.root })
  console.log(`SymbolLibs: ${syms.length}`)
  for (const l of syms.slice(0, 25)) console.log(`- ${l.name}\t${l.absPath}`)
  if (syms.length > 25) console.log(`... (${syms.length - 25} more)`) 
  console.log(`\nFootprintLibs: ${fps.length}`)
  for (const l of fps.slice(0, 25)) console.log(`- ${l.name}\t${l.absPath}`)
  if (fps.length > 25) console.log(`... (${fps.length - 25} more)`) 
}

async function cmdSymbolsSearch(s: Session, query: string) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.")
    return
  }
  const hits = await searchSymbols({ projectRoot: s.project.root, query, limit: 50 })
  if (hits.length === 0) {
    console.log("No symbols found.")
    return
  }
  for (const h of hits) console.log(h.libId)
}

async function cmdSymbolsPins(s: Session, libId: string) {
  if (!s.project) {
    console.log("No project open. Use /open <path>.")
    return
  }
  const parts = libId.split(":", 2)
  const lib = parts[0]
  const name = parts[1]
  if (!lib || !name) {
    console.log("Usage: /symbols pins <Lib:Symbol>")
    return
  }
  const libs = await discoverSymbolLibs({ projectRoot: s.project.root })
  const entry = libs.find((l) => l.name === lib)
  if (!entry) {
    console.log(`Symbol library not found: ${lib}`)
    return
  }
  const txt = await readText(entry.absPath)
  const def = extractSymbolDefFromLibText(txt, name, 1)
  if (!def) {
    console.log(`Symbol not found: ${libId}`)
    return
  }
  for (const p of def.pins) {
    const nm = p.name ?? ""
    console.log(`${p.number}\t${nm}\t(at ${p.at.x} ${p.at.y} ${p.at.angle})`)
  }
}

function parseCommand(line: string) {
  const trimmed = line.trim()
  const parts = trimmed.split(/\s+/)
  const cmd = parts[0]!.slice(1)
  const rest = parts.slice(1)
  return { cmd, rest, raw: trimmed }
}

export async function runRepl() {
  const cwd = process.cwd()
  const { config } = await loadConfig({ projectDir: cwd })
  const provider = config.provider ? createProvider(config.provider) : null
  const s = createSession({ cwd, config, provider })
  await tryAutoOpen(s)

  console.log(chalk.bold("KiKrab"), chalk.dim("(KiCad schematic planner)") )
  console.log(chalk.dim("Type /help for commands"))
  if (!s.provider) {
    console.log(chalk.yellow("No provider configured. Create ~/.config/kikrab/config.json"))
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    historySize: 1000,
    terminal: true,
  })

  let buf: string[] = []
  const ask: AskFn = (prompt) =>
    new Promise((resolve) => {
      rl.question(prompt, (answer) => resolve(String(answer ?? "")))
    })
  const setPrompt = () => rl.setPrompt(promptLabel(s))
  setPrompt()
  rl.prompt()

  rl.on("line", async (line) => {
    const l = line
    if (l.endsWith("\\")) {
      buf.push(l.slice(0, -1))
      rl.setPrompt(chalk.cyan("... "))
      rl.prompt()
      return
    }

    const full = [...buf, l].join("\n")
    buf = []
    setPrompt()

    try {
      const t = full.trim()
      if (!t) {
        rl.prompt()
        return
      }
      if (t.startsWith("/")) {
        const { cmd, rest } = parseCommand(t)
        if (cmd === "help") console.log(HELP)
        else if (cmd === "exit") rl.close()
        else if (cmd === "open") await cmdOpen(s, rest[0])
        else if (cmd === "status") cmdStatus(s)
        else if (cmd === "files") cmdFiles(s)
        else if (cmd === "plan" && rest[0] === "save") await cmdPlanSave(s, rest.slice(1).join(" "))
        else if (cmd === "plan" && rest[0] === "load") await cmdPlanLoad(s, rest.slice(1).join(" "))
        else if (cmd === "plan") await cmdPlan(s, rest.join(" "), ask)
        else if (cmd === "apply") await cmdApply(s, rest[0])
        else if (cmd === "diff") cmdDiff(s)
        else if (cmd === "undo") await cmdUndo(s)
        else if (cmd === "ops") cmdOps(s)
        else if (cmd === "config") await cmdConfig(s)
        else if (cmd === "spec") await cmdSpec(s, ask, rest)
        else if (cmd === "libs") await cmdLibs(s)
        else if (cmd === "symbols" && rest[0] === "search") await cmdSymbolsSearch(s, rest.slice(1).join(" "))
        else if (cmd === "symbols" && rest[0] === "pins") await cmdSymbolsPins(s, rest.slice(1).join(" "))
        else if (cmd === "footprints" && rest[0] === "search") await cmdFootprintsSearch(rest.slice(1).join(" "))
        else console.log(`Unknown command: /${cmd}`)
        rl.prompt()
        return
      }

      await cmdPlan(s, t, ask)
      rl.prompt()
    } catch (e) {
      if (e instanceof ZodError) {
        const issues = e.issues
          .slice(0, 10)
          .map((iss) => {
            const p = iss.path.length ? iss.path.map(String).join(".") : "(root)"
            return `${p}: ${iss.message}`
          })
          .join("\n")
        const more = e.issues.length > 10 ? `\n... and ${e.issues.length - 10} more` : ""
        console.error(chalk.red(`Invalid JSON from model (schema mismatch).\n${issues}${more}`))
      } else {
        console.error(chalk.red(e instanceof Error ? e.message : String(e)))
      }
      rl.prompt()
    }
  })

  rl.on("close", () => {
    console.log(chalk.dim("bye"))
  })
}

export async function initCliSession(opts?: { cwd?: string }) {
  const cwd = opts?.cwd ?? process.cwd()
  const { config } = await loadConfig({ projectDir: cwd })
  const provider = config.provider ? createProvider(config.provider) : null
  const s = createSession({ cwd, config, provider })
  await tryAutoOpen(s)
  return s
}

export async function handleCliLine(opts: { session: Session; line: string; ask: AskFn }) {
  const s = opts.session
  const full = opts.line
  const t = full.trim()
  if (!t) return { ok: true as const }
  if (t.startsWith("/")) {
    const { cmd, rest } = parseCommand(t)
    if (cmd === "help") console.log(HELP)
    else if (cmd === "exit") return { ok: true as const, exit: true as const }
    else if (cmd === "open") await cmdOpen(s, rest[0])
    else if (cmd === "status") cmdStatus(s)
    else if (cmd === "files") cmdFiles(s)
    else if (cmd === "plan" && rest[0] === "save") await cmdPlanSave(s, rest.slice(1).join(" "))
    else if (cmd === "plan" && rest[0] === "load") await cmdPlanLoad(s, rest.slice(1).join(" "))
    else if (cmd === "plan") await cmdPlan(s, rest.join(" "), opts.ask)
    else if (cmd === "apply") await cmdApply(s, rest[0])
    else if (cmd === "diff") cmdDiff(s)
    else if (cmd === "undo") await cmdUndo(s)
    else if (cmd === "ops") cmdOps(s)
    else if (cmd === "config") await cmdConfig(s)
    else if (cmd === "spec") await cmdSpec(s, opts.ask, rest)
    else if (cmd === "libs") await cmdLibs(s)
    else if (cmd === "symbols" && rest[0] === "search") await cmdSymbolsSearch(s, rest.slice(1).join(" "))
    else if (cmd === "symbols" && rest[0] === "pins") await cmdSymbolsPins(s, rest.slice(1).join(" "))
    else if (cmd === "footprints" && rest[0] === "search") await cmdFootprintsSearch(rest.slice(1).join(" "))
    else console.log(`Unknown command: /${cmd}`)
    return { ok: true as const }
  }

  await cmdPlan(s, t, opts.ask)
  return { ok: true as const }
}
