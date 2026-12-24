import { requirePrivate } from "./windows-access.ts";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Area and filename are fixed by each adapter, never taken from form inputs.
export function privateDatabase(directory: string, area: string, filename: string) {
  const folder = join(directory, area);
  const file = join(folder, filename);
  if (process.platform === "win32") {
    const created = mkdirSync(directory, { recursive: true });
    requirePrivate(directory, created !== undefined);
    if (area) {
      mkdirSync(folder, { recursive: true });
      requirePrivate(folder, false);
    }
    if (!lstatSync(folder).isDirectory()) throw new Error("Private directory required");
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (entry && !entry.isFile()) throw new Error("Private file required");
    if (!entry) {
      try {
        closeSync(openSync(file, "wx"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    requirePrivate(file, false);
    return new DatabaseSync(file);
  }
  mkdirSync(folder, { mode: 0o700, recursive: true });
  const info = lstatSync(folder);
  if (!info.isDirectory() || (info.mode & 0o077)) throw new Error("Private directory required");
  const fd = openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077)) throw new Error("Private storage required");
  } finally {
    closeSync(fd);
  }
  return new DatabaseSync(file);
}
