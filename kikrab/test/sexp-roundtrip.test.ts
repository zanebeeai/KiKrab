import { describe, it, expect } from "vitest"
import path from "node:path"
import { readFileSync } from "node:fs"
import { parseSexp } from "../src/kicad/sexp/parse.js"
import { stringifySexp } from "../src/kicad/sexp/stringify.js"
import type { SexpNode } from "../src/kicad/sexp/types.js"

function toShape(n: SexpNode): unknown {
  if (n.kind === "list") return n.children.map(toShape)
  return [n.kind, n.value]
}

describe("sexp", () => {
  it("parse + stringify + parse roundtrip keeps structure", () => {
    const fixture = path.join(process.cwd(), "kikrab", "examples", "tiny.kicad_sch")
    const txt = readFileSync(fixture, "utf8")
    const a = parseSexp(txt)
    const b = parseSexp(stringifySexp(a.root))
    expect(toShape(b.root)).toEqual(toShape(a.root))
  })
})
