import { createTwoFilesPatch } from "diff"

export function unifiedDiff(opts: { file: string; before: string; after: string }) {
  return createTwoFilesPatch(opts.file, opts.file, opts.before, opts.after, "before", "after", {
    context: 3,
  })
}
