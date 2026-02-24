import fs from "node:fs/promises"
import type { Dirent } from "node:fs"
import path from "node:path"
import ignore, { type Ignore } from "ignore"
import { pathExists, readText } from "../utils/fs.js"
import { toPosix } from "../utils/path.js"

export async function loadIgnore(root: string): Promise<Ignore> {
  const ig = ignore()
  ig.add([
    ".git/",
    "node_modules/",
    ".kikrab/",
    "dist/",
  ])

  const gitignorePath = path.join(root, ".gitignore")
  if (await pathExists(gitignorePath)) {
    const txt = await readText(gitignorePath)
    ig.add(txt)
  }

  // best-effort: add .git/info/exclude
  const excludePath = path.join(root, ".git", "info", "exclude")
  if (await pathExists(excludePath)) {
    const txt = await readText(excludePath)
    ig.add(txt)
  }

  // If this isn't a git repo, still keep defaults.
  return ig
}

export function isIgnored(ig: Ignore, relPath: string, isDir: boolean) {
  const p = toPosix(relPath)
  return ig.ignores(isDir ? `${p}/` : p)
}

export async function walkFiles(root: string, ig: Ignore): Promise<string[]> {
  const out: string[] = []
  const stack: string[] = [root]

  for (;;) {
    const cur = stack.pop()
    if (!cur) return out
    const relDir = path.relative(root, cur)
    if (relDir && isIgnored(ig, relDir, true)) continue

    let entries: Dirent[]
    try {
      entries = await fs.readdir(cur, { withFileTypes: true })
    } catch {
      continue
    }

    for (const e of entries) {
      const abs = path.join(cur, e.name)
      const rel = path.relative(root, abs)
      if (e.isDirectory()) {
        if (isIgnored(ig, rel, true)) continue
        stack.push(abs)
        continue
      }
      if (e.isFile()) {
        if (isIgnored(ig, rel, false)) continue
        out.push(abs)
      }
    }
  }
}
