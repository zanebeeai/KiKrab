import fs from "node:fs/promises"
import path from "node:path"
import os from "node:os"

import { parseSexp } from "../../kikrab/src/kicad/sexp/parse.js"
import { head, isList, type SexpList, type SexpNode } from "../../kikrab/src/kicad/sexp/types.js"
import { pathExists, readText, statSafe } from "../../kikrab/src/utils/fs.js"

export type LibTableKind = "sym" | "fp"

export type LibTableEntry = {
  name: string
  type: string | null
  uri: string
  options: string | null
  descr: string | null
}

export type DiscoveredLib = {
  name: string
  absPath: string
  source: string
}

function walk(root: SexpNode, f: (n: SexpNode) => void) {
  f(root)
  if (!isList(root)) return
  for (const c of root.children) walk(c, f)
}

function listChildrenLists(n: SexpList, h: string) {
  return n.children.filter((c): c is SexpList => c.kind === "list" && head(c) === h)
}

function getStringChild(n: SexpList, idx: number) {
  const c = n.children[idx]
  return c?.kind === "string" ? c.value : null
}

function getStringFromField(libNode: SexpList, field: string) {
  const f = listChildrenLists(libNode, field)[0]
  if (!f) return null
  return getStringChild(f, 1)
}

export function parseLibTable(text: string, kind: LibTableKind): LibTableEntry[] {
  const parsed = parseSexp(text)
  const root = parsed.root
  if (!isList(root)) throw new Error("invalid lib table (not a list)")
  const expected = kind === "sym" ? "sym_lib_table" : "fp_lib_table"

  let table: SexpList | null = null
  if (head(root) === expected) table = root
  if (!table) {
    walk(root, (n) => {
      if (table) return
      if (isList(n) && head(n) === expected) table = n
    })
  }
  if (!table) throw new Error("invalid lib table (missing " + expected + ")")

  const libs = listChildrenLists(table, "lib")
  const out: LibTableEntry[] = []
  for (const lib of libs) {
    const name = getStringFromField(lib, "name")
    const uri = getStringFromField(lib, "uri")
    if (!name || !uri) continue
    out.push({
      name,
      uri,
      type: getStringFromField(lib, "type"),
      options: getStringFromField(lib, "options"),
      descr: getStringFromField(lib, "descr"),
    })
  }
  return out
}

async function newestKiCadInstallShareDir(): Promise<string | null> {
  if (process.platform === "darwin") {
    const p = "/Applications/KiCad/KiCad.app/Contents/SharedSupport"
    const st = await statSafe(p)
    return st?.isDirectory() ? p : null
  }
  if (process.platform !== "win32") {
    const p = "/usr/share/kicad"
    const st = await statSafe(p)
    return st?.isDirectory() ? p : null
  }

  const pf = process.env.ProgramFiles ?? "C:\\Program Files"
  const base = path.join(pf, "KiCad")
  const st = await statSafe(base)
  if (!st?.isDirectory()) return null

  let entries: string[]
  try {
    entries = await fs.readdir(base)
  } catch {
    return null
  }
  const vers = entries
    .map((n) => n.trim())
    .filter((n) => /^\d+(\.\d+)*$/.test(n))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))

  for (const v of vers) {
    const p = path.join(base, v, "share", "kicad")
    const st2 = await statSafe(p)
    if (st2?.isDirectory()) return p
  }
  const fallback = path.join(base, "share", "kicad")
  const st3 = await statSafe(fallback)
  return st3?.isDirectory() ? fallback : null
}

function resolveEnvVar(name: string, opts: { projectRoot: string; kicadShareDir: string | null }) {
  const v = process.env[name]
  if (v && v.trim()) return v
  if (name === "KIPRJMOD") return opts.projectRoot

  if (name.match(/^KICAD\d+_SYMBOL_DIR$/) && opts.kicadShareDir) return path.join(opts.kicadShareDir, "symbols")
  if (name.match(/^KICAD\d+_FOOTPRINT_DIR$/) && opts.kicadShareDir) return path.join(opts.kicadShareDir, "footprints")
  if (name.match(/^KICAD\d+_3DMODEL_DIR$/) && opts.kicadShareDir) return path.join(opts.kicadShareDir, "3dmodels")
  return null
}

export async function resolveKiCadUri(uri: string, opts: { projectRoot: string }): Promise<string> {
  let u = uri.trim()
  if (u.startsWith("file://")) u = u.slice("file://".length)

  const share = await newestKiCadInstallShareDir()
  u = u.replaceAll(/\$\{([A-Za-z0-9_]+)\}/g, (_m, name) => {
    const r = resolveEnvVar(String(name), { projectRoot: opts.projectRoot, kicadShareDir: share })
    return r ?? ("$" + "{" + String(name) + "}")
  })
  u = u.replaceAll("/", path.sep)
  if (path.isAbsolute(u)) return path.normalize(u)
  return path.normalize(path.resolve(opts.projectRoot, u))
}

function projectTablePath(projectRoot: string, kind: LibTableKind) {
  return path.join(projectRoot, kind === "sym" ? "sym-lib-table" : "fp-lib-table")
}

async function globalTableCandidates(kind: LibTableKind): Promise<string[]> {
  const out: string[] = []
  if (process.platform === "win32") {
    const appdata = process.env.APPDATA
    if (appdata) {
      const base = path.join(appdata, "kicad")
      const st = await statSafe(base)
      if (st?.isDirectory()) {
        let entries: string[] = []
        try {
          entries = await fs.readdir(base)
        } catch {
          entries = []
        }
        const vers = entries
          .filter((n) => /^\d+(\.\d+)*$/.test(n))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        for (const v of vers) out.push(path.join(base, v, kind === "sym" ? "sym-lib-table" : "fp-lib-table"))
      }
      out.push(path.join(base, kind === "sym" ? "sym-lib-table" : "fp-lib-table"))
    }
  } else if (process.platform === "darwin") {
    const home = os.homedir()
    out.push(path.join(home, "Library", "Preferences", "kicad", kind === "sym" ? "sym-lib-table" : "fp-lib-table"))
    out.push(path.join(home, "Library", "Application Support", "kicad", kind === "sym" ? "sym-lib-table" : "fp-lib-table"))
  } else {
    const home = os.homedir()
    out.push(path.join(home, ".config", "kicad", kind === "sym" ? "sym-lib-table" : "fp-lib-table"))
    out.push(path.join(home, ".config", "kicad", "8.0", kind === "sym" ? "sym-lib-table" : "fp-lib-table"))
    out.push(path.join(home, ".config", "kicad", "7.0", kind === "sym" ? "sym-lib-table" : "fp-lib-table"))
  }
  return out
}

export async function discoverLibTableEntries(opts: { projectRoot: string; kind: LibTableKind }): Promise<{ source: string; entries: LibTableEntry[] }[]> {
  const out: { source: string; entries: LibTableEntry[] }[] = []
  const candidates = [projectTablePath(opts.projectRoot, opts.kind), ...(await globalTableCandidates(opts.kind))]
  const seen = new Set<string>()
  for (const p of candidates) {
    const abs = path.normalize(p)
    if (seen.has(abs)) continue
    seen.add(abs)
    if (!(await pathExists(abs))) continue
    const txt = await readText(abs)
    if (!txt.trim()) continue
    try {
      const entries = parseLibTable(txt, opts.kind)
      out.push({ source: abs, entries })
    } catch {
      continue
    }
  }
  return out
}

async function scanInstallSymbolLibs(shareDir: string | null): Promise<DiscoveredLib[]> {
  if (!shareDir) return []
  const symDir = path.join(shareDir, "symbols")
  const st = await statSafe(symDir)
  if (!st?.isDirectory()) return []
  let entries: string[]
  try {
    entries = await fs.readdir(symDir)
  } catch {
    return []
  }
  return entries
    .filter((n) => n.endsWith(".kicad_sym"))
    .map((n) => ({ name: path.basename(n, ".kicad_sym"), absPath: path.join(symDir, n), source: symDir }))
}

async function scanInstallFootprintLibs(shareDir: string | null): Promise<DiscoveredLib[]> {
  if (!shareDir) return []
  const fpDir = path.join(shareDir, "footprints")
  const st = await statSafe(fpDir)
  if (!st?.isDirectory()) return []
  let entries: string[]
  try {
    entries = await fs.readdir(fpDir)
  } catch {
    return []
  }
  return entries
    .filter((n) => n.endsWith(".pretty"))
    .map((n) => ({ name: path.basename(n, ".pretty"), absPath: path.join(fpDir, n), source: fpDir }))
}

export async function discoverSymbolLibs(opts: { projectRoot: string }): Promise<DiscoveredLib[]> {
  const out: DiscoveredLib[] = []
  const seen = new Map<string, string>()

  const tables = await discoverLibTableEntries({ projectRoot: opts.projectRoot, kind: "sym" })
  for (const t of tables) {
    for (const e of t.entries) {
      if (e.type && e.type !== "KiCad") continue
      const abs = await resolveKiCadUri(e.uri, { projectRoot: opts.projectRoot })
      if (!(await pathExists(abs))) continue
      if (seen.has(e.name)) continue
      seen.set(e.name, abs)
      out.push({ name: e.name, absPath: abs, source: t.source })
    }
  }

  const share = await newestKiCadInstallShareDir()
  for (const l of await scanInstallSymbolLibs(share)) {
    if (seen.has(l.name)) continue
    seen.set(l.name, l.absPath)
    out.push(l)
  }

  return out
}

export async function discoverFootprintLibs(opts: { projectRoot: string }): Promise<DiscoveredLib[]> {
  const out: DiscoveredLib[] = []
  const seen = new Map<string, string>()

  const tables = await discoverLibTableEntries({ projectRoot: opts.projectRoot, kind: "fp" })
  for (const t of tables) {
    for (const e of t.entries) {
      if (e.type && e.type !== "KiCad") continue
      const abs = await resolveKiCadUri(e.uri, { projectRoot: opts.projectRoot })
      if (!(await pathExists(abs))) continue
      if (seen.has(e.name)) continue
      seen.set(e.name, abs)
      out.push({ name: e.name, absPath: abs, source: t.source })
    }
  }

  const share = await newestKiCadInstallShareDir()
  for (const l of await scanInstallFootprintLibs(share)) {
    if (seen.has(l.name)) continue
    seen.set(l.name, l.absPath)
    out.push(l)
  }

  return out
}
