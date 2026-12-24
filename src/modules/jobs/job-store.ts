import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { privateDatabase } from "../../core/database/private-database.ts";
import { digest, identity, submitted, type Listing } from "./job.ts";
import { localDiscovery, type DiscoveryStore } from "./discovery-store.ts";
import { localCoverage, type CoverageStore } from "../ats/coverage-store.ts";
import { localApplications, type ApplicationStore } from "../applications/application-store.ts";
import { localLetters, type LetterStore } from "../cover-letters/letter-store.ts";
import { leverSource } from "../../integrations/job-feeds/lever.ts";
import { localSearches, recordMatches, type SearchStore } from "./search-store.ts";
import { localFeed, type FeedStore } from "../../integrations/job-feeds/feed-store.ts";
import { localPreviews, type PreviewStore } from "../application-practice/preview-store.ts";
import { localScholarships, type ScholarshipStore } from "../scholarships/scholarship-store.ts";
import { localOffers, type OfferStore } from "../offers/offer-store.ts";
import { localInterviews, type InterviewStore } from "../interviews/interview-store.ts";
import { localReferrals, type ReferralStore } from "../referrals/referral-store.ts";
import { localNetwork, type NetworkStore } from "../networking/network-store.ts";

export type JobSummary = {
  id: string; title: string; employer: string; location: string; postingId: string; importedAt: string;
};
export type Job = {
  id: string; listing: Listing; importedAt: string; method: string;
  source: "manual"; verification: "unverified"; lastVerifiedAt: null;
  evidence: { submittedAt: string; raw: Listing }[];
  related: JobSummary[];
};
export interface JobStore extends DiscoveryStore, CoverageStore {
  applications: ApplicationStore;
  letters: LetterStore;
  feed: FeedStore;
  lever: FeedStore;
  searches: SearchStore;
  previews: PreviewStore;
  network: NetworkStore;
  referrals: ReferralStore;
  scholarships: ScholarshipStore;
  offers: OfferStore;
  interviews: InterviewStore;
  import(owner: string, listing: Listing, raw: Listing): { id: string; duplicate: boolean };
  list(owner: string): JobSummary[];
  read(owner: string, id: string): Job | undefined;
}

export function localJobs(directory = ".scholarcamp-demo", now = Date.now): JobStore {
  function run<T>(operation: (db: DatabaseSync) => T): T {
    const db = privateDatabase(directory, "jobs", "imports.sqlite");
    try {
      // Give a concurrent local writer time to commit its retry receipt before
      // checking for conflicts. Bound the wait on the synchronous connection.
      // On Windows, SQLite may wait for other handles during journal cleanup.
      const waitMs = process.platform === "win32" ? 3000 : 1000;
      db.exec(`PRAGMA busy_timeout = ${waitMs};
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS jobs (
          owner TEXT NOT NULL, id TEXT NOT NULL, role TEXT NOT NULL, match_key TEXT NOT NULL,
          method TEXT NOT NULL, listing TEXT NOT NULL, imported_at TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'manual', verification TEXT NOT NULL DEFAULT 'unverified',
          last_verified_at TEXT, PRIMARY KEY(owner, id), UNIQUE(owner, match_key)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS evidence (
          owner TEXT NOT NULL, job_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
          submitted_at TEXT NOT NULL, raw TEXT NOT NULL,
          PRIMARY KEY(owner, job_id, fingerprint), FOREIGN KEY(owner, job_id) REFERENCES jobs(owner, id)
        ) STRICT;`);
      return operation(db);
    } finally {
      db.close();
    }
  }

  const summaries = `SELECT id, json_extract(listing, '$.title') AS title,
    json_extract(listing, '$.employer') AS employer, json_extract(listing, '$.location') AS location,
    json_extract(listing, '$.postingId') AS postingId, imported_at AS importedAt FROM jobs WHERE owner = ?`;

  return {
    applications: localApplications(run, now),
    letters: localLetters(run, now),
    feed: localFeed(run, now, recordMatches),
    lever: localFeed(run, now, recordMatches, leverSource),
    searches: localSearches(run, now),
    previews: localPreviews(run, directory, now),
    network: localNetwork(run, directory, now),
    referrals: localReferrals(run, directory, now),
    scholarships: localScholarships(run, now),
    offers: localOffers(run, now),
    interviews: localInterviews(run, directory, now),
    ...localDiscovery(run, now),
    ...localCoverage(run),
    import(owner, listing, raw) {
      const { role, key, method } = identity(listing);
      return run(db => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const timestamp = new Date(now()).toISOString();
          const prior = db.prepare("SELECT id FROM jobs WHERE owner = ? AND match_key = ?").get(owner, key);
          const id = prior ? String(prior.id) : randomUUID();
          if (!prior) {
            db.prepare(`INSERT INTO jobs (owner, id, role, match_key, method, listing, imported_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`).run(owner, id, role, key, method, JSON.stringify(listing), timestamp);
          }
          // The first listing stays intact. Preserve different originals without
          // duplicating evidence on a retry of the same submitted form.
          db.prepare(`INSERT INTO evidence (owner, job_id, fingerprint, submitted_at, raw)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, job_id, fingerprint) DO NOTHING`)
            .run(owner, id, digest(submitted(raw)), timestamp, JSON.stringify(raw));
          if (!prior) recordMatches(db, owner, timestamp);
          db.exec("COMMIT");
          return { id, duplicate: !!prior };
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      });
    },
    list(owner) {
      return run(db => db.prepare(summaries + " ORDER BY imported_at DESC, id").all(owner) as JobSummary[]);
    },
    read(owner, id) {
      return run(db => {
        const row = db.prepare(`SELECT role, listing, method, imported_at AS importedAt,
          source, verification, last_verified_at AS lastVerifiedAt FROM jobs WHERE owner = ? AND id = ?`)
          .get(owner, id);
        if (!row) return;
        const evidence = db.prepare(`SELECT submitted_at, raw FROM evidence
          WHERE owner = ? AND job_id = ? ORDER BY submitted_at, rowid`).all(owner, id)
          .map(record => ({ submittedAt: String(record.submitted_at), raw: JSON.parse(String(record.raw)) }));
        const related = db.prepare(summaries + " AND role = ? AND id <> ? ORDER BY imported_at DESC")
          .all(owner, row.role, id) as JobSummary[];
        return {
          id, listing: JSON.parse(String(row.listing)), importedAt: String(row.importedAt),
          method: String(row.method), source: row.source as Job["source"],
          verification: row.verification as Job["verification"], lastVerifiedAt: row.lastVerifiedAt as null,
          evidence, related,
        };
      });
    },
  };
}
