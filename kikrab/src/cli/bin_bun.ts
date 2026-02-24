/**
 * bin_bun.ts — Bun-only CLI entry point.
 *
 * Spawned by bin_node.ts when running under Node, or run directly
 * via `bun kikrab/src/cli/bin_bun.ts` during development.
 *
 * This file freely imports OpenTUI / solid-js — it will ONLY ever
 * execute under Bun where `bun:ffi` and the preload are available.
 */

import { runRepl } from "./repl.js"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const args = process.argv.slice(2)
const wantPlain = args.includes("--plain") || args.includes("-p")
const wantBlessed = args.includes("--blessed")
const wantVersion = args.includes("--version") || args.includes("-v")

function readVersion(): string {
  try {
    const __filename = fileURLToPath(import.meta.url)
    const __dirname = path.dirname(__filename)
    const pkgPath = path.join(__dirname, "..", "..", "..", "package.json")
    const text = fs.readFileSync(pkgPath, "utf-8")
    const pkg = JSON.parse(text) as { version?: string }
    return pkg.version || "(unknown)"
  } catch {
    return "(unknown)"
  }
}

async function main() {
  if (wantVersion) {
    console.log(readVersion())
    return
  }

  if (wantPlain) return runRepl()

  if (wantBlessed) {
    const { runTui } = await import("./tui.js")
    return runTui()
  }

  // Default: OpenTUI
  const { runTuiOpenTUI } = await import("./tui_opentui.js")
  return runTuiOpenTUI()
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e))
  process.exitCode = 1
})
