import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { digest } from "../jobs/job.ts";
import { attemptKey, type Outcome, type Practice, type PracticeEvent } from "./practice.ts";
import type { SavedPreview } from "./preview-store.ts";

export interface PracticeStore {
  outcome(owner: string, job: string, saved: SavedPreview): Outcome | undefined;
  confirm(owner: string, saved: SavedPreview, snapshot: Practice, expires: number): "check" | "conflict";
  events(owner: string): PracticeEvent[];
}

export function preparePractice(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS practice_attempts (
      owner TEXT NOT NULL, attempt TEXT NOT NULL, draft TEXT NOT NULL UNIQUE,
      fingerprint TEXT NOT NULL, PRIMARY KEY(owner,attempt),
      FOREIGN KEY(draft) REFERENCES local_previews(id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS practice_receipts (
      owner TEXT NOT NULL, attempt TEXT NOT NULL, receipt TEXT NOT NULL UNIQUE,
      snapshot TEXT NOT NULL, PRIMARY KEY(owner,attempt),
      FOREIGN KEY(owner,attempt) REFERENCES practice_attempts(owner,attempt)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS practice_events (
      owner TEXT NOT NULL, attempt TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind = 'local-practice'), PRIMARY KEY(owner,attempt),
      FOREIGN KEY(owner,attempt) REFERENCES practice_receipts(owner,attempt)
    ) STRICT`);
}

// A reservation survives interruption. Only its creator can try the paired
// inserts. Other callers reconcile by reading, even if no result is visible.
function record(db: DatabaseSync, owner: string, saved: SavedPreview, review: Practice,
  directory: string, now: () => number, expires: number): "check" | "conflict" {
  const { job, draft, edit, answers } = review;
  const key = attemptKey(owner, job, draft, edit);
  const fingerprint = digest(review);
  const claim = db.prepare(`INSERT INTO practice_attempts (owner,attempt,draft,fingerprint)
      SELECT owner, ?, id, ? FROM local_previews
      WHERE owner = ? AND job = ? AND id = ? AND edit = ? AND data = ?
      ON CONFLICT DO NOTHING`)
    .run(key, fingerprint, owner, job, draft, edit, JSON.stringify(saved.data));
  if (!claim.changes) {
    const previous = db.prepare("SELECT fingerprint FROM practice_attempts WHERE owner = ? AND attempt = ?")
      .get(owner, key);
    return previous?.fingerprint === fingerprint ? "check" : "conflict";
  }

  try {
    // Profile revisions can advance in another process. Lock the local profile
    // alongside the job database for the final revision check. Versions and
    // opportunity snapshots are immutable. A reservation locks the draft.
    db.prepare("ATTACH DATABASE ? AS profiles").run(join(directory, "profiles.sqlite"));
    db.exec("BEGIN IMMEDIATE");
    const profile = db.prepare(`SELECT MAX(revision) AS revision FROM profiles.manual_profiles
      WHERE owner = ? AND confirmed = 1`).get(owner);
    if (profile?.revision !== answers.profile || expires <= now()) {
      db.prepare("DELETE FROM practice_attempts WHERE owner = ? AND attempt = ?").run(owner, key);
      db.exec("COMMIT");
      return "conflict";
    }
    const receipt = db.prepare(`INSERT INTO practice_receipts (owner,attempt,receipt,snapshot) VALUES (?,?,?,?)`)
      .run(owner, key, randomUUID(), JSON.stringify(review));
    const event = db.prepare(`INSERT INTO practice_events (owner,attempt,kind) VALUES (?,?,'local-practice')`)
      .run(owner, key);
    if (receipt.changes !== 1 || event.changes !== 1) throw new Error("Incomplete practice result");
    db.exec("COMMIT");
  } catch {
    // An interrupted write never authorizes a second try. A fresh connection
    // will check for both records. A missing pair remains pending review.
    if (db.isTransaction) db.exec("ROLLBACK");
  }
  return "check";
}

export function localPractice(access: <T>(fn: (db: DatabaseSync) => T) => T,
  directory: string, now: () => number): PracticeStore {
  return {
    outcome: (owner, job, saved) => access(db => {
      const row = db.prepare(`SELECT a.fingerprint, r.receipt, r.snapshot, e.kind FROM practice_attempts a
          LEFT JOIN practice_receipts r USING(owner,attempt)
          LEFT JOIN practice_events e USING(owner,attempt)
          WHERE a.owner = ? AND a.attempt = ?`)
        .get(owner, attemptKey(owner, job, saved.id, saved.edit));
      if (!row) return;
      if (row.receipt && row.kind) {
        const snapshot: Practice = JSON.parse(String(row.snapshot));
        if (digest(snapshot) === row.fingerprint) {
          return { state: "confirmed", receipt: String(row.receipt), snapshot };
        }
      }
      return { state: "pending" };
    }),
    confirm: (owner, saved, review, expires) =>
      access(db => record(db, owner, saved, review, directory, now, expires)),
    events: owner => access(db => db.prepare(`SELECT r.receipt, json_extract(r.snapshot,'$.job') AS job,
        json_extract(r.snapshot,'$.draft') AS draft, json_extract(r.snapshot,'$.answers.role') AS role,
        json_extract(r.snapshot,'$.answers.document.revision') AS revision
      FROM practice_events e JOIN practice_receipts r USING(owner,attempt)
      WHERE e.owner = ? ORDER BY e.rowid DESC`).all(owner) as PracticeEvent[]),
  };
}
