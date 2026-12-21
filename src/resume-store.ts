import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const maxBytes = 4 * 1024 * 1024;
export const mediaTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export type Format = keyof typeof mediaTypes;
export type Resume = {
  id: string; name: string; format: Format; size: number; created: string; status: "pending";
};
export interface ResumeStore {
  list(owner: string): Resume[];
  save(owner: string, name: string, format: Format, bytes: Buffer): string;
  download(owner: string, id: string): { format: Format; bytes: Uint8Array } | undefined;
}

export function localResumes(directory = ".scholarcamp-demo"): ResumeStore {
  const folder = join(directory, "intake");
  const file = join(folder, "resumes.sqlite");

  function withDatabase<T>(operation: (db: DatabaseSync) => T): T {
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
    const db = new DatabaseSync(file);
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS resumes (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
        format TEXT NOT NULL CHECK(format IN ('pdf','docx')), created TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', original BLOB NOT NULL,
        size INTEGER NOT NULL CHECK(size = length(original) AND size BETWEEN 1 AND ${maxBytes})
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resumes_by_owner ON resumes(owner, created DESC)`);
      return operation(db);
    } finally {
      db.close();
    }
  }

  return {
    list(owner) {
      return withDatabase(db => db.prepare(`SELECT id, name, format, created, status, size
        FROM resumes WHERE owner = ? ORDER BY created DESC, id`).all(owner) as Resume[]);
    },
    save(owner, name, format, bytes) {
      const id = randomUUID();
      // One atomic insert owns both metadata and bytes. No staging files to clean up.
      withDatabase(db => db.prepare(`INSERT INTO resumes
        (id, owner, name, format, created, original, size) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, owner, name, format, new Date().toISOString(), bytes, bytes.byteLength));
      return id;
    },
    download(owner, id) {
      return withDatabase(db => db.prepare(`SELECT format, original AS bytes FROM resumes
        WHERE owner = ? AND id = ?`).get(owner, id) as ReturnType<ResumeStore["download"]>);
    },
  };
}
