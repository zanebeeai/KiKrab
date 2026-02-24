import { parseSexp } from "../../kikrab/src/kicad/sexp/parse.js"
import { head, isList, type SexpList, type SexpNode } from "../../kikrab/src/kicad/sexp/types.js"

export type PinDef = {
  number: string
  name: string | null
  at: { x: number; y: number; angle: number }
}

export type SymbolDef = {
  name: string
  properties: Record<string, string>
  pins: PinDef[]
}

function walk(root: SexpNode, f: (n: SexpNode) => void) {
  f(root)
  if (!isList(root)) return
  for (const c of root.children) walk(c, f)
}

function listChildrenLists(n: SexpList, h: string) {
  return n.children.filter((c): c is SexpList => c.kind === "list" && head(c) === h)
}

function getStringChild(n: SexpList, idx: number) {
  const c = n.children[idx]
  return c?.kind === "string" ? c.value : null
}

function parseAt(n: SexpList) {
  const at = listChildrenLists(n, "at")[0]
  if (!at) return null
  const x = at.children[1]
  const y = at.children[2]
  const a = at.children[3]
  const nx = x?.kind === "atom" ? Number(x.value) : NaN
  const ny = y?.kind === "atom" ? Number(y.value) : NaN
  const na = a?.kind === "atom" ? Number(a.value) : 0
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(na)) return null
  return { x: nx, y: ny, angle: na }
}

function getPropertyMap(sym: SexpList) {
  const props: Record<string, string> = {}
  for (const p of listChildrenLists(sym, "property")) {
    const name = getStringChild(p, 1)
    const val = getStringChild(p, 2)
    if (!name || val === null) continue
    props[name] = val
  }
  return props
}

function pinDefsFromSymbolPart(part: SexpList): PinDef[] {
  const pins: PinDef[] = []
  walk(part, (n) => {
    if (!isList(n) || head(n) !== "pin") return
    const at = parseAt(n)
    if (!at) return
    const numNode = listChildrenLists(n, "number")[0]
    const number = numNode ? getStringChild(numNode, 1) : null
    if (!number) return
    const nameNode = listChildrenLists(n, "name")[0]
    const name = nameNode ? getStringChild(nameNode, 1) : null
    pins.push({ number, name, at })
  })
  return pins
}

function getExtends(sym: SexpList) {
  const ext = listChildrenLists(sym, "extends")[0]
  if (!ext) return null
  const base = getStringChild(ext, 1)
  return base ?? null
}

export function extractSymbolNodeFromLibText(text: string, symbolName: string): SexpList | null {
  const parsed = parseSexp(text)
  const root = parsed.root
  if (!isList(root) || head(root) !== "kicad_symbol_lib") return null
  const symNodes = root.children.filter((c): c is SexpList => c.kind === "list" && head(c) === "symbol")
  const sym = symNodes.find((s) => getStringChild(s, 1) === symbolName) ?? null
  return sym
}

function propertyName(p: SexpList) {
  if (head(p) !== "property") return null
  const n = getStringChild(p, 1)
  return n ?? null
}

function cloneSexp(n: SexpNode): SexpNode {
  if (n.kind === "atom") return { kind: "atom", value: n.value, raw: n.raw, start: 0, end: 0 }
  if (n.kind === "string") return { kind: "string", value: n.value, raw: n.raw, start: 0, end: 0 }
  if (n.kind === "list") return { kind: "list", children: n.children.map(cloneSexp), start: 0, end: 0 }
  return { kind: "atom", value: "", raw: "", start: 0, end: 0 }
}

function removeExtends(sym: SexpList) {
  sym.children = sym.children.filter((c) => !(isList(c) && head(c) === "extends"))
}

function mergeProperties(base: SexpList, derived: SexpList) {
  const baseProps = listChildrenLists(base, "property")
  const byName = new Map<string, SexpList>()
  for (const p of baseProps) {
    const n = propertyName(p)
    if (n) byName.set(n, p)
  }

  for (const p of listChildrenLists(derived, "property")) {
    const n = propertyName(p)
    if (!n) continue
    const cloned = cloneSexp(p) as SexpList
    const existing = byName.get(n) ?? null
    if (existing) {
      // Replace in-place.
      const idx = base.children.indexOf(existing)
      if (idx >= 0) base.children[idx] = cloned
      byName.set(n, cloned)
    } else {
      base.children.push(cloned)
      byName.set(n, cloned)
    }
  }
}

function symbolExtendsTarget(sym: SexpList) {
  const ext = listChildrenLists(sym, "extends")[0]
  if (!ext) return null
  return getStringChild(ext, 1)
}

function rewriteUnitSymbolPrefixes(root: SexpNode, fromPrefix: string, toPrefix: string) {
  const from = fromPrefix.trim()
  const to = toPrefix.trim()
  if (!from || !to || from === to) return

  walk(root, (n) => {
    if (!isList(n) || head(n) !== "symbol") return
    const nameNode = n.children[1]
    if (nameNode?.kind !== "string") return
    const cur = nameNode.value
    if (!cur.startsWith(from + "_")) return
    const suffix = cur.slice(from.length)
    // Only rewrite unit/variant names like _1_0, _0_1, etc.
    if (!/^_\d+(?:_\d+)+$/.test(suffix)) return
    const next = to + suffix
    nameNode.value = next
    nameNode.raw = next
  })
}

// Returns a fully-expanded symbol node where any (extends "...") has been flattened.
// This is important for schematic lib_symbols caching in KiCad 9, which may not reliably
// resolve inherited symbols from cached definitions.
export function extractFlattenedSymbolNodeFromLibText(text: string, symbolName: string): SexpList | null {
  const parsed = parseSexp(text)
  const root = parsed.root
  if (!isList(root) || head(root) !== "kicad_symbol_lib") return null

  const symNodes = root.children.filter((c): c is SexpList => c.kind === "list" && head(c) === "symbol")
  const byName = new Map<string, SexpList>()
  for (const s of symNodes) {
    const n = getStringChild(s, 1)
    if (!n) continue
    if (!byName.has(n)) byName.set(n, s)
  }

  const seen = new Set<string>()
  const resolve = (name: string): SexpList | null => {
    if (seen.has(name)) return null
    seen.add(name)
    const sym = byName.get(name) ?? null
    if (!sym) return null

    const parentName = symbolExtendsTarget(sym)
    if (!parentName) {
      const out = cloneSexp(sym) as SexpList
      removeExtends(out)
      return out
    }

    const parent = resolve(parentName)
    if (!parent) return null

    // Start from parent (graphics/pins), then override properties from derived.
    const out = parent
    mergeProperties(out, sym)
    removeExtends(out)

    // Ensure symbol name becomes the derived name.
    const n = out.children[1]
    if (n?.kind === "string") {
      n.value = name
      n.raw = name
    }

    // KiCad expects unit/variant sub-symbols to use the derived symbol's prefix.
    // Example: 74HC193 extends 74LS192 but must not keep 74LS192_1_0 in the cached definition.
    rewriteUnitSymbolPrefixes(out, parentName, name)

    return out
  }

  return resolve(symbolName)
}

export function extractSymbolDefFromLibText(text: string, symbolName: string, unit?: number): SymbolDef | null {
  const parsed = parseSexp(text)
  const root = parsed.root
  if (!isList(root) || head(root) !== "kicad_symbol_lib") return null

  const symNodes = root.children.filter((c): c is SexpList => c.kind === "list" && head(c) === "symbol")
  const byName = new Map<string, SexpList>()
  for (const s of symNodes) {
    const n = getStringChild(s, 1)
    if (!n) continue
    if (!byName.has(n)) byName.set(n, s)
  }

  const u = unit ?? 1
  const seen = new Set<string>()

  const extract = (name: string): SymbolDef | null => {
    if (seen.has(name)) return null
    seen.add(name)
    const sym = byName.get(name) ?? null
    if (!sym) return null

    const baseName = getExtends(sym)
    const base = baseName ? extract(baseName) : null

    const props = { ...(base?.properties ?? {}), ...getPropertyMap(sym) }

    const parts = listChildrenLists(sym, "symbol")
    const wantPrefix = name + "_" + String(u) + "_"
    const part = parts.find((p) => {
      const n = getStringChild(p, 1)
      return n ? n.startsWith(wantPrefix) : false
    })

    // Many KiCad library symbols use sub-symbol parts under (symbol ... (symbol "NAME_unit_variant" ...)).
    // Some symbols define pins directly on the top-level symbol.
    const chosen = part ?? parts[0] ?? sym
    const ownPins = pinDefsFromSymbolPart(chosen)
    const pins = ownPins.length ? ownPins : base?.pins ?? []

    return { name, properties: props, pins }
  }

  return extract(symbolName)
}
