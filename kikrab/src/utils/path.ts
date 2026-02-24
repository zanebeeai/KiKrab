import path from "node:path"

export function toPosix(p: string) {
  return p.split(path.sep).join("/")
}

export function fromPosix(p: string) {
  return p.split("/").join(path.sep)
}

export function sanitizeRelForFilename(rel: string) {
  return rel.replaceAll("/", "__").replaceAll("\\", "__")
}
