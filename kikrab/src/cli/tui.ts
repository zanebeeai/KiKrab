import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import blessed from "neo-blessed"

import { handleCliLine, initCliSession, setStatusHook, type AskFn } from "./repl.js"

type CommandDef = {
  usage: string
  desc: string
}

const COMMANDS: CommandDef[] = [
  { usage: "/help", desc: "Show help" },
  { usage: "/open <path>", desc: "Open KiCad project" },
  { usage: "/status", desc: "Show status" },
  { usage: "/files", desc: "List schematics" },
  { usage: "/plan <request>", desc: "Generate plan" },
  { usage: "/plan save [name.json]", desc: "Save last plan" },
  { usage: "/plan load <path.json>", desc: "Load plan JSON" },
  { usage: "/apply", desc: "Apply last plan" },
  { usage: "/diff", desc: "Show last diff" },
  { usage: "/undo", desc: "Undo last apply" },
  { usage: "/ops", desc: "Show ops JSON" },
  { usage: "/spec", desc: "Design preferences" },
  { usage: "/spec set", desc: "Run spec wizard" },
  { usage: "/libs", desc: "List libs" },
  { usage: "/symbols search <q>", desc: "Search symbols" },
  { usage: "/symbols pins <Lib:Symbol>", desc: "Show symbol pins" },
  { usage: "/footprints search <q>", desc: "Search footprints" },
  { usage: "/exit", desc: "Quit" },
]

function escTags(s: string) {
  return s.replaceAll("{", "\\{").replaceAll("}", "\\}")
}

function looksLikeUnifiedDiff(text: string) {
  return text.includes("\n+++ ") && text.includes("\n--- ")
}

function colorizeDiffLine(line: string) {
  if (line.startsWith("+++ ") || line.startsWith("--- ")) return `{bold}${escTags(line)}{/bold}`
  if (line.startsWith("@@")) return `{cyan-fg}${escTags(line)}{/cyan-fg}`
  if (line.startsWith("+")) return `{green-fg}${escTags(line)}{/green-fg}`
  if (line.startsWith("-")) return `{red-fg}${escTags(line)}{/red-fg}`
  if (line.startsWith("Index:") || line.startsWith("====")) return `{bold}${escTags(line)}{/bold}`
  return escTags(line)
}

function renderMaybeDiff(text: string) {
  if (!looksLikeUnifiedDiff(text)) return escTags(text)
  return text
    .split(/\r?\n/)
    .map(colorizeDiffLine)
    .join("\n")
}

type ParsedQuestion =
  | { kind: "choice"; question: string; options: string[]; defaultIndex: number }
  | { kind: "yesno"; question: string; defaultYes: boolean }
  | { kind: "text"; question: string; defaultValue: string }

function parseQuestion(promptText: string): ParsedQuestion {
  const s = String(promptText ?? "").trimEnd()

  // Yes/No: "Question (Y/N) [Y]:"
  const yn = s.match(/^(.*)\s+\(Y\/N\)\s+\[(Y|N)\]:\s*$/i)
  if (yn) {
    const q = (yn[1] ?? "").trim()
    const def = String(yn[2] ?? "Y").toUpperCase() === "Y"
    return { kind: "yesno", question: q || "(choose)", defaultYes: def }
  }

  // Choice: "Question 1) A  2) B [1]:"
  const defM = s.match(/\s\[(\d+)\]:\s*$/)
  if (defM) {
    const def = Number(defM[1])
    const body = s.slice(0, defM.index ?? s.length).trimEnd()
    const chunks = body.split(/\s{2,}/)
    if (chunks.length >= 1) {
      const first = chunks[0] ?? ""
      const ix = first.search(/\d+\)\s+/)
      if (ix >= 0) {
        const q = first.slice(0, ix).trim()
        const optsRaw = [first.slice(ix).trim(), ...chunks.slice(1).map((c) => c.trim())].filter(Boolean)
        const opts: string[] = []
        for (const o of optsRaw) {
          const m = o.match(/^\d+\)\s+(.*)$/)
          if (m && m[1]) opts.push(m[1].trim())
        }
        if (opts.length >= 2 && Number.isFinite(def) && def >= 1 && def <= opts.length) {
          return { kind: "choice", question: q || "(choose)", options: opts, defaultIndex: def - 1 }
        }
      }
    }
  }

  // Text input: best-effort extract default value in [..]
  const defT = s.match(/^(.*)\s\[(.*)\]:\s*$/)
  if (defT) {
    return { kind: "text", question: (defT[1] ?? "").trim() || "(enter)", defaultValue: String(defT[2] ?? "") }
  }
  return { kind: "text", question: s.replace(/:\s*$/, "").trim() || "(enter)", defaultValue: "" }
}

async function askOverlay(screen: any, promptText: string) {
  const parsed = parseQuestion(promptText)

  return await new Promise<string>((resolve) => {
    try {
      screen.saveFocus?.()
    } catch {
      // ignore
    }
    const box = blessed.box({
      parent: screen,
      top: "center",
      left: "center",
      width: "85%",
      height: 9,
      border: { type: "line" },
      label: " Question ",
      tags: true,
      keys: true,
      mouse: true,
      vi: true,
      style: { border: { fg: "cyan" } },
    })

    blessed.box({
      parent: box,
      top: 0,
      left: 1,
      right: 1,
      height: 2,
      tags: true,
      content: escTags(parsed.question),
      style: { fg: "white" },
    })

    let cleanup = () => {
      box.destroy()
      try {
        screen.restoreFocus?.()
      } catch {
        // ignore
      }
      try {
        screen.render()
      } catch {
        // ignore
      }
    }

    if (parsed.kind === "choice" || parsed.kind === "yesno") {
      const options = parsed.kind === "choice" ? parsed.options : ["Yes", "No"]
      let sel = parsed.kind === "choice" ? parsed.defaultIndex : parsed.defaultYes ? 0 : 1
      let typed = ""

      const optsBox = blessed.box({
        parent: box,
        top: 2,
        left: 1,
        right: 1,
        bottom: 1,
        tags: true,
      })

      blessed.box({
        parent: box,
        bottom: 0,
        left: 1,
        right: 1,
        height: 1,
        tags: true,
        style: { fg: "gray" },
        content: "Left/Right to choose, Enter to accept. Type a number to jump.",
      })

      const render = () => {
        const parts = options.map((o, i) => {
          const label = `${i + 1}) ${o}`
          return i === sel ? `{black-fg}{cyan-bg} ${escTags(label)} {/cyan-bg}{/black-fg}` : ` ${escTags(label)} `
        })
        const typedInfo = typed ? `\n{gray-fg}Typed: ${escTags(typed)}{/gray-fg}` : ""
        optsBox.setContent(parts.join("  ") + typedInfo)
        screen.render()
      }

      // Use screen-level key capture for reliability on Windows terminals.
      const onLeft = () => {
        sel = (sel - 1 + options.length) % options.length
        typed = ""
        render()
      }
      const onRight = () => {
        sel = (sel + 1) % options.length
        typed = ""
        render()
      }
      const onBack = () => {
        typed = typed.slice(0, -1)
        render()
      }
      const onEsc = () => {
        cleanup()
        resolve("")
      }
      const onEnter = () => {
        const n = typed ? Number(typed) : NaN
        if (Number.isFinite(n) && n >= 1 && n <= options.length) sel = n - 1
        cleanup()
        if (parsed.kind === "yesno") resolve(sel === 0 ? "Y" : "N")
        else resolve(String(sel + 1))
      }

      // Digit capture as keypress on the modal box.
      const onDigit = (_ch: any, key: any) => {
        if (typeof key?.sequence === "string" && /^[0-9]$/.test(key.sequence)) {
          typed += key.sequence
          render()
        }
      }

      screen.key(["left", "up"], onLeft)
      screen.key(["right", "down"], onRight)
      screen.key(["backspace"], onBack)
      screen.key(["escape"], onEsc)
      screen.key(["enter"], onEnter)
      box.on("keypress", onDigit)

      const cleanupPrev = cleanup
      cleanup = () => {
        try {
          screen.unkey(["left", "up"], onLeft)
          screen.unkey(["right", "down"], onRight)
          screen.unkey(["backspace"], onBack)
          screen.unkey(["escape"], onEsc)
          screen.unkey(["enter"], onEnter)
        } catch {
          // ignore
        }
        try {
          ;(box as any).removeListener?.("keypress", onDigit)
        } catch {
          // ignore
        }
        cleanupPrev()
      }

      box.focus()
      render()
      return
    }

    const tb = blessed.textbox({
      parent: box,
      top: 2,
      left: 1,
      right: 1,
      height: 3,
      border: { type: "line" },
      inputOnFocus: true,
      keys: true,
      mouse: true,
      style: { fg: "white", bg: "black", border: { fg: "white" }, focus: { border: { fg: "cyan" } } },
    })
    tb.setValue(parsed.defaultValue)
    tb.focus()
    try {
      ;(tb as any).readInput?.()
    } catch {
      // ignore
    }
    screen.render()

    tb.on("submit", (value: any) => {
      const v = typeof value === "string" ? value : String(value ?? "")
      cleanup()
      resolve(v)
    })
    tb.key(["escape"], () => {
      cleanup()
      resolve("")
    })
  })
}

export async function runTui() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const mod = await import("./repl.js")
    return await mod.runRepl()
  }

  const screen = blessed.screen({
    smartCSR: true,
    fullUnicode: false,
    dockBorders: true,
    title: "KiKrab",
    // Required for mouse wheel events in many Windows terminals.
    mouse: true,
  })

  // Enable mouse tracking for wheel events.
  //
  // neo-blessed's enableMouse() detects terminal type. On win32 the terminal
  // name is "windows-ansi" which doesn't match any of the xterm/rxvt/vte
  // branches, so enableMouse() silently does nothing — no escape sequences
  // are sent and the terminal never reports mouse events.
  //
  // We call enableMouse() first (sets up the internal event wiring) then
  // force the correct mouse protocol via setMouse():
  //   ?1000 (vt200Mouse) — button press/release including wheel up/down
  //   ?1006 (sgrMouse)   — SGR coordinate encoding (modern terminals)
  // We deliberately omit:
  //   ?1003 (allMotion)  — reports ALL mouse motion, prevents text selection
  //   ?1002 (cellMotion) — reports motion while button held
  try {
    ;(screen as any).enableMouse?.()
  } catch {
    // ignore
  }
  try {
    const prog = (screen as any).program
    if (prog) {
      prog.setMouse?.({ vt200Mouse: true, sgrMouse: true }, true)
    }
  } catch {
    // ignore
  }

  // Ensure a visible terminal cursor for inputs.
  try {
    ;(screen as any).program?.showCursor?.()
  } catch {
    // ignore
  }

  screen.on("resize", () => {
    try {
      screen.render()
    } catch {
      // ignore
    }
  })

  let busy = false
  let statusMsg = "Idle"
  const spinnerFrames = ["|", "/", "-", "\\"]
  let spinIdx = 0

  // When true, the input box is collecting an answer for ask().
  let modalOpen = false
  let pendingAsk: null | { resolve: (ans: string) => void; wasBusy: boolean } = null
  let askHintShown = false
  let editorOpen = false

  // Command input buffer. We deliberately do NOT use textbox.readInput() because
  // on Windows terminals it can end up with duplicated key listeners after heavy output.
  let cmdBuf = ""

  // Paste detection: track the timestamp of the last non-Enter character keypress.
  // If Enter arrives within PASTE_DEBOUNCE_MS of a character, it's likely part of a
  // pasted multi-line block — append a space instead of submitting.
  const PASTE_DEBOUNCE_MS = 50
  let lastCharTime = 0

  const header = blessed.box({
    top: 0,
    left: 0,
    height: 1,
    width: "100%",
    tags: true,
    style: { fg: "white", bg: "blue" },
    content: " KiKrab ",
  })

  const footer = blessed.box({
    bottom: 0,
    left: 0,
    height: 1,
    width: "100%",
    tags: true,
    style: { fg: "white", bg: "blue" },
    content: " ",
  })

  const output = blessed.log({
    top: 1,
    left: 0,
    bottom: 3,
    width: "100%",
    tags: true,
    keys: true,
    vi: true,
    mouse: true,
    scrollable: true,
    alwaysScroll: false,
    scrollback: 8000,
    scrollbar: {
      ch: " ",
      track: { bg: "gray" },
      style: { bg: "cyan" },
    },
    border: { type: "line" },
    label: " Output ",
  })

  const palette = blessed.list({
    top: 3,
    left: "center",
    width: "70%",
    height: "50%",
    border: { type: "line" },
    label: " Commands ",
    keys: true,
    mouse: true,
    hidden: true,
    tags: true,
    style: {
      selected: { bg: "cyan", fg: "black" },
      item: { fg: "white" },
      border: { fg: "cyan" },
    },
  })

  const input = blessed.box({
    bottom: 1,
    left: 0,
    height: 3,
    width: "100%",
    // Make focusable so the terminal cursor can live here.
    keys: true,
    mouse: true,
    border: { type: "line" },
    label: " Command ",
    scrollbar: { ch: " " },
    style: {
      fg: "white",
      bg: "black",
      border: { fg: "white" },
      focus: { fg: "white", bg: "black", border: { fg: "cyan" } },
    },
  })

  screen.append(header)
  screen.append(output)
  screen.append(input)
  screen.append(footer)
  screen.append(palette)

  const scrollOutput = (delta: number) => {
    try {
      ;(output as any).scroll?.(delta)
      screen.render()
    } catch {
      // ignore
    }
  }

  // Mouse wheel support for output scrolling.
  // This triggers when the mouse is over the Output pane.
  output.on("wheelup", () => scrollOutput(-1))
  output.on("wheeldown", () => scrollOutput(1))

  // Fallback: some terminals only emit wheel events on the screen.
  const inBox = (el: any, data: any) => {
    try {
      const lpos = el?.lpos
      if (!lpos) return false
      const x = Number(data?.x)
      const y = Number(data?.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false
      return x >= lpos.xi && x <= lpos.xl && y >= lpos.yi && y <= lpos.yl
    } catch {
      return false
    }
  }
  screen.on("wheelup", (data: any) => {
    if (inBox(output, data)) scrollOutput(-1)
  })
  screen.on("wheeldown", (data: any) => {
    if (inBox(output, data)) scrollOutput(1)
  })

  // Output scroll shortcuts (works even though we keep focus on command input).
  screen.key(["pageup", "C-u"], () => scrollOutput(-10))
  screen.key(["pagedown", "C-d"], () => scrollOutput(10))
  screen.key(["S-up"], () => scrollOutput(-1))
  screen.key(["S-down"], () => scrollOutput(1))

  const renderCommand = () => {
    try {
      if (editorOpen) return
      const tabc = String((screen as any).tabc ?? " ")
      const raw = cmdBuf.replace(/\t/g, tabc)

      const lpos = (input as any).lpos ?? (input as any)._getCoords?.()
      const screenWidth = Number((screen as any).width ?? (screen as any).cols ?? 80)
      const fullWidth = lpos ? Number(lpos.xl - lpos.xi) : screenWidth
      // Box has a line border. Inner width ~= fullWidth - 2. Reserve 1 char for cursor.
      const avail = Math.max(1, fullWidth - 3)
      const shown = raw.length > avail ? raw.slice(-avail) : raw

      ;(input as any).setContent?.(shown)
      input.focus()
      ;(screen as any).program?.showCursor?.()

      // Position the terminal cursor at the end of the visible buffer.
      try {
        const lpos2 = (input as any).lpos ?? (input as any)._getCoords?.()
        if (lpos2) {
          const ileft = Number((input as any).ileft ?? 0)
          const itop = Number((input as any).itop ?? 0)
          const x = lpos2.xi + ileft + Math.max(0, shown.length)
          const y = lpos2.yi + itop
          ;(screen as any).program?.cup?.(y, x)
        }
      } catch {
        // ignore
      }
    } catch {
      // ignore
    }
  }

  async function openMultilineEditor(initial: string) {
    return await new Promise<string | null>((resolve) => {
      editorOpen = true
      const box = blessed.box({
        parent: screen,
        top: "center",
        left: "center",
        width: "90%",
        height: "80%",
        border: { type: "line" },
        label: " Edit (Ctrl+S to run, Esc to cancel) ",
        style: { border: { fg: "cyan" } },
      })

      const ta = blessed.textarea({
        parent: box,
        top: 0,
        left: 0,
        width: "100%",
        height: "100%",
        keys: true,
        mouse: true,
        // We'll call readInput() explicitly once.
        inputOnFocus: false,
        vi: true,
        scrollbar: { ch: " " },
        style: { fg: "white", bg: "black" },
      })

      // Prevent neo-blessed from launching an external editor on Ctrl+E.
      try {
        ;(ta as any).readEditor = () => {}
      } catch {
        // ignore
      }

      ta.setValue(initial)
      ta.focus()
      try {
        ;(ta as any).readInput?.()
      } catch {
        // ignore
      }

      // Some terminals report Enter as key.name === "return". neo-blessed textareas ignore "return"
      // but handle "enter". Map return -> enter so newlines work reliably.
      ta.key(["return"], () => {
        try {
          if (!(ta as any)._reading) return
          ;(ta as any)._listener?.("\n", { name: "enter" })
        } catch {
          // ignore
        }
      })
      try {
        ;(screen as any).program?.showCursor?.()
      } catch {
        // ignore
      }
      screen.render()

      const cleanup = () => {
        editorOpen = false
        box.destroy()
        screen.render()
      }

      ta.key(["escape"], () => {
        cleanup()
        resolve(null)
      })
      ta.key(["C-s"], () => {
        const v = String(ta.getValue() ?? "")
        cleanup()
        resolve(v)
      })
    })
  }

  const writeLine = (s: string) => {
    output.add(renderMaybeDiff(s))
    screen.render()
    renderCommand()
  }

  // Write a line that already contains neo-blessed tags (no escaping).
  const writeTagged = (s: string) => {
    output.add(s)
    screen.render()
    renderCommand()
  }

  const writeErr = (s: string) => {
    output.add(`{red-fg}${escTags(s)}{/red-fg}`)
    screen.render()
    renderCommand()
  }

  // Monkey-patch console output so existing engine prints go to TUI.
  const origLog = console.log
  const origErr = console.error
  console.log = (...args: any[]) => {
    const msg = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")
    writeLine(msg)
  }
  console.error = (...args: any[]) => {
    const msg = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")
    writeErr(msg)
  }

  // Keep the process alive and visible on unexpected async errors.
  try {
    process.on("uncaughtException", (e) => {
      const msg = e instanceof Error ? e.stack || e.message : String(e)
      writeErr(`uncaughtException: ${msg}`)
    })
    process.on("unhandledRejection", (e) => {
      const msg = e instanceof Error ? e.stack || e.message : String(e)
      writeErr(`unhandledRejection: ${msg}`)
    })
  } catch {
    // ignore
  }

  const setBusy = (b: boolean) => {
    busy = b
    if (!busy) statusMsg = "Idle"
  }

  const setStatus = (msg: string) => {
    statusMsg = msg
  }

  setStatusHook(setStatus)

  const timer = setInterval(() => {
    const spin = busy ? spinnerFrames[spinIdx % spinnerFrames.length]! : " "
    if (busy) spinIdx++
    footer.setContent(` ${escTags(spin + " " + statusMsg)}`)
    screen.render()
    renderCommand()
  }, 120)

  const hidePalette = () => {
    if (palette.hidden) return
    palette.hide()
    renderCommand()
    screen.render()
  }

  const showPalette = (filter: string) => {
    const f = filter.trim().toLowerCase()
    const items = COMMANDS.filter((c) => (!f ? true : c.usage.toLowerCase().includes(f) || c.desc.toLowerCase().includes(f))).map(
      (c) => `${c.usage}  {gray-fg}${escTags(c.desc)}{/gray-fg}`,
    )
    palette.setItems(items.length ? items : ["(no matches)"])
    palette.select(0)
    palette.show()
    palette.focus()
    screen.render()
  }

  const applyPaletteSelection = () => {
    const idx = (palette as any).selected as number
    const raw = palette.getItem(idx)?.content ?? ""
    const usage = raw.split("  ")[0] ?? ""
    if (!usage.startsWith("/")) return
    cmdBuf = usage + " "
    renderCommand()
    hidePalette()
    screen.render()
  }

  palette.on("select", () => applyPaletteSelection())

  const session = await initCliSession({ cwd: process.cwd() })

  const ask: AskFn = async (promptText) => {
    hidePalette()
    const wasBusy = busy
    setBusy(false)
    modalOpen = true

    const p = String(promptText ?? "").trim()
    // Avoid noisy prompts like "Answer:" (the question is usually printed by the caller).
    if (p && p.toLowerCase() !== "answer:" && p !== ">" && p !== ">:") {
      writeLine(`QUESTION: ${p}`)
    }
    if (!askHintShown) {
      writeLine("Type your answer in the Command box, then press Enter. Esc skips. Ctrl+E opens multiline editor.")
      askHintShown = true
    }
    cmdBuf = ""
    renderCommand()
    screen.render()

    const ans = await new Promise<string>((resolve) => {
      pendingAsk = { resolve, wasBusy }
    })

    pendingAsk = null
    modalOpen = false
    if (wasBusy) setBusy(true)
    return ans
  }

  const runLine = async (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return
    hidePalette()

    setBusy(true)
    setStatus(`Running ${trimmed.split(/\s+/)[0]}`)
    try {
      const r = await handleCliLine({ session, line: trimmed, ask })
      if ((r as any).exit) {
        writeErr(`Exiting (requested by command): ${trimmed}`)
        clearInterval(timer)
        setStatusHook(null)
        console.log = origLog
        console.error = origErr
        screen.destroy()
        process.exit(0)
      }
    } catch (e: any) {
      writeErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      renderCommand()
    }
  }

  const openEditorFromCommandBox = async () => {
    if (editorOpen) return
    const edited = await openMultilineEditor(cmdBuf)
    if (edited === null) {
      renderCommand()
      screen.render()
      return
    }
    cmdBuf = ""
    renderCommand()
    screen.render()
    if (pendingAsk) {
      const r = pendingAsk.resolve
      const wasBusy = pendingAsk.wasBusy
      pendingAsk = null
      modalOpen = false
      if (wasBusy) setBusy(true)
      // Echo the user's answer from the multiline editor.
      writeTagged(`{bold}{cyan-fg}> ${escTags(String(edited ?? "").slice(0, 200) || "(empty)")}{/cyan-fg}{/bold}`)
      r(String(edited ?? ""))
      return
    }
    // Echo the user's command from the multiline editor.
    writeTagged(`{bold}{cyan-fg}> ${escTags(String(edited).slice(0, 200))}{/cyan-fg}{/bold}`)
    await runLine(edited)
  }

  // We handle Enter and Ctrl+E at the screen level to avoid neo-blessed textbox.readInput().
  screen.on("keypress", async (ch: any, key: any) => {
    try {
      if (editorOpen) return

      const inAsk = Boolean(pendingAsk) || modalOpen

      // Output scrolling (always available).
      const name = String(key?.name ?? "")
      if (name === "pageup") {
        try {
          ;(output as any).scroll?.(-10)
          screen.render()
        } catch {
          // ignore
        }
        return
      }
      if (name === "pagedown") {
        try {
          ;(output as any).scroll?.(10)
          screen.render()
        } catch {
          // ignore
        }
        return
      }
      if (key?.shift && (name === "up" || name === "down")) {
        try {
          ;(output as any).scroll?.(name === "up" ? -1 : 1)
          screen.render()
        } catch {
          // ignore
        }
        return
      }

      // Never allow the command palette to steal focus during question answering.
      if (inAsk && !palette.hidden) {
        hidePalette()
      }
      if (!palette.hidden) return

      // Keep focus in the command box.
      try {
        input.focus()
        ;(screen as any).program?.showCursor?.()
      } catch {
        // ignore
      }

      const seq = typeof key?.sequence === "string" ? key.sequence : typeof ch === "string" ? ch : ""

      // Ctrl+P opens command palette.
      if (!inAsk && key?.ctrl && name === "p") {
        showPalette(cmdBuf.trim())
        return
      }

      if (key?.ctrl && (name === "e" || name === "enter" || name === "return")) {
        await openEditorFromCommandBox()
        return
      }

      if (name === "enter" || name === "return") {
        // Paste debounce: if Enter arrives within PASTE_DEBOUNCE_MS of the last
        // character typed, it's likely part of a pasted multi-line block.
        // Append a space to the buffer instead of submitting.
        const now = Date.now()
        if (lastCharTime > 0 && now - lastCharTime < PASTE_DEBOUNCE_MS && cmdBuf.length > 0) {
          cmdBuf += " "
          renderCommand()
          screen.render()
          return
        }

        const trimmed = cmdBuf.trimEnd()
        cmdBuf = ""
        renderCommand()
        screen.render()

        if (pendingAsk) {
          const r = pendingAsk.resolve
          const wasBusy = pendingAsk.wasBusy
          pendingAsk = null
          modalOpen = false
          if (wasBusy) setBusy(true)
          // Echo the user's answer in the output pane.
          writeTagged(`{bold}{cyan-fg}> ${escTags(trimmed || "(empty)")}{/cyan-fg}{/bold}`)
          r(trimmed)
          return
        }

        if (!trimmed.trim()) return
        // Echo the user's command in the output pane.
        writeTagged(`{bold}{cyan-fg}> ${escTags(trimmed)}{/cyan-fg}{/bold}`)
        await runLine(trimmed)
        return
      }

      if (name === "backspace") {
        cmdBuf = cmdBuf.slice(0, -1)
        renderCommand()
        screen.render()
        return
      }

      if (name === "escape") {
        hidePalette()
        return
      }

      if (name === "tab") {
        // Palette open moved to Ctrl+P for reliability on Windows terminals.
        return
      }

      // Ignore control/meta sequences.
      if (key?.ctrl || key?.meta) return

      if (seq) {
        const cleaned = String(seq).replace(/\r/g, "").replace(/\n/g, "")
        if (!cleaned) return
        cmdBuf += cleaned
        lastCharTime = Date.now()
        renderCommand()
        screen.render()
      }
    } catch (e) {
      writeErr(e instanceof Error ? e.stack || e.message : String(e))
    }
  })



  screen.key(["C-c"], () => {
    clearInterval(timer)
    setStatusHook(null)
    console.log = origLog
    console.error = origErr
    screen.destroy()
    process.exit(0)
  })

  screen.key(["escape"], () => {
    if (pendingAsk) {
      const r = pendingAsk.resolve
      const wasBusy = pendingAsk.wasBusy
      pendingAsk = null
      modalOpen = false
      try {
        ;(input as any).setValue?.("")
        input.focus()
        screen.render()
      } catch {
        // ignore
      }
      if (wasBusy) setBusy(true)
      r("")
      return
    }
    if (!palette.hidden) {
      hidePalette()
      input.focus()
      screen.render()
    }
  })

  // Display ASCII art banner before the welcome message.
  try {
    const thisDir = path.dirname(fileURLToPath(import.meta.url))
    // Walk up from kikrab/src/cli/ (or dist/) to the repo root.
    const artPath = path.resolve(thisDir, "..", "..", "..", "kikrab_asciiart.txt")
    if (fs.existsSync(artPath)) {
      const art = fs.readFileSync(artPath, "utf-8")
      for (const line of art.split(/\r?\n/)) {
        writeTagged(`{cyan-fg}${escTags(line)}{/cyan-fg}`)
      }
    }
  } catch {
    // ASCII art is optional — don't fail startup if it's missing.
  }

  writeLine(`KiKrab TUI started (${os.platform()} ${process.version}).`)
  writeLine("Tip: Ctrl+P opens command palette. Enter runs. Ctrl+E opens multiline editor.")
  input.focus()
  renderCommand()
  screen.render()
}
