import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { criteria, description, matches, pageSize, type Filters } from "./discovery.ts";
import { prepare } from "./discovery-store.ts";
import { posts } from "../../integrations/job-feeds/feed-store.ts";
import { leverSource } from "../../integrations/job-feeds/lever.ts";
import type { Listing } from "./job.ts";

type Search = { id: string; filters: Filters; count: number; dismissed: number };
type Hit = { id: string; snapshot: string; title: string; employer: string; provenance: string; reason: string; found: string };
export interface SearchStore {
  save(owner: string, filters: Filters): string | undefined;
  list(owner: string): Search[];
  read(owner: string, id: string, page: number): { search: Search; hits: Hit[] } | undefined;
  dismiss(owner: string, id: string, match: string): boolean;
}

function schema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS saved_searches (
      owner TEXT NOT NULL, id TEXT NOT NULL, filters TEXT NOT NULL,
      PRIMARY KEY(owner, id), UNIQUE(owner, filters)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS search_matches (
      owner TEXT NOT NULL, search TEXT NOT NULL, canonical TEXT NOT NULL, id TEXT NOT NULL,
      snapshot TEXT NOT NULL, title TEXT NOT NULL, employer TEXT NOT NULL, provenance TEXT NOT NULL,
      reason TEXT NOT NULL,
      found TEXT NOT NULL, dismissed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(owner, search, canonical), UNIQUE(owner, id),
      FOREIGN KEY(owner, search) REFERENCES saved_searches(owner, id)
    ) STRICT`);
}

// Called in the same write transaction as the triggering local operation.
// Only one source snapshot must satisfy all terms. First evidence and any
// subsequent dismissal survive a second source, revisions and re-listing.
export function recordMatches(db: DatabaseSync, owner: string, at: string) {
  schema(db);
  const searches = db.prepare("SELECT id, filters FROM saved_searches WHERE owner = ?").all(owner)
    .map(row => ({ id: row.id, filters: JSON.parse(String(row.filters)) as Filters }));
  if (!searches.length) return;
  const candidates = db.prepare(`WITH ${posts}
    SELECT id, id AS canonical, listing, '' AS commitment, '' AS source FROM jobs WHERE owner = $owner
    UNION ALL SELECT id, id, listing, '', '' FROM demo_jobs
    UNION ALL SELECT s.id, p.canonical, s.listing, coalesce(l.commitment,''), p.source
      FROM posts p JOIN feed_snapshots s ON s.owner = p.owner AND s.id = p.latest
      LEFT JOIN lever_snapshots l ON l.owner = s.owner AND l.id = s.id
      WHERE p.listed ORDER BY source, id`);
  const insert = db.prepare(`INSERT INTO search_matches
    (owner,search,canonical,id,snapshot,title,employer,provenance,reason,found) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(owner,search,canonical) DO NOTHING`);
  for (const row of candidates.iterate({ owner })) {
    const job: Listing = JSON.parse(String(row.listing));
    const source = row.source === leverSource ? "Synthetic Lever" : row.source ? "Synthetic Greenhouse" :
      String(row.id).startsWith("demo-") ? "Synthetic example" : "Manual import";
    const provenance = [source, job.location || "Location unknown", job.postingId].filter(Boolean).join(" · ");
    for (const { id, filters } of searches) {
      if (matches(job, filters, at.slice(0, 10), String(row.commitment))) {
        insert.run(owner, id, row.canonical, randomUUID(), row.id, job.title, job.employer, provenance,
          description(filters, job), at);
      }
    }
  }
}

function list(db: DatabaseSync, owner: string) {
  schema(db);
  return db.prepare(`SELECT s.id, s.filters, count(m.id) - coalesce(sum(m.dismissed),0) AS count,
    coalesce(sum(m.dismissed),0) AS dismissed FROM saved_searches s
    LEFT JOIN search_matches m ON m.owner = s.owner AND m.search = s.id
    WHERE s.owner = ? GROUP BY s.id ORDER BY s.rowid DESC`).all(owner)
    .map(row => ({ ...row, filters: JSON.parse(String(row.filters)) }) as Search);
}

export function localSearches(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): SearchStore {
  return {
    save: (owner, filters) => run(db => {
      const normalized = JSON.stringify(criteria(filters));
      if (normalized === "{}") return;
      prepare(db, now);
      schema(db);
      db.exec("BEGIN IMMEDIATE");
      try {
        const existing = db.prepare("SELECT id FROM saved_searches WHERE owner = ? AND filters = ?").get(owner, normalized);
        if (existing) {
          db.exec("COMMIT");
          return String(existing.id);
        }
        const id = randomUUID();
        const added = db.prepare(`INSERT INTO saved_searches (owner,id,filters)
          SELECT ?,?,? WHERE (SELECT count(*) FROM saved_searches WHERE owner = ?) < 10`)
          .run(owner, id, normalized, owner);
        if (added.changes) recordMatches(db, owner, new Date(now()).toISOString());
        db.exec("COMMIT");
        return added.changes ? id : undefined;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }),
    list: owner => run(db => list(db, owner)),
    read: (owner, id, page) => run(db => {
      db.exec("BEGIN");
      const search = list(db, owner).find(s => s.id === id);
      const hits = search ? db.prepare(`SELECT id, snapshot, title, employer, provenance, reason, found FROM search_matches
        WHERE owner = ? AND search = ? AND dismissed = 0 ORDER BY found DESC, id LIMIT ? OFFSET ?`)
        .all(owner, id, pageSize, (page - 1) * pageSize) as Hit[] : [];
      db.exec("COMMIT");
      return search && { search, hits };
    }),
    dismiss: (owner, id, match) => run(db => {
      schema(db);
      const row = db.prepare(`UPDATE search_matches SET dismissed = 1
        WHERE owner = ? AND search = ? AND id = ? AND dismissed = 0`).run(owner, id, match);
      return Boolean(row.changes || db.prepare(`SELECT 1 FROM search_matches
        WHERE owner = ? AND search = ? AND id = ?`).get(owner, id, match));
    }),
  };
}
