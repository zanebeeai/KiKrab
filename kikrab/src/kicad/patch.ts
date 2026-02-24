export type TextEdit = {
  start: number
  end: number
  text: string
}

export function applyEdits(input: string, edits: TextEdit[]) {
  const sorted = edits.slice().sort((a, b) => b.start - a.start)
  let out = input
  for (const e of sorted) {
    if (e.start < 0 || e.end < e.start || e.end > out.length) throw new Error("invalid edit range")
    out = out.slice(0, e.start) + e.text + out.slice(e.end)
  }
  return out
}
