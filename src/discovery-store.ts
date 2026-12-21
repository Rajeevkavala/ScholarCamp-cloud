import type { DatabaseSync } from "node:sqlite";
import { demoJobs } from "./demo-jobs.ts";
import { matches, pageSize, type Filters, type Opportunity, type Results } from "./discovery.ts";

export interface DiscoveryStore {
  bookmarks(owner: string): Opportunity[];
  search(owner: string, filters: Filters, today: string): Results;
  opportunity(owner: string, id: string): Opportunity | undefined;
  setSaved(owner: string, id: string, saved: boolean): boolean;
}

function prepare(db: DatabaseSync, now: () => number) {
  db.exec(`CREATE TABLE IF NOT EXISTS demo_jobs (
      id TEXT PRIMARY KEY, listing TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS saved_jobs (
      owner TEXT NOT NULL, job_id TEXT NOT NULL, saved_at TEXT NOT NULL,
      PRIMARY KEY(owner, job_id)
    ) STRICT;`);
  if (!db.prepare("SELECT 1 FROM demo_jobs LIMIT 1").get()) {
    const insert = db.prepare("INSERT OR IGNORE INTO demo_jobs (id, listing) VALUES (?, ?)");
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const { id, listing } of demoJobs(now())) insert.run(id, JSON.stringify(listing));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

// Both arms select server-defined sources. Private listings and save markers
// are scoped independently, including when two owners save the same example.
const visible = `WITH visible AS (
    SELECT id, listing, imported_at AS importedAt FROM jobs WHERE owner = $owner
    UNION ALL SELECT id, listing, NULL FROM demo_jobs
  )`;
const select = `${visible}
  SELECT v.*, s.saved_at AS savedAt,
    CASE WHEN v.importedAt IS NULL THEN json_extract(v.listing, '$.sourceUrl')
         ELSE (SELECT json_extract(raw, '$.sourceUrl') FROM evidence
               WHERE owner = $owner AND job_id = v.id ORDER BY rowid LIMIT 1)
    END AS originalUrl
  FROM visible v LEFT JOIN saved_jobs s ON s.owner = $owner AND s.job_id = v.id`;

function decode(row: Record<string, unknown>): Opportunity {
  return {
    id: String(row.id), listing: JSON.parse(String(row.listing)), originalUrl: String(row.originalUrl ?? ""),
    importedAt: row.importedAt as string | null, savedAt: row.savedAt as string | null,
  };
}

export function localDiscovery(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): DiscoveryStore {
  return {
    bookmarks(owner) {
      return run(db => {
        prepare(db, now);
        return db.prepare(select + " WHERE s.saved_at IS NOT NULL ORDER BY s.saved_at DESC, v.id")
          .all({ owner }).map(decode);
      });
    },
    search(owner, filters, today) {
      return run(db => {
        prepare(db, now);
        const saved = filters.view === "saved";
        const page = Number(filters.page ?? 1);
        db.function("matches", listing => Number(matches(JSON.parse(String(listing)), filters, today)));
        const where = `WHERE ${saved ? "s.saved_at IS NOT NULL AND " : ""}matches(v.listing)`;
        const rows = db.prepare(`SELECT *, COUNT(*) OVER () AS total FROM (${select} ${where})
          ORDER BY ${saved ? "savedAt" : "importedAt"} DESC, id LIMIT $size OFFSET $offset`)
          .all({ $owner: owner, $size: pageSize, $offset: (page - 1) * pageSize });
        return { items: rows.map(decode), total: Number(rows[0]?.total ?? 0), page };
      });
    },
    opportunity(owner, id) {
      return run(db => {
        prepare(db, now);
        const row = db.prepare(select + " WHERE v.id = $id").get({ $owner: owner, $id: id });
        return row && decode(row);
      });
    },
    setSaved(owner, id, saved) {
      return run(db => {
        prepare(db, now);
        if (!db.prepare(visible + " SELECT 1 FROM visible WHERE id = $id").get({ $owner: owner, $id: id })) {
          return false;
        }
        if (saved) {
          db.prepare(`INSERT INTO saved_jobs (owner, job_id, saved_at) VALUES (?, ?, ?)
            ON CONFLICT(owner, job_id) DO NOTHING`).run(owner, id, new Date(now()).toISOString());
        } else {
          db.prepare("DELETE FROM saved_jobs WHERE owner = ? AND job_id = ?").run(owner, id);
        }
        return true;
      });
    },
  };
}
