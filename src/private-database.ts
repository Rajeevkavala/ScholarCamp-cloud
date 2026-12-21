import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Area and filename are fixed by each adapter, never taken from form inputs.
export function privateDatabase(directory: string, area: string, filename: string) {
  const folder = join(directory, area);
  const file = join(folder, filename);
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
