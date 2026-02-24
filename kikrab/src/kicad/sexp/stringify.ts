import type { SexpNode } from "./types.js"
import { quoteString } from "./format.js"

export function stringifySexp(n: SexpNode): string {
  if (n.kind === "atom") return n.value
  if (n.kind === "string") return quoteString(n.value)
  if (n.kind === "list") return `(${n.children.map(stringifySexp).join(" ")})`
  return ""
}
