import { runRepl } from "./repl.js"

const args = process.argv.slice(2)
const wantPlain = args.includes("--plain") || args.includes("-p")
const wantBlessed = args.includes("--blessed")

async function main() {
  if (wantPlain) return runRepl()

  if (wantBlessed) {
    const { runTui } = await import("./tui.js")
    return runTui()
  }

  // Default: OpenTUI (requires Bun runtime).
  const { runTuiOpenTUI } = await import("./tui_opentui.js")
  return runTuiOpenTUI()
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e))
  process.exitCode = 1
})
