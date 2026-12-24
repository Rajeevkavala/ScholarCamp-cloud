import type { DatabaseSync } from "node:sqlite";
import { digest } from "../jobs/job.ts";
import { original, revise, type Definition, type Track } from "./prep-track.ts";

type Edit = { request: string; revision: number; definition: Definition };
export interface PrepStore {
  read(owner: string): Track;
  save(owner: string, input: Edit, expires: number): 303 | 401 | 409;
}

function read(db: DatabaseSync, owner: string): Track {
  const row = db.prepare(`SELECT data FROM prep_versions WHERE owner = ?
    ORDER BY revision DESC LIMIT 1`).get(owner);
  return row ? JSON.parse(String(row.data)) : { revision: 0, definition: original, retired: [] };
}

export function localPrep(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): PrepStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS prep_versions (
        owner TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, at TEXT NOT NULL,
        request TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(owner,revision), UNIQUE(owner,request)
      ) STRICT`);
      return fn(db);
    });
  }
  return {
    read: owner => access(db => read(db, owner)),
    save: (owner, input, expires) => access(db => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const time = now();
        if (time >= expires) return 401;
        const fingerprint = digest([input.revision, input.definition]);
        const prior = db.prepare("SELECT fingerprint FROM prep_versions WHERE owner=? AND request=?")
          .get(owner, input.request);
        if (prior) return prior.fingerprint === fingerprint ? 303 : 409;
        const current = read(db, owner);
        if (current.revision !== input.revision) return 409;
        const next = revise(current, input.definition);
        db.prepare(`INSERT INTO prep_versions (owner,revision,data,at,request,fingerprint)
          VALUES (?,?,?,?,?,?)`).run(owner, next.revision, JSON.stringify(next),
          new Date(time).toISOString(), input.request, fingerprint);
        db.exec("COMMIT");
        return 303;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
