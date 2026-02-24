import os from "node:os"
import path from "node:path"
import fs from "node:fs/promises"
import type { Dirent } from "node:fs"
import { statSafe } from "../utils/fs.js"
import { parseSexp } from "../kicad/sexp/parse.js"
import { head, isList, type SexpNode, type SexpList } from "../kicad/sexp/types.js"
import { readText, pathExists } from "../utils/fs.js"
import { discoverFootprintLibs } from "../../../kikrab_ext/kicad/libs.js"

async function listPrettyDirs(base: string) {
  const st = await statSafe(base)
  if (!st || !st.isDirectory()) return []
  let entries: Dirent[]
  try {
    entries = await fs.readdir(base, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.filter((e) => e.isDirectory() && e.name.endsWith(".pretty")).map((e) => path.join(base, e.name))
}

async function candidates() {
  const home = os.homedir()
  if (process.platform === "darwin") {
    return [
      "/Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints",
      path.join(home, "Library", "Application Support", "kicad", "footprints"),
    ]
  }
  if (process.platform === "win32") {
    const pf = process.env.ProgramFiles ?? "C:\\Program Files"

    // Prefer newest installed KiCad footprint directory.
    // Fall back to a few common versioned paths.
    const base = path.join(pf, "KiCad")
    const out = [path.join(home, "Documents", "KiCad", "footprints")]
    out.push(path.join(pf, "KiCad", "share", "kicad", "footprints"))
    // Common fixed versions.
    for (const v of ["9.0", "8.0", "7.0", "6.0"]) out.push(path.join(base, v, "share", "kicad", "footprints"))

    // Also discover installed versions dynamically (covers 9.x, 10.x, etc.).
    try {
      const ents = await fs.readdir(base, { withFileTypes: true })
      const vers = ents
        .filter((e) => e.isDirectory() && /^\d+(\.\d+)*$/.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      for (const v of vers.slice(0, 5)) out.unshift(path.join(base, v, "share", "kicad", "footprints"))
    } catch {
      // ignore
    }

    return out
  }
  return [
    "/usr/share/kicad/footprints",
    "/usr/local/share/kicad/footprints",
    path.join(home, ".local", "share", "kicad", "footprints"),
    path.join(home, ".local", "share", "kicad", "8.0", "footprints"),
    path.join(home, ".local", "share", "kicad", "7.0", "footprints"),
  ]
}

export async function searchFootprints(opts: { query: string; limit?: number }) {
  const q = opts.query.trim().toLowerCase()
  const limit = opts.limit ?? 50
  const out: string[] = []
  const seen = new Set<string>()

  for (const base of await candidates()) {
    const pretties = await listPrettyDirs(base)
    for (const pretty of pretties) {
      const lib = path.basename(pretty, ".pretty")
      let entries: Dirent[]
      try {
        entries = await fs.readdir(pretty, { withFileTypes: true })
      } catch {
        continue
      }
      for (const e of entries) {
        if (!e.isFile()) continue
        if (!e.name.endsWith(".kicad_mod")) continue
        const name = e.name.slice(0, -".kicad_mod".length)
        const id = `${lib}:${name}`
        if (seen.has(id)) continue
        const hay = id.toLowerCase()
        if (!hay.includes(q)) continue
        out.push(id)
        seen.add(id)
        if (out.length >= limit) return out
      }
    }
  }
  return out
}

function parseFootprintId(id: string) {
  const [lib, name] = id.split(":", 2)
  return { lib: (lib ?? "").trim(), name: (name ?? "").trim() }
}

async function resolveFootprintModPathViaLibTable(opts: { projectRoot: string; footprintId: string }) {
  const { lib, name } = parseFootprintId(opts.footprintId)
  if (!lib || !name) return null
  const libs = await discoverFootprintLibs({ projectRoot: opts.projectRoot })
  const entry = libs.find((l) => l.name === lib) ?? null
  if (!entry) return null
  const p = path.join(entry.absPath, `${name}.kicad_mod`)
  return (await pathExists(p)) ? p : null
}

async function resolveFootprintModPathViaCandidates(footprintId: string) {
  const { lib, name } = parseFootprintId(footprintId)
  if (!lib || !name) return null
  for (const base of await candidates()) {
    const pretty = path.join(base, `${lib}.pretty`)
    const st = await statSafe(pretty)
    if (!st?.isDirectory()) continue
    const p = path.join(pretty, `${name}.kicad_mod`)
    if (await pathExists(p)) return p
  }
  return null
}

export async function resolveFootprintModPath(opts: { projectRoot: string; footprintId: string }) {
  const byTable = await resolveFootprintModPathViaLibTable(opts)
  if (byTable) return byTable
  return await resolveFootprintModPathViaCandidates(opts.footprintId)
}

function walk(root: SexpNode, f: (n: SexpNode) => void) {
  f(root)
  if (!isList(root)) return
  for (const c of root.children) walk(c, f)
}

function padNumberFromPadNode(pad: SexpList) {
  // (pad "1" thru_hole ...)
  const n = pad.children[1]
  if (n?.kind === "string") return n.value
  if (n?.kind === "atom") return n.value
  return null
}

export async function readFootprintPadNumbers(opts: { projectRoot: string; footprintId: string }) {
  const p = await resolveFootprintModPath({ projectRoot: opts.projectRoot, footprintId: opts.footprintId })
  if (!p) return null
  const txt = await readText(p)
  if (!txt.trim()) return null

  const parsed = parseSexp(txt)
  const root = parsed.root
  if (!isList(root)) return null

  // KiCad footprint files usually have (footprint "NAME" ...)
  const pads = new Set<string>()
  walk(root, (n) => {
    if (!isList(n) || head(n) !== "pad") return
    const num = padNumberFromPadNode(n)
    if (num) pads.add(num)
  })
  return pads
}
