import type { DatabaseSync } from "node:sqlite";
import { demoJobs } from "./demo-jobs.ts";
import { prepareFeed } from "./feed-store.ts";
import { matches, pageSize, type Filters, type Opportunity, type Results } from "./discovery.ts";

export interface DiscoveryStore {
  bookmarks(owner: string): Opportunity[];
  search(owner: string, filters: Filters, today: string): Results;
  opportunity(owner: string, id: string): Opportunity | undefined;
  setSaved(owner: string, id: string, saved: boolean): boolean;
}

function prepare(db: DatabaseSync, now: () => number) {
  prepareFeed(db);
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

// The feed has a stable post identity and immutable opportunity IDs. Saved
// history opens the exact bookmarked snapshot, even after a refresh or removal.
const visible = `WITH visible AS (
    SELECT id, listing, imported_at AS importedAt, NULL AS original, NULL AS feed, 1 AS active
      FROM jobs WHERE owner = $owner
    UNION ALL SELECT id, listing, NULL, NULL, NULL, 1 FROM demo_jobs
    UNION ALL SELECT v.id, v.listing, NULL, v.original,
      json_object('post',p.post,'revision',v.revision,'updatedAt',v.updated,'retrieved',v.retrieved,
        'latest',p.latest,'listed',p.listed,'previous',v.previous,
        'bookmark',(SELECT b.id FROM feed_snapshots b JOIN saved_jobs saved
          ON saved.owner = b.owner AND saved.job_id = b.id WHERE b.owner = v.owner AND b.post = v.post)
      ), p.listed AND v.id = p.latest
      FROM feed_snapshots v JOIN feed_posts p ON p.owner = v.owner AND p.post = v.post
      WHERE v.owner = $owner
  )`;
const select = `${visible}
  SELECT v.*, s.saved_at AS savedAt,
    CASE WHEN v.original IS NOT NULL THEN v.original
         WHEN v.importedAt IS NULL THEN json_extract(v.listing, '$.sourceUrl')
         ELSE (SELECT json_extract(raw, '$.sourceUrl') FROM evidence
               WHERE owner = $owner AND job_id = v.id ORDER BY rowid LIMIT 1)
    END AS originalUrl
  FROM visible v LEFT JOIN saved_jobs s ON s.owner = $owner AND s.job_id = v.id`;

function decode(row: Record<string, unknown>): Opportunity {
  const feed = row.feed && JSON.parse(String(row.feed));
  return {
    ...(feed && { feed: { ...feed, listed: Boolean(feed.listed) } }),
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
        const where = `WHERE ${saved ? "s.saved_at IS NOT NULL" : "v.active = 1"} AND matches(v.listing)`;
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
          // One bookmark per post. A refresh never moves the saved snapshot.
          db.prepare(`INSERT INTO saved_jobs (owner, job_id, saved_at)
            SELECT $owner, $id, $at WHERE NOT EXISTS (
              SELECT 1 FROM feed_snapshots v JOIN feed_snapshots b ON b.owner = v.owner AND b.post = v.post
              JOIN saved_jobs s ON s.owner = b.owner AND s.job_id = b.id WHERE v.owner = $owner AND v.id = $id
            ) ON CONFLICT(owner, job_id) DO NOTHING`).run({ owner, id, at: new Date(now()).toISOString() });
        } else {
          db.prepare("DELETE FROM saved_jobs WHERE owner = ? AND job_id = ?").run(owner, id);
        }
        return true;
      });
    },
  };
}
