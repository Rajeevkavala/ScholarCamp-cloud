import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { source, type Batch, type Post } from "./feed.ts";

export type FeedStatus = {
  sequence: number; status: Batch["status"] | "stale" | "disabled";
  checked: string | null; retrieved: string | null; count: number;
};
export type FeedInfo = {
  post: string; revision: number; updatedAt: string; retrieved: string;
  latest: string; listed: boolean; previous: string | null; bookmark: string | null;
};

export interface FeedStore {
  status(owner: string): FeedStatus;
  record(owner: string, sequence: number, batch: Batch): boolean;
}

export function prepareFeed(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS feed_status (
      owner TEXT NOT NULL, source TEXT NOT NULL, sequence INTEGER NOT NULL, status TEXT NOT NULL,
      checked TEXT NOT NULL, retrieved TEXT, count INTEGER NOT NULL, PRIMARY KEY(owner, source)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS feed_posts (
      owner TEXT NOT NULL, source TEXT NOT NULL, external TEXT NOT NULL, post TEXT NOT NULL,
      latest TEXT NOT NULL, listed INTEGER NOT NULL, PRIMARY KEY(owner, source, external), UNIQUE(owner, post)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS feed_snapshots (
      owner TEXT NOT NULL, post TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
      listing TEXT NOT NULL, original TEXT NOT NULL, updated TEXT NOT NULL, retrieved TEXT NOT NULL, previous TEXT,
      PRIMARY KEY(owner, id), UNIQUE(owner, post, revision), FOREIGN KEY(owner, post) REFERENCES feed_posts(owner, post)
    ) STRICT`);
}

function status(db: DatabaseSync, owner: string): FeedStatus {
  return db.prepare(`SELECT sequence, status, checked, retrieved, count FROM feed_status
    WHERE owner = ? AND source = ?`).get(owner, source) as FeedStatus | undefined ??
    { sequence: 0, status: "disabled", checked: null, retrieved: null, count: 0 };
}

// Prepare every change before switching the visible list. Snapshots are never
// updated, including when only the original URL or update offset changed.
function replace(db: DatabaseSync, owner: string, posts: Post[], at: string) {
  const head = db.prepare(`SELECT p.post, p.latest, s.revision, s.listing, s.original, s.updated
    FROM feed_posts p JOIN feed_snapshots s ON s.owner = p.owner AND s.id = p.latest
    WHERE p.owner = ? AND p.source = ? AND p.external = ?`);
  const changes = posts.map(row => ({
    row, old: head.get(owner, source, row.listing.postingId), listing: JSON.stringify(row.listing),
  }));
  if (changes.some(({ row, old }) => old && Date.parse(row.updatedAt) < Date.parse(String(old.updated)))) return false;
  db.prepare(`UPDATE feed_posts SET listed = 0 WHERE owner = ? AND source = ? AND listed = 1
    AND external NOT IN (SELECT value FROM json_each(?))`)
    .run(owner, source, JSON.stringify(posts.map(row => row.listing.postingId)));
  const upsert = db.prepare(`INSERT INTO feed_posts (owner,source,external,post,latest,listed) VALUES (?,?,?,?,?,1)
    ON CONFLICT(owner,source,external) DO UPDATE SET latest = excluded.latest, listed = 1
    WHERE latest <> excluded.latest OR listed <> 1`);
  const add = db.prepare(`INSERT INTO feed_snapshots
    (owner,post,id,revision,listing,original,updated,retrieved,previous) VALUES (?,?,?,?,?,?,?,?,?)`);
  for (const { row, old, listing } of changes) {
    const post = old?.post ?? randomUUID();
    const same = old && old.listing === listing && old.original === row.originalUrl && old.updated === row.updatedAt;
    const id = same ? old.latest : randomUUID();
    upsert.run(owner, source, row.listing.postingId, post, id);
    if (!same) add.run(owner, post, id, Number(old?.revision ?? 0) + 1, listing, row.originalUrl,
      row.updatedAt, at, old?.latest ?? null);
  }
  return true;
}

export function localFeed(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): FeedStore {
  return {
    status: owner => run(db => {
      prepareFeed(db);
      return status(db, owner);
    }),
    record: (owner, sequence, batch) => run(db => {
      prepareFeed(db);
      db.exec("BEGIN IMMEDIATE");
      try {
        const before = status(db, owner);
        if (before.sequence !== sequence) {
          db.exec("ROLLBACK");
          return false;
        }
        const checked = new Date(now()).toISOString();
        const ok = "posts" in batch && replace(db, owner, batch.posts, checked);
        const outcome = !ok && "posts" in batch ? "stale" : batch.status;
        db.prepare(`INSERT INTO feed_status (owner,source,sequence,status,checked,retrieved,count)
          VALUES (?,?,?,?,?,?,?) ON CONFLICT(owner,source) DO UPDATE SET sequence = excluded.sequence,
          status = excluded.status, checked = excluded.checked, retrieved = excluded.retrieved, count = excluded.count`)
          .run(owner, source, sequence + 1, outcome, checked, ok ? checked : before.retrieved,
            ok && "posts" in batch ? batch.posts.length : before.count);
        db.exec("COMMIT");
        return true;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }),
  };
}
