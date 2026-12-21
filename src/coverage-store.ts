import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Groups, Source, Terms } from "./coverage.ts";

export type ReviewInput = { source: Source; terms: Terms; groups: Groups; rubric: string };
export type JobReview = ReviewInput & { id: string; revision: number };
export interface CoverageStore {
  review(owner: string, job: string, id?: string): JobReview | undefined;
  confirm(owner: string, job: string, base: string, input: ReviewInput): string | undefined;
}

// A correction appends a snapshot. It never updates the original job or evidence.
export function localCoverage(run: <T>(fn: (db: DatabaseSync) => T) => T): CoverageStore {
  function lookup(db: DatabaseSync, owner: string, job: string, id?: string) {
    db.exec(`CREATE TABLE IF NOT EXISTS job_reviews (
      owner TEXT NOT NULL, job_id TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
      revision INTEGER NOT NULL, snapshot TEXT NOT NULL,
      PRIMARY KEY(owner, job_id, revision)
    ) STRICT`);
    return db.prepare(`SELECT id, revision, snapshot FROM job_reviews
      WHERE owner = ? AND job_id = ? AND (? IS NULL OR id = ?) ORDER BY revision DESC LIMIT 1`)
      .get(owner, job, id ?? null, id ?? null);
  }
  return {
    review(owner, job, id) {
      return run(db => {
        const row = lookup(db, owner, job, id);
        if (!row) return;
        return { ...JSON.parse(String(row.snapshot)), id: String(row.id), revision: Number(row.revision) };
      });
    },
    confirm(owner, job, base, input) {
      return run(db => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const head = lookup(db, owner, job);
          const snapshot = JSON.stringify(input);
          if (base !== (head?.id ?? "") && head?.snapshot !== snapshot) {
            db.exec("ROLLBACK");
            return;
          }
          const id = head?.snapshot === snapshot ? String(head.id) : randomUUID();
          if (head?.snapshot !== snapshot) {
            db.prepare(`INSERT INTO job_reviews (owner, job_id, id, revision, snapshot)
              VALUES (?, ?, ?, ?, ?)`).run(owner, job, id, Number(head?.revision ?? 0) + 1, snapshot);
          }
          db.exec("COMMIT");
          return id;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      });
    },
  };
}
