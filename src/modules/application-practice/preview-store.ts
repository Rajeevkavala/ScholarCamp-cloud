import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Preview } from "./preview.ts";
import { localPractice, preparePractice, type PracticeStore } from "./practice-store.ts";

export type SavedPreview = { id: string; edit: number; data: Preview };
export interface PreviewStore extends PracticeStore {
  read(owner: string, job: string): SavedPreview | undefined;
  save(owner: string, job: string, prior: SavedPreview | undefined, data: Preview): string | undefined;
  cancel(owner: string, job: string, prior: SavedPreview): boolean;
}

// Compare ID and edit even after a cancellation and re-creation. A pending
// or confirmed practice attempt freezes this draft across all local servers.
const editable = `owner = ? AND job = ? AND id = ? AND edit = ?
  AND NOT EXISTS (SELECT 1 FROM practice_attempts WHERE draft = local_previews.id)`;

export function localPreviews(run: <T>(fn: (db: DatabaseSync) => T) => T,
  directory: string, now: () => number): PreviewStore {
  function access<T>(operation: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS local_previews (
        owner TEXT NOT NULL, job TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
        edit INTEGER NOT NULL CHECK(edit > 0), data TEXT NOT NULL,
        PRIMARY KEY(owner,job)
      ) STRICT`);
      preparePractice(db);
      return operation(db);
    });
  }
  return {
    ...localPractice(access, directory, now),
    read: (owner, job) => access(db => {
      const row = db.prepare("SELECT id, edit, data FROM local_previews WHERE owner = ? AND job = ?").get(owner, job);
      return row && { id: String(row.id), edit: Number(row.edit), data: JSON.parse(String(row.data)) };
    }),
    save: (owner, job, prior, data) => access(db => {
      const id = prior?.id ?? randomUUID();
      const payload = JSON.stringify(data);
      const result = prior
        ? db.prepare(`UPDATE local_previews SET edit = edit + 1, data = ? WHERE ${editable}`)
            .run(payload, owner, job, id, prior.edit)
        : db.prepare(`INSERT INTO local_previews (owner,job,id,edit,data)
            VALUES (?,?,?,1,?) ON CONFLICT(owner,job) DO NOTHING`).run(owner, job, id, payload);
      return result.changes ? id : undefined;
    }),
    cancel: (owner, job, prior) => access(db =>
      db.prepare(`DELETE FROM local_previews WHERE ${editable}`)
        .run(owner, job, prior.id, prior.edit).changes === 1),
  };
}
