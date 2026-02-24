import { readText, pathExists } from "../../kikrab/src/utils/fs.js"
import { discoverSymbolLibs, type DiscoveredLib } from "../kicad/libs.js"

export type SymbolHit = {
  libId: string
  source: string
}

async function scanLibForNames(lib: DiscoveredLib, query: string, limit: number): Promise<SymbolHit[]> {
  if (!(await pathExists(lib.absPath))) return []
  const txt = await readText(lib.absPath)
  if (!txt) return []

  // Fast best-effort scan: look for (symbol "NAME"
  // NOTE: this is intentionally a text scan (no full S-expression parse) for speed.
  // Match: (symbol "NAME" ...)
  const re = new RegExp('\\(\\s*symbol\\s+"([^"]+)"', "g")
  const q = query.trim().toLowerCase()
  const out: SymbolHit[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(txt))) {
    const name = m[1]
    if (!name) continue
    if (!name.toLowerCase().includes(q)) continue
    out.push({ libId: lib.name + ":" + name, source: lib.absPath })
    if (out.length >= limit) return out
  }
  return out
}

export async function searchSymbols(opts: { projectRoot: string; query: string; limit?: number }): Promise<SymbolHit[]> {
  const q = opts.query.trim()
  if (!q) return []
  const limit = opts.limit ?? 50
  const libs = await discoverSymbolLibs({ projectRoot: opts.projectRoot })
  const out: SymbolHit[] = []
  const seen = new Set<string>()

  for (const lib of libs) {
    const hits = await scanLibForNames(lib, q, Math.max(0, limit - out.length))
    for (const h of hits) {
      if (seen.has(h.libId)) continue
      seen.add(h.libId)
      out.push(h)
      if (out.length >= limit) return out
    }
  }

  return out
}
