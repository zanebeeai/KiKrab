/**
 * bin_node.ts — Node-safe CLI entry point.
 *
 * This is what `npm i -g kikrab` wires as the global `kikrab` command.
 * It contains ZERO imports of @opentui/* or solid-js so that Node's ESM
 * loader never encounters a `bun:` URL scheme.
 *
 * Routing:
 *   --plain   → plain REPL (runs in-process under Node)
 *   --blessed → neo-blessed TUI (runs in-process under Node)
 *   -n/--node → force neo-blessed TUI (old Node UI)
 *   --opentui → force OpenTUI (requires Bun)
 *   default   → try OpenTUI via Bun, fall back to neo-blessed TUI
 */

import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"
import fs from "node:fs"

const args = process.argv.slice(2)
const wantPlain = args.includes("--plain") || args.includes("-p")
const wantBlessed = args.includes("--blessed")
const wantNodeUi = args.includes("--node") || args.includes("-n")
const wantOpenTUI = args.includes("--opentui")
const wantVersion = args.includes("--version") || args.includes("-v")

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

function readVersion(): string {
  try {
    const pkgPath = path.join(__dirname, "..", "package.json")
    const text = fs.readFileSync(pkgPath, "utf-8")
    const pkg = JSON.parse(text) as { version?: string }
    return pkg.version || "(unknown)"
  } catch {
    return "(unknown)"
  }
}

async function runBlessedTui() {
  const { runTui } = await import("./tui.js")
  return runTui()
}

async function runPlainRepl() {
  const { runRepl } = await import("./repl.js")
  return runRepl()
}

/**
 * Attempt to launch the Bun-only entry point via `bun`.
 * Returns the exit code if Bun was found, or null if Bun is not installed.
 */
function trySpawnBun(extraArgs: string[]): number | null {
  const bunEntry = path.join(__dirname, "bin_bun.js")
  const result = spawnSync("bun", [bunEntry, ...extraArgs], {
    stdio: "inherit",
    // On Windows, spawnSync needs shell:false (default) for ENOENT detection
  })

  if (result.error) {
    const err = result.error as NodeJS.ErrnoException
    if (err.code === "ENOENT") {
      // Bun not found on PATH
      return null
    }
    // Some other spawn error — report and treat as failure
    console.error(`Failed to spawn bun: ${err.message}`)
    return null
  }

  return result.status ?? 1
}

async function main() {
  if (wantVersion) {
    console.log(readVersion())
    return
  }

  // --plain: always Node, no TUI
  if (wantPlain) return runPlainRepl()

  // --blessed: always Node, neo-blessed TUI
  if (wantBlessed) return runBlessedTui()

  // -n/--node: force old Node UI (neo-blessed), skipping Bun/OpenTUI.
  if (wantNodeUi) return runBlessedTui()

  // Try to spawn the Bun-only entry (works whether current runtime is Node or Bun).
  // We always spawn a subprocess so that bin.js never needs to import OpenTUI,
  // keeping it free of any bun:ffi / @opentui references at bundle time.
  if (!wantOpenTUI) {
    // Default mode: try Bun, fall back to blessed
    const exitCode = trySpawnBun(args)
    if (exitCode !== null) {
      process.exit(exitCode)
    }
    // Bun not found — fall back to neo-blessed
    console.log(
      "[kikrab] Bun not found on PATH. Falling back to neo-blessed TUI.\n" +
      "         Install Bun (https://bun.sh) for the best experience (smooth scrolling, etc.).\n" +
      "         Or use: kikrab --plain  for a plain REPL.\n"
    )
    return runBlessedTui()
  }

  // --opentui explicitly requested under Node — must spawn Bun
  const exitCode = trySpawnBun(args.filter(a => a !== "--opentui"))
  if (exitCode !== null) {
    process.exit(exitCode)
  }
  console.error(
    "[kikrab] Error: --opentui requires Bun but it was not found on PATH.\n" +
    "         Install Bun: https://bun.sh"
  )
  process.exit(1)
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e))
  process.exitCode = 1
})
