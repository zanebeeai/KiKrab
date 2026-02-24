export function quoteString(value: string) {
  const escaped = value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', "\\\"")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t")
  return `"${escaped}"`
}
