/**
 * KiKrab TUI — OpenTUI + SolidJS implementation.
 *
 * Replaces the neo-blessed TUI with a modern Zig-backed renderer that has
 * native mouse/scroll support on Windows Terminal via @opentui/core.
 *
 * Requires: Bun runtime (bun:ffi) + bunfig.toml preload.
 */

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { render, useKeyboard, useTerminalDimensions, useRenderer } from "@opentui/solid"
import { ScrollBoxRenderable, TextareaRenderable, RGBA, type ScrollAcceleration, createCliRenderer, CliRenderer } from "@opentui/core"
import { createSignal, createEffect, For, Show, onCleanup, onMount } from "solid-js"

import { handleCliLine, initCliSession, setStatusHook, type AskFn } from "./repl.js"

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------
const colors = {
  bg: RGBA.fromHex("#1e1e2e"),
  bgPanel: RGBA.fromHex("#282838"),
  bgElement: RGBA.fromHex("#313244"),
  text: RGBA.fromHex("#cdd6f4"),
  textMuted: RGBA.fromHex("#6c7086"),
  primary: RGBA.fromHex("#89b4fa"),
  accent: RGBA.fromHex("#f5c2e7"),
  error: RGBA.fromHex("#f38ba8"),
  success: RGBA.fromHex("#a6e3a1"),
  warning: RGBA.fromHex("#f9e2af"),
  border: RGBA.fromHex("#45475a"),
  borderActive: RGBA.fromHex("#89b4fa"),
  cyan: RGBA.fromHex("#89dceb"),
  green: RGBA.fromHex("#a6e3a1"),
  red: RGBA.fromHex("#f38ba8"),
  headerBg: RGBA.fromHex("#313244"),
  footerBg: RGBA.fromHex("#313244"),
}

// ---------------------------------------------------------------------------
// Scroll acceleration
// ---------------------------------------------------------------------------
class CustomSpeedScroll implements ScrollAcceleration {
  constructor(private speed: number) {}
  tick(_now?: number): number {
    return this.speed
  }
  reset(): void {}
}

// ---------------------------------------------------------------------------
// Transcript line types
// ---------------------------------------------------------------------------
type TranscriptLine =
  | { kind: "user"; text: string }
  | { kind: "output"; text: string }
  | { kind: "error"; text: string }
  | { kind: "info"; text: string }
  | { kind: "diff-add"; text: string }
  | { kind: "diff-del"; text: string }
  | { kind: "diff-hunk"; text: string }
  | { kind: "diff-header"; text: string }
  | { kind: "banner"; text: string }

function colorForLine(line: TranscriptLine): RGBA {
  switch (line.kind) {
    case "user":
      return colors.cyan
    case "error":
      return colors.red
    case "info":
      return colors.textMuted
    case "diff-add":
      return colors.green
    case "diff-del":
      return colors.red
    case "diff-hunk":
      return colors.cyan
    case "diff-header":
      return colors.text
    case "banner":
      return colors.cyan
    case "output":
    default:
      return colors.text
  }
}

// ---------------------------------------------------------------------------
// Diff colorizer — splits a unified diff into colored transcript lines
// ---------------------------------------------------------------------------
function splitDiffLines(text: string): TranscriptLine[] {
  const out: TranscriptLine[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith("+++ ") || raw.startsWith("--- ")) {
      out.push({ kind: "diff-header", text: raw })
    } else if (raw.startsWith("@@")) {
      out.push({ kind: "diff-hunk", text: raw })
    } else if (raw.startsWith("+")) {
      out.push({ kind: "diff-add", text: raw })
    } else if (raw.startsWith("-")) {
      out.push({ kind: "diff-del", text: raw })
    } else if (raw.startsWith("Index:") || raw.startsWith("====")) {
      out.push({ kind: "diff-header", text: raw })
    } else {
      out.push({ kind: "output", text: raw })
    }
  }
  return out
}

function looksLikeUnifiedDiff(text: string) {
  return text.includes("\n+++ ") && text.includes("\n--- ")
}

// ---------------------------------------------------------------------------
// App component
// ---------------------------------------------------------------------------
function App() {
  const dimensions = useTerminalDimensions()
  const renderer = useRenderer()

  // State
  const [transcript, setTranscript] = createSignal<TranscriptLine[]>([
    { kind: "info", text: "KiKrab starting..." },
  ])
  const [statusMsg, setStatusMsg] = createSignal("Idle")
  const [busy, setBusy] = createSignal(false)
  const [spinIdx, setSpinIdx] = createSignal(0)
  const [headerText, setHeaderText] = createSignal(" KiKrab ")
  const [inputFocused, setInputFocused] = createSignal(false)
  const [lastKey, setLastKey] = createSignal("")
  const [lastSubmit, setLastSubmit] = createSignal("")
  const [lastSubmitRawLen, setLastSubmitRawLen] = createSignal(0)
  const [lastSubmitRawPreview, setLastSubmitRawPreview] = createSignal("")
  const debugKeys = !!process.env.KIKRAB_TUI_DEBUG
  const [stdinRaw, setStdinRaw] = createSignal<boolean>(!!(process.stdin as any)?.isRaw)

  const [inputRows, setInputRows] = createSignal(1)
  const maxInputRows = 6

  // OpenTUI's renderer is demand-driven (it renders when requested). Some
  // Solid-driven updates (like appending transcript lines) don't inherently
  // trigger a render, so explicitly request one whenever relevant signals
  // change.
  createEffect(() => {
    transcript()
    statusMsg()
    busy()
    headerText()
    inputRows()
    try {
      renderer?.requestRender?.()
    } catch {
      // ignore
    }
  })

  const spinnerFrames = ["|", "/", "-", "\\"]

  let scroll: ScrollBoxRenderable
  let input: TextareaRenderable
  let sessionRef: Awaited<ReturnType<typeof initCliSession>> | null = null

  // Ask support — when the REPL needs to ask a question, we resolve a promise from user input.
  let pendingAsk: { resolve: (ans: string) => void; wasBusy: boolean } | null = null

  // ---------------------------------------------------------------------------
  // Transcript helpers
  // ---------------------------------------------------------------------------
  const addLine = (line: TranscriptLine) => {
    setTranscript((prev) => [...prev, line])
    try {
      renderer.requestRender()
    } catch {
      // ignore
    }
  }

  const addLines = (lines: TranscriptLine[]) => {
    setTranscript((prev) => [...prev, ...lines])
    try {
      renderer.requestRender()
    } catch {
      // ignore
    }
  }

  const writeLine = (text: string) => {
    if (looksLikeUnifiedDiff(text)) {
      addLines(splitDiffLines(text))
    } else {
      for (const line of text.split(/\r?\n/)) {
        addLine({ kind: "output", text: line })
      }
    }
  }

  const writeErr = (text: string) => {
    for (const line of text.split(/\r?\n/)) {
      addLine({ kind: "error", text: line })
    }
  }

  // ---------------------------------------------------------------------------
  // Monkey-patch console
  // ---------------------------------------------------------------------------
  const origLog = console.log
  const origErr = console.error
  const safeToString = (v: unknown) => {
    if (typeof v === "string") return v
    try {
      return JSON.stringify(v)
    } catch {
      return String(v)
    }
  }
  console.log = (...args: any[]) => {
    const msg = args.map(safeToString).join(" ")
    writeLine(msg)
  }
  console.error = (...args: any[]) => {
    const msg = args.map(safeToString).join(" ")
    writeErr(msg)
  }

  // ---------------------------------------------------------------------------
  // Status hook
  // ---------------------------------------------------------------------------
  setStatusHook((msg) => setStatusMsg(msg))

  // Spinner timer
  const spinTimer = setInterval(() => {
    if (busy()) setSpinIdx((i) => i + 1)
  }, 120)

  const debugTickTimer = debugKeys
    ? setInterval(() => {
        addLine({ kind: "info", text: `debug tick ${new Date().toISOString()}` })
        try {
          setStdinRaw(!!(process.stdin as any)?.isRaw)
        } catch {
          // ignore
        }
      }, 2000)
    : null

  onCleanup(() => {
    clearInterval(spinTimer)
    if (debugTickTimer) clearInterval(debugTickTimer)
    setStatusHook(null)
    console.log = origLog
    console.error = origErr
  })

  // ---------------------------------------------------------------------------
  // Focus helper — delays focus to next tick so the renderable is fully mounted
  // ---------------------------------------------------------------------------
  const focusInput = () => {
    setTimeout(() => {
      if (!input || input.isDestroyed) return
      setInputFocused(true)
    }, 1)
  }

  const updateInputRows = () => {
    if (!input || input.isDestroyed) return
    const lines = input.plainText.split(/\r?\n/).length
    const rows = Math.max(1, Math.min(maxInputRows, lines))
    setInputRows(rows)
  }

  // ---------------------------------------------------------------------------
  // Ask function for REPL questions
  // ---------------------------------------------------------------------------
  const ask: AskFn = async (promptText) => {
    const wasBusy = busy()
    setBusy(false)

    const p = String(promptText ?? "").trim()
    if (p && p.toLowerCase() !== "answer:" && p !== ">" && p !== ">:") {
      addLine({ kind: "info", text: `QUESTION: ${p}` })
    }
    addLine({ kind: "info", text: "Type your answer below, then press Enter. Esc skips." })

    return new Promise<string>((resolve) => {
      pendingAsk = { resolve, wasBusy }
      focusInput()
    })
  }

  // ---------------------------------------------------------------------------
  // Submit handler (command or answer)
  // ---------------------------------------------------------------------------
  const handleSubmit = async (text: string) => {
    const trimmed = text.trim()

    if (pendingAsk) {
      const { resolve, wasBusy } = pendingAsk
      pendingAsk = null
      addLine({ kind: "user", text: `> ${trimmed || "(empty)"}` })
      if (wasBusy) setBusy(true)
      resolve(trimmed)
      return
    }

    if (!trimmed) return

    setLastSubmit(trimmed)
    addLine({ kind: "user", text: `> ${trimmed}` })
    setBusy(true)
    setStatusMsg(`Running ${trimmed.split(/\s+/)[0]}`)

    try {
      if (!sessionRef) {
        writeErr("Session not initialized yet. Please wait...")
        return
      }
      const r = await handleCliLine({ session: sessionRef, line: trimmed, ask })
      if ((r as any).exit) {
        clearInterval(spinTimer)
        setStatusHook(null)
        console.log = origLog
        console.error = origErr
        renderer.destroy()
        process.exit(0)
      }
    } catch (e: any) {
      writeErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setStatusMsg("Idle")
    }
  }

  // ---------------------------------------------------------------------------
  // Keyboard handler — scrolling + global shortcuts
  // ---------------------------------------------------------------------------
  useKeyboard((evt: any) => {
    if (debugKeys) {
      const mods = `${evt.ctrl ? "C" : ""}${evt.meta ? "M" : ""}${evt.shift ? "S" : ""}${evt.alt ? "A" : ""}`
      setLastKey(`${evt.name ?? "?"}${mods ? `(${mods})` : ""}`)
    }

    // Ctrl+C exit
    if (evt.ctrl && evt.name === "c") {
      clearInterval(spinTimer)
      setStatusHook(null)
      console.log = origLog
      console.error = origErr
      renderer.destroy()
      process.exit(0)
    }

    // Escape — cancel ask or do nothing
    if (evt.name === "escape") {
      if (pendingAsk) {
        const { resolve, wasBusy } = pendingAsk
        pendingAsk = null
        if (wasBusy) setBusy(true)
        resolve("")
      }
      return
    }

    // Scroll commands (when not focused on textarea or when using modifier keys)
    if (scroll && !scroll.isDestroyed) {
      if (evt.name === "pageup" || (evt.ctrl && evt.name === "u")) {
        scroll.scrollBy(-Math.floor(scroll.height / 2))
        return
      }
      if (evt.name === "pagedown" || (evt.ctrl && evt.name === "d")) {
        scroll.scrollBy(Math.floor(scroll.height / 2))
        return
      }
      if (evt.name === "home" && evt.ctrl) {
        scroll.scrollTo(0)
        return
      }
      if (evt.name === "end" && evt.ctrl) {
        scroll.scrollTo(scroll.scrollHeight)
        return
      }
    }
  })

  // ---------------------------------------------------------------------------
  // Initialize session on mount
  // ---------------------------------------------------------------------------
  onMount(async () => {
    // Display ASCII art banner.
    try {
      const thisDir = path.dirname(fileURLToPath(import.meta.url))
      const artPath = path.resolve(thisDir, "..", "..", "..", "kikrab_asciiart.txt")
      if (fs.existsSync(artPath)) {
        const art = fs.readFileSync(artPath, "utf-8")
        for (const line of art.split(/\r?\n/)) {
          addLine({ kind: "banner", text: line })
        }
      }
    } catch {
      // ASCII art is optional.
    }

    addLine({ kind: "info", text: `KiKrab TUI started (${os.platform()} Bun).` })
    addLine({ kind: "info", text: "Tip: Enter runs commands. Ctrl+C exits. PageUp/Down scrolls." })

    try {
      sessionRef = await initCliSession({ cwd: process.cwd() })
      if (sessionRef.project) {
        setHeaderText(` KiKrab : ${path.basename(sessionRef.project.root)} `)
        addLine({ kind: "info", text: `Project auto-opened: ${sessionRef.project.root}` })
      }
    } catch (e: any) {
      writeErr(`Failed to init session: ${e instanceof Error ? e.message : String(e)}`)
    }

    // Focus the input textarea after mount + session init.
    focusInput()
  })

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  const footerContent = () => {
    const spin = busy() ? (spinnerFrames[spinIdx() % spinnerFrames.length] ?? "|") : " "
    const base = ` ${spin} ${statusMsg()}`
    if (!debugKeys) return base
    return `${base}  |  focus:${inputFocused() ? "y" : "n"} raw:${stdinRaw() ? "y" : "n"} key:${lastKey() || "-"} lines:${transcript().length} submit:${lastSubmit() || "-"} rawlen:${lastSubmitRawLen()} rawtxt:${lastSubmitRawPreview() || "-"}`
  }

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      backgroundColor={colors.bg}
    >
      {/* Header */}
      <box
        height={1}
        flexShrink={0}
        backgroundColor={colors.headerBg}
      >
        <text fg={colors.primary}>{headerText()}</text>
      </box>

      {/* Transcript scrollbox */}
      <scrollbox
        ref={(r: ScrollBoxRenderable) => (scroll = r)}
        flexGrow={1}
        live={true}
        stickyScroll={true}
        stickyStart="bottom"
        scrollAcceleration={new CustomSpeedScroll(3)}
        viewportOptions={{
          paddingRight: 1,
        }}
        verticalScrollbarOptions={{
          paddingLeft: 1,
          visible: true,
          trackOptions: {
            backgroundColor: colors.bgElement,
            foregroundColor: colors.border,
          },
        }}
      >
        <For each={transcript()}>
          {(line) => (
            <text fg={colorForLine(line)}>{line.text}</text>
          )}
        </For>
      </scrollbox>

      {/* Input area */}
      <box
        height={inputRows() + 2}
        flexShrink={0}
        border={true}
        borderColor={colors.borderActive}
        backgroundColor={colors.bgPanel}
      >
        <textarea
          ref={(r: TextareaRenderable) => {
            input = r
            // Focus after ref is attached (next tick)
            focusInput()
          }}
          focused={inputFocused()}
          placeholder="Type a command (e.g. /help, /plan add buttons)..."
          textColor={colors.text}
          focusedTextColor={colors.text}
          cursorColor={colors.primary}
          focusedBackgroundColor={colors.bgPanel}
          showCursor={true}
          height={inputRows()}
          minHeight={1}
          maxHeight={maxInputRows}
          keyBindings={[
            { name: "return", action: "submit" },
            { name: "linefeed", action: "submit" },
            // Many terminals don't distinguish Ctrl+Enter; add anyway.
            { name: "return", ctrl: true, action: "newline" },
            { name: "linefeed", ctrl: true, action: "newline" },
            { name: "return", shift: true, action: "newline" },
            { name: "linefeed", shift: true, action: "newline" },
          ]}
          onContentChange={() => {
            updateInputRows()
          }}
          onKeyDown={() => {
            // If focus was lost for any reason, regain it on first key.
            if (!inputFocused()) setInputFocused(true)
          }}
          onSubmit={async () => {
            const text = input.plainText
            if (debugKeys) {
              setLastSubmitRawLen(text.length)
              setLastSubmitRawPreview(text.replace(/\r?\n/g, "\\n").slice(0, 40))
            }
            await handleSubmit(text)
            input.clear()
            setInputRows(1)
          }}
        />
      </box>

      {/* Footer */}
      <box
        height={1}
        flexShrink={0}
        backgroundColor={colors.footerBg}
      >
        <text fg={colors.textMuted}>{footerContent()}</text>
      </box>
    </box>
  )
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
export async function runTuiOpenTUI() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    // Fall back to plain REPL if not a terminal.
    const mod = await import("./repl.js")
    return await mod.runRepl()
  }

  const forceOpenTui = process.env.KIKRAB_FORCE_OPENTUI === "1" || process.env.KIKRAB_FORCE_OPENTUI === "true"

  // Best-effort: force raw mode before initializing OpenTUI.
  try {
    ;(process.stdin as any).setRawMode?.(true)
    process.stdin.resume()
  } catch {
    // ignore
  }

  // Create renderer explicitly so we can validate raw-mode and gracefully fall back.
  let renderer: CliRenderer | null = null
  try {
    renderer = await createCliRenderer({
      targetFps: 60,
      exitOnCtrlC: false,
      autoFocus: true,
      // Kitty keyboard can be flaky on some Windows terminals when spawned.
      // Prefer the default parser unless explicitly enabled.
      useKittyKeyboard: process.env.KIKRAB_KITTY_KEYS ? {} : null,
      useConsole: false,
    })
    renderer.disableStdoutInterception()

    // Bun on Windows can run in a "cooked" stdin mode where we only receive a full
    // line on Enter (e.g. "hello\r\n"), not per-keystroke input.
    // In that mode, OpenTUI's key parser can't interpret multi-character chunks.
    //
    // Workaround: split non-escape chunks into individual characters and feed them
    // into the internal key handler.
    const stdinAny = process.stdin as any
    const hasSetRaw = typeof stdinAny?.setRawMode === "function"
    const isRaw = stdinAny?.isRaw
    const mightBeCooked = process.platform === "win32" && (!hasSetRaw || isRaw === false)
    if (mightBeCooked) {
      renderer.prependInputHandler((sequence: string) => {
        // Don't touch escape sequences (arrows, mouse, etc.).
        if (!sequence) return false
        if (sequence.length <= 1) return false
        if (sequence.includes("\x1b")) return false

        for (const ch of sequence) {
          // Feed the internal key input so events dispatch to focused renderables.
          renderer!._internalKeyInput.processInput(ch)
        }
        // Ensure we repaint after processing a whole cooked chunk.
        renderer!.requestRender()
        return true
      })
    }
  } catch (e: any) {
    // If OpenTUI can't start, fall back to blessed TUI.
    console.error(`[kikrab] OpenTUI init failed: ${e instanceof Error ? e.message : String(e)}`)
  }

  if (renderer) {
    // If raw mode isn't enabled, OpenTUI won't see per-key input (you'll only get cooked line input).
    // This manifests as: command box shows text (terminal echo), but input.plainText stays empty.
    //
    // Some Bun/Windows terminals do not expose `stdin.isRaw`, so only treat it as authoritative when
    // Node-style raw mode APIs are present.
    const stdinAny = process.stdin as any
    const hasSetRaw = typeof stdinAny?.setRawMode === "function"
    const isRaw = stdinAny?.isRaw

    if (!forceOpenTui && hasSetRaw && isRaw === false) {
      console.error("[kikrab] OpenTUI could not enable raw terminal input. Falling back to neo-blessed TUI.")
      console.error("         Set KIKRAB_FORCE_OPENTUI=1 to bypass this check (useful for debugging).")
      try {
        renderer.destroy()
      } catch {
        // ignore
      }
    } else {
      await render(() => <App />, renderer)
      return
    }
  }

  const { runTui } = await import("./tui.js")
  return runTui()
}
