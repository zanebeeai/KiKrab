import { tokenize, type Token } from "./tokenize.js"
import type { SexpNode, SexpAtom, SexpList } from "./types.js"

export type ParseResult = {
  root: SexpNode
  tokens: Token[]
}

export function parseSexp(input: string): ParseResult {
  const tokens = tokenize(input)
  let i = 0

  const parseNode = (): SexpNode => {
    const t = tokens[i]
    if (!t) throw new Error("unexpected end")
    if (t.type === "lparen") {
      const start = t.start
      i++
      const children: SexpNode[] = []
      for (;;) {
        const nt = tokens[i]
        if (!nt) throw new Error("missing )")
        if (nt.type === "rparen") {
          const end = nt.end
          i++
          const node: SexpList = { kind: "list", children, start, end }
          return node
        }
        children.push(parseNode())
      }
    }

    if (t.type === "rparen") throw new Error("unexpected )")
    i++
    const atom: SexpAtom = {
      kind: t.type === "string" ? "string" : "atom",
      value: t.value,
      raw: t.raw,
      start: t.start,
      end: t.end,
    }
    return atom
  }

  const root = parseNode()
  if (i !== tokens.length) {
    const extra = tokens[i]!
    throw new Error(`unexpected token at ${extra.start}`)
  }
  return { root, tokens }
}
