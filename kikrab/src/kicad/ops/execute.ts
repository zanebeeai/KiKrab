import path from "node:path"
import os from "node:os"
import fs from "node:fs/promises"
import { spawn } from "node:child_process"
import { parseSexp } from "../sexp/parse.js"
import { quoteString } from "../sexp/format.js"
import { applyEdits, type TextEdit } from "../patch.js"
import { existingRefs, findSymbolByRef, findPropertyValueNode, netLabels, symbols } from "../schematic.js"
import { head, isList, type SexpNode, type SexpList } from "../sexp/types.js"
import { stringifySexp } from "../sexp/stringify.js"
import type { Op } from "./schema.js"
import { ensureDir, copyFile, readText, writeText, pathExists, statSafe } from "../../utils/fs.js"
import { unifiedDiff } from "../../utils/diff.js"
import { sanitizeRelForFilename } from "../../utils/path.js"
import { timestamp } from "../../utils/time.js"
import { uuid } from "../../utils/uuid.js"
import { discoverSymbolLibs } from "../../../../kikrab_ext/kicad/libs.js"
import { extractFlattenedSymbolNodeFromLibText, extractSymbolDefFromLibText } from "../../../../kikrab_ext/kicad/symbols.js"
import { searchSymbols } from "../../../../kikrab_ext/search/symbols.js"

export type ApplyOutput = {
  backups: Array<{ file: string; backupPath: string }>
  diffs: Array<{ file: string; diff: string }>
  summaries: string[]
}

type ExecResult = { code: number; stdout: string; stderr: string }

async function findKiCadCliExe() {
  const env = (process.env.KIKRAB_KICAD_CLI ?? process.env.KICAD_CLI ?? "").trim()
  if (env) return (await pathExists(env)) ? env : null
  if (process.platform !== "win32") return "kicad-cli"

  const pf = process.env.ProgramFiles ?? "C:\\Program Files"
  const base = path.join(pf, "KiCad")
  const st = await statSafe(base)
  if (!st?.isDirectory()) return null

  let entries: string[] = []
  try {
    entries = await fs.readdir(base)
  } catch {
    entries = []
  }
  const vers = entries
    .map((n) => n.trim())
    .filter((n) => /^\d+(?:\.\d+)*$/.test(n))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))

  for (const v of vers) {
    const p = path.join(base, v, "bin", "kicad-cli.exe")
    if (await pathExists(p)) return p
  }
  const fallback = path.join(base, "bin", "kicad-cli.exe")
  return (await pathExists(fallback)) ? fallback : null
}

async function runKiCadCli(opts: { exe: string; args: string[]; cwd?: string; timeoutMs?: number }): Promise<ExecResult> {
  const timeoutMs = opts.timeoutMs ?? 120_000
  return await new Promise((resolve, reject) => {
    const child = spawn(opts.exe, opts.args, {
      cwd: opts.cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    child.stdout?.on("data", (d) => (stdout += String(d)))
    child.stderr?.on("data", (d) => (stderr += String(d)))

    const t = setTimeout(() => {
      child.kill()
      reject(new Error(`kicad-cli timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    child.on("error", (e) => {
      clearTimeout(t)
      reject(e)
    })
    child.on("close", (code) => {
      clearTimeout(t)
      resolve({ code: typeof code === "number" ? code : 1, stdout, stderr })
    })
  })
}

async function validateSchematicLoadsWithKiCadCli(opts: { kicadCliExe: string; schematicPath: string }) {
  const outDir = path.join(os.tmpdir(), "kikrab")
  try {
    await fs.mkdir(outDir, { recursive: true })
  } catch {
    // ignore
  }
  const outFile = path.join(outDir, `netlist-${Date.now()}-${Math.random().toString(16).slice(2)}.net`)
  const res = await runKiCadCli({
    exe: opts.kicadCliExe,
    args: ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", outFile, opts.schematicPath],
    cwd: path.dirname(opts.schematicPath),
    timeoutMs: 120_000,
  })
  if (res.code !== 0) {
    const msg = [
      `kicad-cli failed to load/export netlist for ${opts.schematicPath}`,
      res.stderr.trim() ? `stderr:\n${res.stderr.trim()}` : "",
      res.stdout.trim() ? `stdout:\n${res.stdout.trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n")
    throw new Error(msg)
  }
  try {
    await fs.unlink(outFile)
  } catch {
    // ignore
  }
}

function normRef(r: string) {
  return r.trim().toUpperCase()
}

function resolveFile(op: Op, active: string | null) {
  if ("file" in op && op.file) return op.file
  if (!active) throw new Error(`No active schematic; use /open and/or specify file in op (${op.type})`)
  return active
}

function opSetProperty(text: string, root: ReturnType<typeof parseSexp>["root"], opts: { ref: string; prop: "Value" | "Footprint"; value: string }) {
  const sym = findSymbolByRef(root, opts.ref)
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`)

  const target = findPropertyValueNode(sym.node, opts.prop)
  if (target) {
    const edit: TextEdit = { start: target.valueNode.start, end: target.valueNode.end, text: quoteString(opts.value) }
    return applyEdits(text, [edit])
  }

  // Insert property if missing.
  const slice = text.slice(sym.node.start, sym.node.end)
  const m = slice.match(/\n([ \t]*)\(property\b/)
  const indent = m ? `\n${m[1]}` : "\n  "
  const insertAt = sym.node.end - 1
  const propText =
    `${indent}(property ${quoteString(opts.prop)} ${quoteString(opts.value)} ` +
    `(at 0 0 0) (effects (font (size 1.27 1.27))))`
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: propText }])
}

function opSetAnyProperty(
  text: string,
  root: ReturnType<typeof parseSexp>["root"],
  opts: { ref: string; name: string; value: string },
) {
  const sym = findSymbolByRef(root, opts.ref)
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`)

  const target = findPropertyValueNode(sym.node, opts.name)
  if (target) {
    const edit: TextEdit = { start: target.valueNode.start, end: target.valueNode.end, text: quoteString(opts.value) }
    return applyEdits(text, [edit])
  }

  const slice = text.slice(sym.node.start, sym.node.end)
  const m = slice.match(/\n([ \t]*)\(property\b/)
  const indent = m ? `\n${m[1]}` : "\n  "
  const insertAt = sym.node.end - 1
  const propText =
    `${indent}(property ${quoteString(opts.name)} ${quoteString(opts.value)} ` +
    `(at 0 0 0) (effects (font (size 1.27 1.27))))`
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: propText }])
}

function opRenameNet(text: string, root: ReturnType<typeof parseSexp>["root"], opts: { from: string; to: string }) {
  const nodes = netLabels(root).filter((n) => n.nameNode.value === opts.from)
  if (nodes.length === 0) throw new Error(`Net label not found: ${opts.from}`)
  const edits: TextEdit[] = nodes.map((n) => ({ start: n.nameNode.start, end: n.nameNode.end, text: quoteString(opts.to) }))
  return applyEdits(text, edits)
}

function removeChildListsByHead(n: SexpList, h: string) {
  n.children = n.children.filter((c) => !(isList(c) && head(c) === h))
}

function updateUnitAtom(n: SexpList, unit: number) {
  const u = n.children.find((c) => isList(c) && head(c) === "unit") as SexpList | undefined
  if (u) {
    const a = u.children[1]
    if (a?.kind === "atom") {
      a.value = String(unit)
      a.raw = String(unit)
    }
  }
}

function updateInstancesUnit(n: SexpList, unit: number) {
  // (instances (project "" (path "/UUID" (reference "U1") (unit 1))))
  for (const inst of n.children) {
    if (!isList(inst) || head(inst) !== "instances") continue
    for (const proj of inst.children) {
      if (!isList(proj) || head(proj) !== "project") continue
      for (const pathNode of proj.children) {
        if (!isList(pathNode) || head(pathNode) !== "path") continue
        for (const child of pathNode.children) {
          if (!isList(child) || head(child) !== "unit") continue
          const a = child.children[1]
          if (a?.kind === "atom") {
            a.value = String(unit)
            a.raw = String(unit)
          }
        }
      }
    }
  }
}

async function opSwapSymbol(
  text: string,
  root: ReturnType<typeof parseSexp>["root"],
  opts: { projectRoot: string; ref: string; libId: string; unit?: number; value?: string; footprint?: string },
) {
  const sym = findSymbolByRef(root, opts.ref)
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`)
  if (!sym.libId) throw new Error(`Symbol missing lib_id: ${opts.ref}`)

  const unit = opts.unit ?? sym.unit ?? 1

  // Ensure the target symbol exists (pins loadable) before modifying.
  const def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId: opts.libId, unit })

  // Update lib_id.
  const libNode = (sym.node.children.find((c) => isList(c) && head(c) === "lib_id") as SexpList | undefined) ?? null
  const libStr = libNode?.children[1]
  if (!libNode || !libStr || libStr.kind !== "string") throw new Error(`Malformed lib_id for ${opts.ref}`)
  libStr.value = opts.libId
  libStr.raw = opts.libId

  // Update unit fields.
  updateUnitAtom(sym.node, unit)
  updateInstancesUnit(sym.node, unit)

  // Optional property overrides.
  if (opts.value) {
    const v = findPropertyValueNode(sym.node, "Value")
    if (v) {
      const edit: TextEdit = { start: v.valueNode.start, end: v.valueNode.end, text: quoteString(opts.value) }
      text = applyEdits(text, [edit])
      // Re-parse so subsequent operations have correct offsets.
      root = parseSexp(text).root
    } else {
      // fallback: set_value op is fine but avoid nested operations here.
    }
  }
  if (opts.footprint) {
    const f = findPropertyValueNode(sym.node, "Footprint")
    if (f) {
      const edit: TextEdit = { start: f.valueNode.start, end: f.valueNode.end, text: quoteString(opts.footprint) }
      text = applyEdits(text, [edit])
      root = parseSexp(text).root
    }
  }

  // Re-find symbol node after edits.
  const parsedNow = parseSexp(text)
  const symNow = findSymbolByRef(parsedNow.root, opts.ref)
  if (!symNow) throw new Error(`Symbol disappeared during swap: ${opts.ref}`)

  // Replace pin blocks with pins for the new libId/unit.
  removeChildListsByHead(symNow.node, "pin")
  const indent = inferIndent(text)
  const pinBlocks = def.pins
    .map((pin) => {
      const pu = uuid()
      return [
        `${indent}${indent}(pin ${quoteString(pin.number)}`,
        `${indent}${indent}${indent}(uuid ${quoteString(pu)})`,
        `${indent}${indent})`,
      ].join("\n")
    })
    .join("\n")

  // Insert pins before instances block if present, else before closing paren.
  const instIdx = symNow.node.children.findIndex((c) => isList(c) && head(c) === "instances")
  const insertBefore = instIdx >= 0 ? symNow.node.children[instIdx]!.start : symNow.node.end - 1
  text = applyEdits(text, [{ start: insertBefore, end: insertBefore, text: `\n${pinBlocks}` }])
  return text
}

function libIdForKind(k: "R" | "C" | "L") {
  if (k === "R") return "Device:R"
  if (k === "C") return "Device:C"
  return "Device:L"
}

function inferIndent(text: string) {
  if (text.includes("\n\t(")) return "\t"
  return "  "
}

function insertBeforeTopLevelSections(text: string, root: ReturnType<typeof parseSexp>["root"], heads: string[]) {
  if (root.kind !== "list") return root.end - 1
  const set = new Set(heads)
  for (const c of root.children.slice(1)) {
    if (c.kind !== "list") continue
    const h = c.children[0]
    if (h?.kind === "atom" && set.has(h.value)) {
      return c.start
    }
  }
  return root.end - 1
}

function parseLibId(libId: string) {
  const [lib, name] = libId.split(":", 2)
  if (!lib || !name) throw new Error(`Invalid libId: ${libId}`)
  return { lib, name }
}

function findTopLevelSection(root: SexpNode, section: string): SexpList | null {
  if (!isList(root)) return null
  for (const c of root.children.slice(1)) {
    if (!isList(c)) continue
    if (head(c) === section) return c
  }
  return null
}

function cachedLibIds(root: SexpNode) {
  const out = new Set<string>()
  const libSyms = findTopLevelSection(root, "lib_symbols")
  if (!libSyms) return out
  for (const c of libSyms.children.slice(1)) {
    if (!isList(c) || head(c) !== "symbol") continue
    const name = c.children[1]
    if (name?.kind === "string") out.add(name.value)
  }
  return out
}

function cloneSexp(n: SexpNode): SexpNode {
  if (n.kind === "atom") return { kind: "atom", value: n.value, raw: n.raw, start: 0, end: 0 }
  if (n.kind === "string") return { kind: "string", value: n.value, raw: n.raw, start: 0, end: 0 }
  if (n.kind === "list") return { kind: "list", children: n.children.map(cloneSexp), start: 0, end: 0 }
  return { kind: "atom", value: "", raw: "", start: 0, end: 0 }
}

function rewriteSymbolName(sym: SexpList, newName: string) {
  const n = sym.children[1]
  if (n?.kind === "string") {
    n.value = newName
    n.raw = newName
  }
}


async function ensureLibSymbolsCached(text: string, root: SexpNode, opts: { projectRoot: string; libId: string }) {
  const { lib } = parseLibId(opts.libId)
  const have = cachedLibIds(root)
  if (have.has(opts.libId)) return text

  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot })
  const libEntry = libs.find((l) => l.name === lib)
  if (!libEntry) throw new Error(`Symbol library not found: ${lib}`)
  const libText = await readText(libEntry.absPath)

  const addOne = async (wantLibId: string) => {
    if (have.has(wantLibId)) return
    const { lib: wantLib, name: wantName } = parseLibId(wantLibId)
    if (wantLib !== lib) {
      // Cross-lib extends are rare; fall back to external resolution.
      return
    }

    const node = extractFlattenedSymbolNodeFromLibText(libText, wantName)
    if (!node) throw new Error(`Symbol not found in lib for cache: ${wantLibId}`)

    const sym = cloneSexp(node) as SexpList
    rewriteSymbolName(sym, wantLibId)

    const indent = inferIndent(text)
    const symText = stringifySexp(sym)
    const parsedNow = parseSexp(text)
    const rootNow = parsedNow.root
    const libSymsNow = findTopLevelSection(rootNow, "lib_symbols")
    if (libSymsNow) {
      const insertAt = libSymsNow.end - 1
      // Keep closing paren on its own indented line.
      text = applyEdits(text, [{ start: insertAt, end: insertAt, text: `\n${indent}${indent}${symText}\n${indent}` }])
    } else {
      // Create lib_symbols section near the top.
      const insertAt = insertBeforeTopLevelSections(text, rootNow, ["symbol", "wire", "label", "sheet_instances"])
      const block = [`\n${indent}(lib_symbols`, `${indent}${indent}${symText}`, `${indent})\n`].join("\n")
      text = applyEdits(text, [{ start: insertAt, end: insertAt, text: block }])
    }
    // Update have set after insertion.
    have.add(wantLibId)
  }

  await addOne(opts.libId)
  return text
}

function schematicRootUuid(root: SexpNode): string | null {
  if (!isList(root)) return null
  if (head(root) !== "kicad_sch") return null
  for (const c of root.children) {
    if (!isList(c) || head(c) !== "uuid") continue
    const s = c.children[1]
    if (s?.kind === "string") return s.value
  }
  return null
}

async function opAddSymbol(
  text: string,
  root: ReturnType<typeof parseSexp>["root"],
  opts: {
    projectRoot: string
    libId: string
    ref: string
    value: string
    footprint?: string
    at?: { x: number; y: number; rot?: number }
    unit?: number
  },
) {
  const refs = existingRefs(root)
  if (refs.has(normRef(opts.ref))) throw new Error(`Reference already exists: ${opts.ref}`)

  const indent = inferIndent(text)
  const u = uuid()
  const x = opts.at?.x ?? 0
  const y = opts.at?.y ?? 0
  const r = opts.at?.rot ?? 0
  const unit = opts.unit ?? 1
  const fp = opts.footprint ?? ""
  const p = (name: string, val: string, at: { x: number; y: number }) =>
    `${indent}${indent}(property ${quoteString(name)} ${quoteString(val)} (at ${at.x} ${at.y} ${r}) (effects (font (size 1.27 1.27))))`

  const schUuid = schematicRootUuid(root)
  const def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId: opts.libId, unit })
  const pinBlocks = def.pins
    .map((pin) => {
      const pu = uuid()
      return [
        `${indent}${indent}(pin ${quoteString(pin.number)}`,
        `${indent}${indent}${indent}(uuid ${quoteString(pu)})`,
        `${indent}${indent})`,
      ].join("\n")
    })
    .join("\n")

  const instancesBlock = schUuid
    ? [
        `${indent}${indent}(instances`,
        `${indent}${indent}${indent}(project ""`,
        `${indent}${indent}${indent}${indent}(path ${quoteString("/" + schUuid)}`,
        `${indent}${indent}${indent}${indent}${indent}(reference ${quoteString(opts.ref)})`,
        `${indent}${indent}${indent}${indent}${indent}(unit ${unit})`,
        `${indent}${indent}${indent}${indent})`,
        `${indent}${indent}${indent})`,
        `${indent}${indent})`,
      ].join("\n")
    : ""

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
    `${indent})`,
  ].join("\n")

  const insertAt = insertBeforeTopLevelSections(text, root, ["sheet_instances"])
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: block }])
}

function rotatePoint(p: { x: number; y: number }, deg: number) {
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const x = p.x * c - p.y * s
  const y = p.x * s + p.y * c
  const snap = (n: number) => {
    // KiCad coordinates often use 0.01 precision; keep stable.
    const r = Math.round(n * 1000) / 1000
    return Object.is(r, -0) ? 0 : r
  }
  return { x: snap(x), y: snap(y) }
}

function vecFromAngle(deg: number) {
  const a = (deg * Math.PI) / 180
  return { x: Math.cos(a), y: Math.sin(a) }
}

async function loadSymbolPins(opts: { projectRoot: string; libId: string; unit?: number }) {
  const [libName, symName] = opts.libId.split(":", 2)
  if (!libName || !symName) throw new Error(`Invalid libId: ${opts.libId}`)

  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot })
  const lib = libs.find((l) => l.name === libName)
  if (!lib) throw new Error(`Symbol library not found: ${libName}`)
  const txt = await readText(lib.absPath)
  const def = extractSymbolDefFromLibText(txt, symName, opts.unit)
  if (!def) throw new Error(`Symbol not found in lib: ${opts.libId}`)
  return def
}

async function suggestLibIdsForMissingSymbol(opts: { projectRoot: string; libId: string; limit?: number }) {
  const parts = opts.libId.split(":", 2)
  const symName = (parts[1] ?? parts[0] ?? "").trim()
  if (!symName) return []
  try {
    const hits = await searchSymbols({ projectRoot: opts.projectRoot, query: symName, limit: opts.limit ?? 8 })
    return hits.map((h) => h.libId)
  } catch {
    return []
  }
}

async function preflightValidateOps(opts: { projectRoot: string; activeSchematic: string | null; ops: Op[] }) {
  // Validate that referenced symbols/pins exist BEFORE modifying any files.
  // This prevents partial applies when the plan contains a bad libId like Device:SW_Push.
  const byFile = new Map<string, Op[]>()
  for (const op of opts.ops) {
    if (op.type === "export_summary") continue
    const f = resolveFile(op, opts.activeSchematic)
    byFile.set(f, [...(byFile.get(f) ?? []), op])
  }

  for (const [rel, ops] of byFile.entries()) {
    const abs = path.join(opts.projectRoot, rel)
    const before = await readText(abs)
    const parsed = parseSexp(before)

    // Track libIds for symbols introduced by this plan.
    const plannedLibIdByRef = new Map<string, string>()
    const plannedUnitByRef = new Map<string, number>()
    for (const op of ops) {
      if (op.type === "add_symbol") {
        plannedLibIdByRef.set(normRef(op.ref), op.libId)
        plannedUnitByRef.set(normRef(op.ref), op.unit ?? 1)
        try {
          await loadSymbolPins({ projectRoot: opts.projectRoot, libId: op.libId, unit: op.unit ?? 1 })
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          const sugg = await suggestLibIdsForMissingSymbol({ projectRoot: opts.projectRoot, libId: op.libId })
          const tail = sugg.length
            ? `\nDid you mean: ${sugg.slice(0, 6).join(", ")}`
            : `\nTip: use /symbols search ${JSON.stringify(op.libId.split(":", 2)[1] ?? op.libId)} to pick an exact Lib:Symbol.`
          throw new Error(`Invalid symbol libId for ${op.ref}: ${op.libId}\n${msg}${tail}`)
        }
      }
      if (op.type === "add_passive") {
        const libId = libIdForKind(op.kind)
        plannedLibIdByRef.set(normRef(op.ref), libId)
        plannedUnitByRef.set(normRef(op.ref), 1)
        try {
          await loadSymbolPins({ projectRoot: opts.projectRoot, libId, unit: 1 })
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          throw new Error(`Cannot resolve passive symbol for ${op.ref} (${libId})\n${msg}`)
        }
      }

      if (op.type === "swap_symbol") {
        plannedLibIdByRef.set(normRef(op.ref), op.libId)
        plannedUnitByRef.set(normRef(op.ref), op.unit ?? 1)
        try {
          await loadSymbolPins({ projectRoot: opts.projectRoot, libId: op.libId, unit: op.unit ?? 1 })
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          const sugg = await suggestLibIdsForMissingSymbol({ projectRoot: opts.projectRoot, libId: op.libId })
          const tail = sugg.length ? `\nDid you mean: ${sugg.slice(0, 6).join(", ")}` : ""
          throw new Error(`Invalid swap_symbol libId for ${op.ref}: ${op.libId}\n${msg}${tail}`)
        }
      }
    }

    for (const op of ops) {
      if (op.type !== "connect_pin_net") continue
      const refKey = normRef(op.ref)

      const sym = findSymbolByRef(parsed.root, op.ref)
      const libId = plannedLibIdByRef.get(refKey) ?? sym?.libId ?? null
      if (!libId) throw new Error(`connect_pin_net refers to unknown symbol: ${op.ref}`)

      const unit = plannedUnitByRef.get(refKey) ?? sym?.unit ?? 1

      let def: Awaited<ReturnType<typeof loadSymbolPins>>
      try {
        def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId, unit })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        const sugg = await suggestLibIdsForMissingSymbol({ projectRoot: opts.projectRoot, libId })
        const tail = sugg.length ? `\nDid you mean: ${sugg.slice(0, 6).join(", ")}` : ""
        throw new Error(`Cannot resolve symbol definition for ${op.ref} (lib_id ${libId})\n${msg}${tail}`)
      }

      const want = op.pin.trim()
      const byNumber = def.pins.find((p) => p.number === want) ?? null
      const byName = (() => {
        const w = want.toLowerCase()
        return def.pins.filter((p) => (p.name ?? "").trim().toLowerCase() === w)
      })()
      const pins = byNumber ? [byNumber] : byName
      if (pins.length === 0) {
        const example = def.pins
          .slice(0, 12)
          .map((p) => `${p.number}${p.name ? `=${p.name}` : ""}`)
          .join(", ")
        throw new Error(`Pin not found (preflight): ${op.ref} pin ${op.pin} on ${libId}\nPins(sample): ${example}`)
      }
    }
  }
}

function wireBlock(indent: string, a: { x: number; y: number }, b: { x: number; y: number }) {
  const u = uuid()
  return [
    "",
    `${indent}(wire`,
    `${indent}${indent}(pts`,
    `${indent}${indent}${indent}(xy ${a.x} ${a.y}) (xy ${b.x} ${b.y})`,
    `${indent}${indent})`,
    `${indent}${indent}(stroke (width 0) (type default))`,
    `${indent}${indent}(uuid ${quoteString(u)})`,
    `${indent})`,
  ].join("\n")
}

function labelBlock(indent: string, name: string, at: { x: number; y: number }) {
  const u = uuid()
  return [
    "",
    `${indent}(label ${quoteString(name)}`,
    `${indent}${indent}(at ${at.x} ${at.y} 0)`,
    `${indent}${indent}(effects (font (size 1.27 1.27)))`,
    `${indent}${indent}(uuid ${quoteString(u)})`,
    `${indent})`,
  ].join("\n")
}

async function opConnectPinNet(
  text: string,
  root: ReturnType<typeof parseSexp>["root"],
  opts: { projectRoot: string; ref: string; pin: string; net: string; stubLen?: number },
) {
  const sym = symbols(root).find((s) => s.ref.toUpperCase() === opts.ref.toUpperCase())
  if (!sym) throw new Error(`Symbol not found: ${opts.ref}`)
  if (!sym.at) throw new Error(`Symbol missing coordinates: ${opts.ref}`)
  if (!sym.libId) throw new Error(`Symbol missing lib_id: ${opts.ref}`)

  const def = await loadSymbolPins({ projectRoot: opts.projectRoot, libId: sym.libId, unit: sym.unit ?? 1 })

  // Accept either a pin number ("1") or a pin name ("VCC", "GND", "QA", etc.).
  // If a name matches multiple pins (common on connectors/power pins), connect ALL of them.
  const want = opts.pin.trim()
  const byNumber = def.pins.find((p) => p.number === want) ?? null
  const byName = (() => {
    const w = want.toLowerCase()
    return def.pins.filter((p) => (p.name ?? "").trim().toLowerCase() === w)
  })()

  const pins = byNumber ? [byNumber] : byName
  if (pins.length === 0) throw new Error(`Pin not found: ${opts.ref} pin ${opts.pin}`)

  const indent = inferIndent(text)
  const instRot = sym.at.rot
  const len = opts.stubLen ?? 2.54

  const blocks: string[] = []
  for (const pin of pins) {
    const local = rotatePoint({ x: pin.at.x, y: pin.at.y }, instRot)
    const pinAbs = { x: sym.at.x + local.x, y: sym.at.y + local.y }

    // For a label stub, extend away from the symbol body: opposite the pin orientation.
    const outAngle = (instRot + pin.at.angle + 180) % 360
    const v = vecFromAngle(outAngle)
    const stubEnd = {
      x: Math.round((pinAbs.x + v.x * len) * 1000) / 1000,
      y: Math.round((pinAbs.y + v.y * len) * 1000) / 1000,
    }

    blocks.push(wireBlock(indent, pinAbs, stubEnd) + labelBlock(indent, opts.net, stubEnd))
  }

  const insertAt = insertBeforeTopLevelSections(text, root, ["sheet_instances"])
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: blocks.join("") }])
}

function addSymbolBlock(opts: {
  kind: "R" | "C" | "L"
  ref: string
  value: string
  footprint?: string
  x: number
  y: number
  rot: number
}) {
  const x = Number.isFinite(opts.x) ? opts.x : 0
  const y = Number.isFinite(opts.y) ? opts.y : 0
  const r = Number.isFinite(opts.rot) ? opts.rot : 0
  const fp = opts.footprint ?? ""
  const u = uuid()
  const p = (name: string, val: string, at: { x: number; y: number }) =>
    `    (property ${quoteString(name)} ${quoteString(val)} (at ${at.x} ${at.y} ${r}) (effects (font (size 1.27 1.27))))`

  return [
    "",
    `  (symbol (lib_id ${quoteString(libIdForKind(opts.kind))}) (at ${x} ${y} ${r}) (unit 1) (in_bom yes) (on_board yes)`,
    `    (uuid ${quoteString(u)})`,
    p("Reference", opts.ref, { x, y: y - 2.54 }),
    p("Value", opts.value, { x, y: y + 2.54 }),
    p("Footprint", fp, { x, y: y + 5.08 }),
    "  )",
  ].join("\n")
}

function addLabelBlock(name: string, at: { x: number; y: number }) {
  return [
    "",
    `  (label ${quoteString(name)} (at ${at.x} ${at.y} 0) (effects (font (size 1.27 1.27))))`,
  ].join("\n")
}

function opAddPassive(
  text: string,
  root: ReturnType<typeof parseSexp>["root"],
  opts: {
    kind: "R" | "C" | "L"
    ref: string
    value: string
    nearRef?: string
    at?: { x: number; y: number; rot?: number }
    footprint?: string
    netA?: string
    netB?: string
  },
) {
  const refs = existingRefs(root)
  if (refs.has(normRef(opts.ref))) throw new Error(`Reference already exists: ${opts.ref}`)

  const place = (() => {
    if (opts.at) {
      return { x: opts.at.x, y: opts.at.y, rot: opts.at.rot ?? 0 }
    }
    if (!opts.nearRef) throw new Error(`add_passive requires nearRef or at (${opts.ref})`)
    const near = findSymbolByRef(root, opts.nearRef)
    if (!near || !near.at) throw new Error(`nearRef not found or missing coordinates: ${opts.nearRef}`)
    return { x: near.at.x + 10, y: near.at.y, rot: near.at.rot }
  })()

  const symBlock = addSymbolBlock({
    kind: opts.kind,
    ref: opts.ref,
    value: opts.value,
    footprint: opts.footprint,
    x: place.x,
    y: place.y,
    rot: place.rot,
  })

  const insertAt = root.end - 1
  const extras: string[] = []
  if (opts.netA) extras.push(addLabelBlock(opts.netA, { x: place.x - 2.54, y: place.y }))
  if (opts.netB) extras.push(addLabelBlock(opts.netB, { x: place.x + 2.54, y: place.y }))
  const block = symBlock + extras.join("")
  return applyEdits(text, [{ start: insertAt, end: insertAt, text: block }])
}

function opExportSummary(root: ReturnType<typeof parseSexp>["root"]) {
  const rows = symbols(root)
    .slice()
    .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }))
    .map((s) => ({ ref: s.ref, value: s.value ?? "", footprint: s.footprint ?? "" }))

  const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length))
  const w1 = Math.max(3, ...rows.map((r) => r.ref.length))
  const w2 = Math.max(5, ...rows.map((r) => r.value.length))
  const header = `${pad("Ref", w1)}  ${pad("Value", w2)}  Footprint`
  const body = rows.map((r) => `${pad(r.ref, w1)}  ${pad(r.value, w2)}  ${r.footprint}`).join("\n")
  return [header, body].filter(Boolean).join("\n")
}

function validateNoDuplicateRefs(root: ReturnType<typeof parseSexp>["root"]) {
  const seen = new Set<string>()
  for (const s of symbols(root)) {
    const r = normRef(s.ref)
    if (seen.has(r)) throw new Error(`Duplicate reference introduced: ${r}`)
    seen.add(r)
  }
}

export async function applyOps(opts: {
  projectRoot: string
  activeSchematic: string | null
  ops: Op[]
  validateWithKiCadCli?: boolean
}): Promise<ApplyOutput> {
  await preflightValidateOps({ projectRoot: opts.projectRoot, activeSchematic: opts.activeSchematic, ops: opts.ops })

  const byFile = new Map<string, Op[]>()
  for (const op of opts.ops) {
    if (op.type === "export_summary") continue
    const f = resolveFile(op, opts.activeSchematic)
    byFile.set(f, [...(byFile.get(f) ?? []), op])
  }

  const outputs: ApplyOutput = { backups: [], diffs: [], summaries: [] }

  // export_summary: always computed against active schematic (or first schematic if available)
  if (opts.ops.some((o) => o.type === "export_summary")) {
    if (!opts.activeSchematic) throw new Error("No active schematic for export_summary")
    const abs = path.join(opts.projectRoot, opts.activeSchematic)
    const text = await readText(abs)
    const parsed = parseSexp(text)
    outputs.summaries.push(opExportSummary(parsed.root))
  }

  const backupRoot = path.join(opts.projectRoot, ".kikrab", "backups")
  await ensureDir(backupRoot)
  const stamp = timestamp()

  for (const [rel, ops] of byFile.entries()) {
    const abs = path.join(opts.projectRoot, rel)
    const before = await readText(abs)
    let cur = before
    let parsed = parseSexp(cur)
    for (const op of ops) {
      if (op.type === "set_value") {
        cur = opSetProperty(cur, parsed.root, { ref: op.ref, prop: "Value", value: op.value })
        parsed = parseSexp(cur)
        continue
      }
      if (op.type === "set_footprint") {
        cur = opSetProperty(cur, parsed.root, { ref: op.ref, prop: "Footprint", value: op.footprint })
        parsed = parseSexp(cur)
        continue
      }
      if (op.type === "rename_net") {
        cur = opRenameNet(cur, parsed.root, { from: op.from, to: op.to })
        parsed = parseSexp(cur)
        continue
      }
      if (op.type === "add_passive") {
        // Keep lib_symbols cache consistent for passives as well.
        cur = await ensureLibSymbolsCached(cur, parsed.root, { projectRoot: opts.projectRoot, libId: libIdForKind(op.kind) })
        parsed = parseSexp(cur)

        cur = opAddPassive(cur, parsed.root, {
          kind: op.kind,
          ref: op.ref,
          value: op.value,
          nearRef: op.nearRef,
          at: op.at,
          footprint: op.footprint,
          netA: op.netA,
          netB: op.netB,
        })
        parsed = parseSexp(cur)
        continue
      }

      if (op.type === "add_symbol") {
        // KiCad 9 relies on lib_symbols cache for used symbols.
        // Cache the library symbol definition (and any base symbols via extends) before adding instances.
        cur = await ensureLibSymbolsCached(cur, parsed.root, { projectRoot: opts.projectRoot, libId: op.libId })
        parsed = parseSexp(cur)

        cur = await opAddSymbol(cur, parsed.root, {
          projectRoot: opts.projectRoot,
          libId: op.libId,
          ref: op.ref,
          value: op.value,
          footprint: op.footprint,
          at: op.at,
          unit: op.unit,
        })
        parsed = parseSexp(cur)
        continue
      }

      if (op.type === "set_property") {
        cur = opSetAnyProperty(cur, parsed.root, { ref: op.ref, name: op.name, value: op.value })
        parsed = parseSexp(cur)
        continue
      }

      if (op.type === "connect_pin_net") {
        if (op.style !== "label_stub") throw new Error(`Unsupported connect style: ${op.style}`)
        cur = await opConnectPinNet(cur, parsed.root, {
          projectRoot: opts.projectRoot,
          ref: op.ref,
          pin: op.pin,
          net: op.net,
          stubLen: op.stubLen,
        })
        parsed = parseSexp(cur)
        continue
      }

      if (op.type === "swap_symbol") {
        cur = await ensureLibSymbolsCached(cur, parsed.root, { projectRoot: opts.projectRoot, libId: op.libId })
        parsed = parseSexp(cur)
        cur = await opSwapSymbol(cur, parsed.root, {
          projectRoot: opts.projectRoot,
          ref: op.ref,
          libId: op.libId,
          unit: op.unit,
          value: op.value,
          footprint: op.footprint,
        })
        parsed = parseSexp(cur)
        continue
      }
    }

    validateNoDuplicateRefs(parsed.root)

    const backupName = `${stamp}_${sanitizeRelForFilename(rel)}`
    const backupPath = path.join(backupRoot, backupName)
    await copyFile(abs, backupPath)

    await writeText(abs, cur)

    const diff = unifiedDiff({ file: rel, before, after: cur })
    outputs.backups.push({ file: rel, backupPath })
    outputs.diffs.push({ file: rel, diff })
  }

  // Optional: validate that KiCad can load the modified schematics.
  // This catches malformed S-expressions / lib_symbols issues early.
  const shouldValidate = Boolean(opts.validateWithKiCadCli) && process.env.NODE_ENV !== "test" && !process.env.VITEST
  if (shouldValidate) {
    const exe0 = await findKiCadCliExe()
    let exe: string | null = exe0
    if (exe) {
      // If we rely on PATH resolution, confirm it actually runs.
      if (exe === "kicad-cli") {
        try {
          await runKiCadCli({ exe, args: ["--version"], timeoutMs: 10_000 })
        } catch {
          exe = null
        }
      }
    }
    if (exe) {
      const schematics = Array.from(byFile.keys())
        .filter((f) => f.toLowerCase().endsWith(".kicad_sch"))
        .map((f) => path.join(opts.projectRoot, f))
      try {
        for (const sch of schematics) {
          await validateSchematicLoadsWithKiCadCli({ kicadCliExe: exe, schematicPath: sch })
        }
      } catch (e) {
        // Roll back applied files using the backups we just wrote.
        for (const b of outputs.backups) {
          const dst = path.join(opts.projectRoot, b.file)
          try {
            const txt = await readText(b.backupPath)
            await writeText(dst, txt)
          } catch {
            // ignore
          }
        }
        throw e
      }
    }
  }

  return outputs
}
