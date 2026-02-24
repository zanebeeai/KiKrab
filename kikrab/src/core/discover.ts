import path from "node:path"
import { loadIgnore, walkFiles } from "./ignore.js"
import { toPosix } from "../utils/path.js"

export type ProjectInfo = {
  root: string
  proFile: string | null
  schematics: string[]
  primarySchematic: string | null
}

function guessPrimary(opts: { proFile: string | null; schematics: string[] }) {
  if (opts.schematics.length === 0) return null
  if (opts.schematics.length === 1) return opts.schematics[0]!
  if (opts.proFile) {
    const base = path.basename(opts.proFile, ".kicad_pro")
    const match = opts.schematics.find((s) => path.basename(s, ".kicad_sch") === base)
    if (match) return match
  }
  return opts.schematics.slice().sort((a, b) => a.localeCompare(b))[0]!
}

export async function discoverProject(root: string): Promise<ProjectInfo> {
  const ig = await loadIgnore(root)
  const files = await walkFiles(root, ig)
  const pro = files.find((f) => f.endsWith(".kicad_pro")) ?? null
  const sch = files.filter((f) => f.endsWith(".kicad_sch"))
  const relSch = sch.map((f) => toPosix(path.relative(root, f))).sort()
  const relPro = pro ? toPosix(path.relative(root, pro)) : null
  return {
    root,
    proFile: relPro,
    schematics: relSch,
    primarySchematic: guessPrimary({ proFile: relPro, schematics: relSch }),
  }
}
