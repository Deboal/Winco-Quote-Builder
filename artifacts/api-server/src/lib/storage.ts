import { mkdirSync } from "node:fs";
import path from "node:path";

export const STORAGE_DIR =
  process.env.STORAGE_DIR ?? path.resolve(process.cwd(), "storage");
export const DOCS_DIR = path.join(STORAGE_DIR, "documents");
export const LOGO_DIR = path.join(STORAGE_DIR, "logos");

export function ensureStorage(): void {
  for (const dir of [STORAGE_DIR, DOCS_DIR, LOGO_DIR]) {
    mkdirSync(dir, { recursive: true });
  }
}
