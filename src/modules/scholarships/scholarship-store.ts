import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { digest } from "../jobs/job.ts";
import { examples, type Entry, type Fields, type Progress } from "./scholarship.ts";

export type Change = { action: "create"; fields: Fields } |
  { action: "save" | "remove"; id: string; revision: number } |
  { action: "update"; id: string; revision: number; progress: Progress };
export interface ScholarshipStore {
  list(owner: string): Entry[];
  read(owner: string, id: string): Entry | undefined;
  change(owner: string, request: string, change: Change, expires: number): string | 401 | 404 | 409 | 422;
}

// A saved example retains the original listing snapshot even if the catalog changes.
function entries(db: DatabaseSync, owner: string) {
  const byId = new Map<string, Entry>();
  for (const listing of examples) {
    byId.set(listing.id, { listing, revision: 0, saved: false, progress: { status: "", notes: "", done: [] } });
  }
  for (const row of db.prepare("SELECT id,data FROM scholarship_entries WHERE owner=? ORDER BY id").all(owner)) {
    byId.set(String(row.id), JSON.parse(String(row.data)));
  }
  return byId;
}

export function localScholarships(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): ScholarshipStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS scholarship_entries (
          owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS scholarship_requests (
          owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, id TEXT NOT NULL,
          PRIMARY KEY(owner,request)
        ) STRICT`);
      return fn(db);
    });
  }
  return {
    list: owner => access(db => [...entries(db, owner).values()]),
    read: (owner, id) => access(db => entries(db, owner).get(id)),
    change: (owner, request, change, expires) => access(db => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const time = now();
        if (time >= expires) return 401;
        const fingerprint = digest(change);
        const prior = db.prepare("SELECT fingerprint,id FROM scholarship_requests WHERE owner=? AND request=?")
          .get(owner, request);
        if (prior) return prior.fingerprint === fingerprint ? String(prior.id) : 409;
        const all = entries(db, owner);
        let next: Entry;
        if (change.action === "create") {
          if ([...all.values()].filter(e => e.listing.origin === "manual").length >= 50) return 422;
          next = {
            listing: { ...change.fields, id: randomUUID(), origin: "manual", addedAt: new Date(time).toISOString() },
            revision: 1, saved: false, progress: { status: "", notes: "", done: [] },
          };
        } else {
          const entry = all.get(change.id);
          if (!entry) return 404;
          if (entry.revision !== change.revision || entry.saved === (change.action === "save")) return 409;
          next = { ...entry, revision: entry.revision + 1, saved: change.action !== "remove",
            progress: change.action === "update" ? change.progress : entry.progress };
        }
        const id = next.listing.id;
        db.prepare(`INSERT INTO scholarship_entries(owner,id,data) VALUES (?,?,?)
          ON CONFLICT(owner,id) DO UPDATE SET data=excluded.data`).run(owner, id, JSON.stringify(next));
        db.prepare("INSERT INTO scholarship_requests(owner,request,fingerprint,id) VALUES (?,?,?,?)")
          .run(owner, request, fingerprint, id);
        if (now() >= expires) return 401;
        db.exec("COMMIT");
        return id;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
