import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ENV } from "./_core/env";

export const UPLOADS_URL_PREFIX = "/uploads/";

function uploadsRoot(): string {
  return path.resolve(ENV.uploadsDir);
}

/** Resolves a storage key to an absolute path inside the uploads directory, or throws. */
export function resolveStoragePath(key: string): string {
  const root = uploadsRoot();
  // Keys written by earlier versions were absolute paths.
  const resolved = path.isAbsolute(key) ? path.resolve(key) : path.resolve(root, key);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Storage key resolves outside the uploads directory");
  }
  return resolved;
}

/** Makes a user-supplied file name safe to embed in a storage key. */
export function sanitizeFileName(name: string): string {
  const base = path.basename(name).normalize("NFKD");
  const ext = path.extname(base).toLowerCase().replace(/[^a-z0-9.]/g, "");
  const stem = base
    .slice(0, base.length - path.extname(base).length)
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${stem || "file"}${ext}`;
}

/**
 * Stores bytes under `<uploads>/<dir>/<random>-<name>` and returns its key (relative path)
 * and URL. `dir` must start with the owner's user id: the file route uses it to check access.
 */
export async function storagePut(
  dir: string,
  fileName: string,
  data: Buffer
): Promise<{ key: string; url: string }> {
  const key = path.posix.join(dir, `${randomUUID().slice(0, 8)}-${sanitizeFileName(fileName)}`);
  const filePath = resolveStoragePath(key);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, data);
  return { key, url: `${UPLOADS_URL_PREFIX}${key}` };
}

export async function storageReadBuffer(key: string): Promise<Buffer> {
  return fs.readFile(resolveStoragePath(key));
}

export async function storageDelete(keys: string[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await fs.rm(resolveStoragePath(key), { force: true });
      } catch (error) {
        console.warn(`[Storage] Could not delete ${key}:`, error);
      }
    })
  );
}
