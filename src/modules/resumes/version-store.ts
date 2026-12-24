import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { privateDatabase } from "../../core/database/private-database.ts";
import type { Draft } from "./draft.ts";
import type { Tailoring } from "../tailoring/tailoring.ts";

export type VersionInfo = {
  id: string; revision: number; base: string | null; restored: string | null; created: string;
  tailoredFrom?: number | null;
  tailoredJob?: string | null;
  tailoredListing?: string | null;
};
export type Version = VersionInfo & { draft: Draft; tailoring?: Tailoring };
export interface VersionStore {
  list(owner: string): VersionInfo[];
  read(owner: string, id: string): Version | undefined;
  append(owner: string, base: string | null, change: { draft: Draft } | { restore: string }): boolean;
  appendVariant(owner: string, head: string, draft: Draft, tailoring: Tailoring): string | undefined;
}

export function localVersions(directory = ".scholarcamp-demo"): VersionStore {
  function run<T>(operation: (db: DatabaseSync) => T): T {
    const db = privateDatabase(directory, "versions", "history.sqlite");
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS versions (
        owner TEXT NOT NULL, id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL,
        base TEXT, restored TEXT, created TEXT NOT NULL, draft TEXT NOT NULL,
        PRIMARY KEY (owner, revision)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS tailoring (
        owner TEXT NOT NULL, version TEXT NOT NULL, metadata TEXT NOT NULL,
        PRIMARY KEY (owner, version), FOREIGN KEY(version) REFERENCES versions(id)
      ) STRICT`);
      return operation(db);
    } finally {
      db.close();
    }
  }

  return {
    list(owner) {
      return run(db => db.prepare(`SELECT id, revision, base, restored, created,
          json_extract(t.metadata, '$.sourceRevision') AS tailoredFrom,
          json_extract(t.metadata, '$.job') AS tailoredJob,
          json_extract(t.metadata, '$.listing') AS tailoredListing
        FROM versions v LEFT JOIN tailoring t ON t.version = v.id AND t.owner = v.owner
        WHERE v.owner = ? ORDER BY revision DESC`).all(owner) as VersionInfo[]);
    },
    read(owner, id) {
      return run(db => {
        const row = db.prepare(`SELECT id, revision, base, restored, created, draft FROM versions
          WHERE owner = ? AND id = ?`).get(owner, id);
        if (!row) return;
        const variant = db.prepare("SELECT metadata FROM tailoring WHERE owner = ? AND version = ?").get(owner, id);
        return { ...row, draft: JSON.parse(String(row.draft)),
          ...(variant && { tailoring: JSON.parse(String(variant.metadata)) }) } as Version;
      });
    },
    appendVariant(owner, head, draft, tailoring) {
      // The selected source may be older than the history head. Pin both and
      // commit the new snapshot and provenance together or neither.
      return run(db => {
        const id = randomUUID();
        db.exec("BEGIN IMMEDIATE");
        try {
          const result = db.prepare(`INSERT INTO versions (owner, id, revision, base, created, draft)
            SELECT owner, ?, revision + 1, id, ?, ? FROM versions
            WHERE owner = ? AND id = ? AND revision = (SELECT MAX(revision) FROM versions WHERE owner = ?)
              AND EXISTS (SELECT 1 FROM versions WHERE owner = ? AND id = ? AND revision = ?)`)
            .run(id, new Date().toISOString(), JSON.stringify(draft), owner, head, owner,
              owner, tailoring.source, tailoring.sourceRevision);
          if (!result.changes) {
            db.exec("ROLLBACK");
            return;
          }
          db.prepare("INSERT INTO tailoring (owner, version, metadata) VALUES (?, ?, ?)")
            .run(owner, id, JSON.stringify(tailoring));
          db.exec("COMMIT");
          return id;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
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
