import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { source as greenhouse, type Batch, type Post } from "./feed.ts";
import { leverSource, opening } from "./lever.ts";

export const posts = `posts AS (
  SELECT p.*, coalesce(a.canonical, p.post) AS canonical
  FROM feed_posts p LEFT JOIN feed_aliases a ON a.owner = p.owner AND a.post = p.post
  WHERE p.owner = $owner
)`;

export type FeedStatus = {
  sequence: number; status: Batch["status"] | "stale" | "disabled";
  checked: string | null; retrieved: string | null; count: number;
};
export type FeedInfo = {
  source: string; commitment: string; applyUrl: string;
  peer: string | null; uncertain: string | null;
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
    ) STRICT;
    CREATE TABLE IF NOT EXISTS feed_aliases (
      owner TEXT NOT NULL, post TEXT NOT NULL, canonical TEXT NOT NULL,
      PRIMARY KEY(owner,post), FOREIGN KEY(owner,post) REFERENCES feed_posts(owner,post),
      FOREIGN KEY(owner,canonical) REFERENCES feed_posts(owner,post)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lever_snapshots (
      owner TEXT NOT NULL, id TEXT NOT NULL, commitment TEXT NOT NULL, apply_url TEXT NOT NULL,
      PRIMARY KEY(owner,id), FOREIGN KEY(owner,id) REFERENCES feed_snapshots(owner,id)
    ) STRICT`);
}

// The first source's existing post key remains the tracker and bookmark key.
// Only a new post with a counterpart in the trusted fixture can become an alias.
function link(db: DatabaseSync, owner: string, source: string, external: string, post: string) {
  const lever = source === leverSource;
  if (external !== (lever ? opening.lever : opening.greenhouse)) return;
  db.prepare(`INSERT INTO feed_aliases (owner, post, canonical)
    SELECT owner, ?, post FROM feed_posts WHERE owner = ? AND source = ? AND external = ?`)
    .run(post, owner, lever ? greenhouse : leverSource, lever ? opening.greenhouse : opening.lever);
}

function status(db: DatabaseSync, owner: string, source: string): FeedStatus {
  return db.prepare(`SELECT sequence, status, checked, retrieved, count FROM feed_status
    WHERE owner = ? AND source = ?`).get(owner, source) as FeedStatus | undefined ??
    { sequence: 0, status: "disabled", checked: null, retrieved: null, count: 0 };
}

// Prepare every change before switching the visible list. Snapshots are never
// updated, including when only the original URL or update offset changed.
function replace(db: DatabaseSync, owner: string, source: string, posts: Post[], at: string) {
  const head = db.prepare(`SELECT p.post, p.latest, s.revision, s.listing, s.original, s.updated, l.commitment, l.apply_url
    FROM feed_posts p JOIN feed_snapshots s ON s.owner = p.owner AND s.id = p.latest
    LEFT JOIN lever_snapshots l ON l.owner = s.owner AND l.id = s.id
    WHERE p.owner = ? AND p.source = ? AND p.external = ?`);
  const changes = posts.map(row => ({
    row, old: head.get(owner, source, row.listing.postingId), listing: JSON.stringify(row.listing),
  }));
  if (changes.some(({ row, old }) => old && row.updatedAt && Date.parse(row.updatedAt) < Date.parse(String(old.updated)))) return false;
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
    const same = old && old.listing === listing && old.original === row.originalUrl && old.updated === row.updatedAt &&
      old.commitment === (row.lever?.commitment ?? null) && old.apply_url === (row.lever?.applyUrl ?? null);
    const id = same ? old.latest : randomUUID();
    upsert.run(owner, source, row.listing.postingId, post, id);
    if (!old) link(db, owner, source, row.listing.postingId, String(post));
    if (!same) {
      add.run(owner, post, id, Number(old?.revision ?? 0) + 1, listing, row.originalUrl,
        row.updatedAt, at, old?.latest ?? null);
      if (row.lever) db.prepare("INSERT INTO lever_snapshots (owner,id,commitment,apply_url) VALUES (?,?,?,?)")
        .run(owner, id, row.lever.commitment, row.lever.applyUrl);
    }
  }
  return true;
}

export function localFeed(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number,
  recordMatches: (db: DatabaseSync, owner: string, at: string) => void, source = greenhouse): FeedStore {
  return {
    status: owner => run(db => {
      prepareFeed(db);
      return status(db, owner, source);
    }),
    record: (owner, sequence, batch) => run(db => {
      prepareFeed(db);
      db.exec("BEGIN IMMEDIATE");
      try {
        const before = status(db, owner, source);
        if (before.sequence !== sequence ||
            ("posts" in batch && batch.posts.some(p => Boolean(p.lever) !== (source === leverSource)))) {
          db.exec("ROLLBACK");
          return false;
        }
        const checked = new Date(now()).toISOString();
        const ok = "posts" in batch && replace(db, owner, source, batch.posts, checked);
        if (ok) recordMatches(db, owner, checked);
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
