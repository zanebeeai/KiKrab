import fs from "node:fs/promises"
import path from "node:path"

export async function pathExists(p: string) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export async function ensureDir(p: string) {
  try {
    await fs.mkdir(p, { recursive: true })
  } catch (err) {
    const e = err as NodeJS.ErrnoException
    // Bun currently throws EEXIST for mkdir({ recursive: true }) when the
    // directory already exists. Treat that case as success.
    if (e.code === "EEXIST") {
      try {
        const st = await fs.lstat(p)
        if (st.isDirectory()) return
      } catch {
        // Fall through and rethrow original error.
      }
    }
    throw err
  }
}

export async function readText(p: string) {
  return await fs.readFile(p, "utf8")
}

export async function writeText(p: string, text: string) {
  await ensureDir(path.dirname(p))
  await fs.writeFile(p, text, "utf8")
}

export async function copyFile(src: string, dst: string) {
  await ensureDir(path.dirname(dst))
  await fs.copyFile(src, dst)
}

export async function listDir(p: string) {
  return await fs.readdir(p)
}

export async function statSafe(p: string) {
  try {
    return await fs.stat(p)
  } catch {
    return null
  }
}
