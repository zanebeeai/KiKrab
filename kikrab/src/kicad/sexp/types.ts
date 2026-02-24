export type SexpAtom = {
  kind: "atom" | "string"
  value: string
  raw: string
  start: number
  end: number
}

export type SexpList = {
  kind: "list"
  children: SexpNode[]
  start: number
  end: number
}

export type SexpNode = SexpAtom | SexpList

export function isList(n: SexpNode): n is SexpList {
  return n.kind === "list"
}

export function isAtom(n: SexpNode): n is SexpAtom {
  return n.kind === "atom" || n.kind === "string"
}

export function head(n: SexpNode): string | null {
  if (n.kind !== "list") return null
  const h = n.children[0]
  if (!h) return null
  if (h.kind === "atom") return h.value
  return null
}
