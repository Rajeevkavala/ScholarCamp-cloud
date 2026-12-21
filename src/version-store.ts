import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { privateDatabase } from "./private-database.ts";
import type { Draft } from "./draft.ts";

export type VersionInfo = {
  id: string; revision: number; base: string | null; restored: string | null; created: string;
};
export type Version = VersionInfo & { draft: Draft };
export interface VersionStore {
  list(owner: string): VersionInfo[];
  read(owner: string, id: string): Version | undefined;
  append(owner: string, base: string | null, change: { draft: Draft } | { restore: string }): boolean;
}

export function localVersions(directory = ".scholarcamp-demo"): VersionStore {
  function run<T>(operation: (db: DatabaseSync) => T): T {
    const db = privateDatabase(directory, "versions", "history.sqlite");
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS versions (
        owner TEXT NOT NULL, id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL,
        base TEXT, restored TEXT, created TEXT NOT NULL, draft TEXT NOT NULL,
        PRIMARY KEY (owner, revision)
      ) STRICT`);
      return operation(db);
    } finally {
      db.close();
    }
  }

  return {
    list(owner) {
      return run(db => db.prepare(`SELECT id, revision, base, restored, created FROM versions
        WHERE owner = ? ORDER BY revision DESC`).all(owner) as VersionInfo[]);
    },
    read(owner, id) {
      return run(db => {
        const row = db.prepare(`SELECT id, revision, base, restored, created, draft FROM versions
          WHERE owner = ? AND id = ?`).get(owner, id);
        if (!row) return;
        return { ...row, draft: JSON.parse(String(row.draft)) } as Version;
      });
    },
    append(owner, base, change) {
      // Select the source and compare the current head in the same insert.
      // A restore copies the stored snapshot, never client-provided content.
      const restored = "restore" in change ? change.restore : null;
      const payload = "draft" in change ? JSON.stringify(change.draft) : null;
      return run(db => db.prepare(`INSERT INTO versions (owner, id, revision, base, restored, created, draft)
        SELECT $owner, $id, COALESCE(head.revision, 0) + 1, $base, $restored, $created,
          CASE WHEN $restored IS NULL THEN $payload ELSE old.draft END
        FROM (SELECT 1) AS seed
        LEFT JOIN versions head ON head.owner = $owner AND head.revision =
          (SELECT MAX(revision) FROM versions WHERE owner = $owner)
        LEFT JOIN versions old ON old.owner = $owner AND old.id = $restored
        WHERE head.id IS $base AND ($restored IS NULL OR old.revision < head.revision)`)
        .run({ owner, id: randomUUID(), base, restored, created: new Date().toISOString(), payload }).changes === 1);
    },
  };
}
