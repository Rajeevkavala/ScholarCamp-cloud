import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Row } from "../applications/application.ts";
import { matches, type Content } from "./letter.ts";

export type Entry = {
  id: string; number: number; version: string; revision: number; attempt: string;
  attemptNumber: number | null; created: string; restored: number | null;
};
export type Letter = Entry & Content;
type Link = { letter: string; sequence: number };
export interface LetterStore {
  list(owner: string, job: string): Entry[];
  read(owner: string, job: string, id: string): Letter | undefined;
  append(owner: string, content: Content | Letter, base: string, target?: Row): string | undefined;
  link(owner: string, attempt: string): Link | undefined;
  approve(owner: string, target: Row, letter: Letter, sequence: number): boolean;
}

export function localLetters(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): LetterStore {
  function access<T>(operation: (db: DatabaseSync) => T, write = false) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS letters (
          owner TEXT NOT NULL, job TEXT NOT NULL, version TEXT NOT NULL, attempt TEXT NOT NULL,
          id TEXT NOT NULL, number INTEGER NOT NULL, created TEXT NOT NULL, restored INTEGER, content TEXT NOT NULL,
          PRIMARY KEY(owner, id), UNIQUE(owner, job, version, attempt, number)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS letter_approvals (
          owner TEXT NOT NULL, attempt TEXT NOT NULL, sequence INTEGER NOT NULL,
          letter TEXT NOT NULL, revision INTEGER NOT NULL, approved TEXT NOT NULL,
          PRIMARY KEY(owner, attempt, sequence), FOREIGN KEY(owner, letter) REFERENCES letters(owner, id),
          FOREIGN KEY(owner, attempt) REFERENCES applications(owner, id)
        ) STRICT`);
      if (!write) return operation(db);
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = operation(db);
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
  }

  // Check the server-resolved attempt again under the same writer lock.
  function current(db: DatabaseSync, owner: string, row: Row, content: Content) {
    const s = content.sources;
    return (!s.attempt || s.attempt.id === row.id) && matches(row, s.job, s.listing, s.version) &&
      !!db.prepare(`SELECT 1 FROM applications WHERE owner = ? AND id = ? AND job_id = ?
        AND revision = ? AND active = 1`).get(owner, row.id, s.job, row.revision);
  }
  function link(db: DatabaseSync, owner: string, attempt: string) {
    return db.prepare(`SELECT letter, sequence FROM letter_approvals WHERE owner = ?
      AND attempt = ? ORDER BY sequence DESC LIMIT 1`).get(owner, attempt) as Link | undefined;
  }
  const fields = `id, number, version, attempt, created, restored, json_extract(content, '$.sources.revision') AS revision,
    json_extract(content, '$.sources.attempt.number') AS attemptNumber`;
  return {
    list: (owner, job) => access(db => db.prepare(`SELECT ${fields} FROM letters
      WHERE owner = ? AND job = ? ORDER BY rowid DESC`).all(owner, job) as Entry[]),
    read: (owner, job, id) => access(db => {
      const row = db.prepare(`SELECT ${fields}, content FROM letters WHERE owner = ? AND job = ? AND id = ?`)
        .get(owner, job, id);
      if (!row) return;
      const { content, ...entry } = row;
      return { ...entry, ...JSON.parse(String(content)) };
    }),
    append: (owner, content, base, target) => access(db => {
      const { job, version, attempt } = content.sources;
      const key = [owner, job, version, attempt?.id ?? ""];
      if ((attempt && !target) || (target && !current(db, owner, target, content))) return;
      const head = db.prepare(`SELECT number, id FROM letters WHERE owner = ? AND job = ? AND version = ?
        AND attempt = ? ORDER BY number DESC LIMIT 1`).get(...key);
      if ((head?.id ?? "") !== base) return;
      // Restore the immutable payload, including its original evidence and attempt snapshot.
      const restore = "number" in content ? content : undefined;
      const payload = restore ? db.prepare(`SELECT content FROM letters WHERE owner = ? AND job = ? AND version = ?
        AND attempt = ? AND id = ? AND number = ? AND number < ?`)
        .get(...key, restore.id, restore.number, Number(head?.number ?? 0))?.content : JSON.stringify(content);
      if (typeof payload !== "string") return;
      const id = randomUUID();
      db.prepare(`INSERT INTO letters (owner,job,version,attempt,id,number,created,restored,content)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(...key, id, Number(head?.number ?? 0) + 1, new Date(now()).toISOString(),
        restore?.number ?? null, payload);
      return id;
    }, true),
    link: (owner, attempt) => access(db => link(db, owner, attempt)),
    approve: (owner, target, letter, sequence) => access(db => {
      if (!current(db, owner, target, letter)) return false;
      const prior = link(db, owner, target.id);
      if (prior?.letter === letter.id) return true;
      if ((prior?.sequence ?? 0) !== sequence) return false;
      db.prepare(`INSERT INTO letter_approvals (owner,attempt,sequence,letter,revision,approved)
        VALUES (?,?,?,?,?,?)`).run(owner, target.id, sequence + 1, letter.id, target.revision, new Date(now()).toISOString());
      return true;
    }, true),
  };
}
