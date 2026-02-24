import { beforeEach, describe, expect, it, vi } from "vitest"

type MockFs = {
  mkdir: ReturnType<typeof vi.fn>
  lstat: ReturnType<typeof vi.fn>
}

async function loadEnsureDirWith(mockFs: MockFs) {
  vi.resetModules()
  vi.doMock("node:fs/promises", () => ({
    default: {
      mkdir: mockFs.mkdir,
      lstat: mockFs.lstat,
      access: vi.fn(),
      readFile: vi.fn(),
      writeFile: vi.fn(),
      copyFile: vi.fn(),
      readdir: vi.fn(),
      stat: vi.fn(),
    },
  }))
  return await import("../src/utils/fs.js")
}

describe("ensureDir", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
  })

  it("treats EEXIST as success when target is already a directory", async () => {
    const e = Object.assign(new Error("file already exists"), { code: "EEXIST" })
    const mkdir = vi.fn().mockRejectedValue(e)
    const lstat = vi.fn().mockResolvedValue({ isDirectory: () => true })
    const { ensureDir } = await loadEnsureDirWith({ mkdir, lstat })

    await expect(ensureDir("C:/tmp/.kikrab/backups")).resolves.toBeUndefined()
    expect(mkdir).toHaveBeenCalledWith("C:/tmp/.kikrab/backups", { recursive: true })
    expect(lstat).toHaveBeenCalledWith("C:/tmp/.kikrab/backups")
  })

  it("rethrows EEXIST when target is not a directory", async () => {
    const e = Object.assign(new Error("file already exists"), { code: "EEXIST" })
    const mkdir = vi.fn().mockRejectedValue(e)
    const lstat = vi.fn().mockResolvedValue({ isDirectory: () => false })
    const { ensureDir } = await loadEnsureDirWith({ mkdir, lstat })

    await expect(ensureDir("C:/tmp/not-a-dir")).rejects.toBe(e)
    expect(lstat).toHaveBeenCalledWith("C:/tmp/not-a-dir")
  })
})
