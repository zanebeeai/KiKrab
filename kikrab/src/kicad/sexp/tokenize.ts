export type Token =
  | { type: "lparen"; start: number; end: number; raw: string }
  | { type: "rparen"; start: number; end: number; raw: string }
  | { type: "string"; start: number; end: number; raw: string; value: string }
  | { type: "atom"; start: number; end: number; raw: string; value: string }

function isWs(c: string) {
  return c === " " || c === "\t" || c === "\n" || c === "\r"
}

export function tokenize(input: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < input.length) {
    const c = input[i]!
    if (isWs(c)) {
      i++
      continue
    }
    if (c === "(") {
      out.push({ type: "lparen", start: i, end: i + 1, raw: "(" })
      i++
      continue
    }
    if (c === ")") {
      out.push({ type: "rparen", start: i, end: i + 1, raw: ")" })
      i++
      continue
    }
    if (c === '"') {
      const start = i
      i++
      let val = ""
      for (;;) {
        if (i >= input.length) throw new Error("unterminated string")
        const cc = input[i]!
        if (cc === '"') {
          i++
          const raw = input.slice(start, i)
          out.push({ type: "string", start, end: i, raw, value: val })
          break
        }
        if (cc === "\\") {
          i++
          if (i >= input.length) throw new Error("unterminated escape")
          const esc = input[i]!
          if (esc === '"' || esc === "\\") {
            val += esc
            i++
            continue
          }
          if (esc === "n") {
            val += "\n"
            i++
            continue
          }
          if (esc === "r") {
            val += "\r"
            i++
            continue
          }
          if (esc === "t") {
            val += "\t"
            i++
            continue
          }
          // unknown escape: keep literal char
          val += esc
          i++
          continue
        }
        val += cc
        i++
      }
      continue
    }

    const start = i
    while (i < input.length) {
      const cc = input[i]!
      if (isWs(cc) || cc === "(" || cc === ")") break
      i++
    }
    const raw = input.slice(start, i)
    out.push({ type: "atom", start, end: i, raw, value: raw })
  }
  return out
}
