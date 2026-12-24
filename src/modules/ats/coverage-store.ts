import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Groups, Source, Terms } from "./coverage.ts";
import type { Listing } from "../jobs/job.ts";

export type ReviewInput = { source: Source; terms: Terms; groups: Groups; rubric: string };
export type JobReview = ReviewInput & { id: string; revision: number };
type RecordedFit = { id: string; listing: Listing; review?: string; basis: string };
export interface CoverageStore {
  recordedFits(owner: string): RecordedFit[];
  recordFit(owner: string, job: string, basis: string): boolean;
  review(owner: string, job: string, id?: string): JobReview | undefined;
  confirm(owner: string, job: string, base: string, input: ReviewInput): string | undefined;
}

// A correction appends a snapshot. It never updates the original job or evidence.
export function localCoverage(run: <T>(fn: (db: DatabaseSync) => T) => T): CoverageStore {
  function prepare(db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS job_reviews (
      owner TEXT NOT NULL, job_id TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
      revision INTEGER NOT NULL, snapshot TEXT NOT NULL,
      PRIMARY KEY(owner, job_id, revision)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS recorded_fits (
      owner TEXT NOT NULL, job_id TEXT NOT NULL, basis TEXT NOT NULL,
      PRIMARY KEY(owner, job_id), FOREIGN KEY(owner, job_id) REFERENCES jobs(owner, id)
    ) STRICT`);
  }
  function lookup(db: DatabaseSync, owner: string, job: string, id?: string) {
    prepare(db);
    return db.prepare(`SELECT id, revision, snapshot FROM job_reviews
      WHERE owner = ? AND job_id = ? AND (? IS NULL OR id = ?) ORDER BY revision DESC LIMIT 1`)
      .get(owner, job, id ?? null, id ?? null);
  }
  return {
    // Record only the checked inputs for one owned manual listing. A later
    // assessment replaces its marker. No scores or profile contents are copied.
    recordFit(owner, job, basis) {
      return run(db => {
        prepare(db);
        return db.prepare(`INSERT INTO recorded_fits (owner, job_id, basis)
          SELECT owner, id, ? FROM jobs WHERE owner = ? AND id = ?
          ON CONFLICT(owner, job_id) DO UPDATE SET basis = excluded.basis`)
          .run(basis, owner, job).changes === 1;
      });
    },
    recordedFits(owner) {
      return run(db => {
        prepare(db);
        return db.prepare(`SELECT j.id, j.listing, f.basis,
          (SELECT id FROM job_reviews WHERE owner = j.owner AND job_id = j.id
            ORDER BY revision DESC LIMIT 1) AS review
          FROM recorded_fits f JOIN jobs j ON j.owner = f.owner AND j.id = f.job_id
          WHERE f.owner = ? ORDER BY j.imported_at DESC, j.id`).all(owner).map(row => ({
            id: String(row.id), listing: JSON.parse(String(row.listing)), basis: String(row.basis),
            review: row.review ? String(row.review) : undefined,
          }));
      });
    },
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
