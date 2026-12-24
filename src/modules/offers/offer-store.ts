import type { DatabaseSync } from "node:sqlite";
import { digest } from "../jobs/job.ts";
import { defaults, type Comparison, type Offer, type Slot } from "./offers.ts";

type Edit = { slot: Slot; revision: number; request: string } &
  ({ section: "terms"; data: Offer["terms"] } | { section: "assumptions"; data: Offer["assumptions"] });

export interface OfferStore {
  read(owner: string): Comparison;
  save(owner: string, edit: Edit, expires: number): 303 | 401 | 409;
}

function read(db: DatabaseSync, owner: string): Comparison {
  const row = db.prepare("SELECT data FROM offer_pairs WHERE owner=?").get(owner);
  return row ? JSON.parse(String(row.data)) : { revision: 0, a: structuredClone(defaults), b: structuredClone(defaults) };
}

export function localOffers(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): OfferStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS offer_pairs (
        owner TEXT PRIMARY KEY, data TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS offer_requests (
        owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL,
        PRIMARY KEY(owner, request)
      ) STRICT`);
      return fn(db);
    });
  }
  return {
    read: owner => access(db => read(db, owner)),
    save: (owner, edit, expires) => access(db => {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (now() >= expires) return 401;
        const fingerprint = digest([edit.revision, edit.slot, edit.section, edit.data]);
        const prior = db.prepare("SELECT fingerprint FROM offer_requests WHERE owner=? AND request=?")
          .get(owner, edit.request);
        if (prior) return prior.fingerprint === fingerprint ? 303 : 409;
        const pair = read(db, owner);
        if (pair.revision !== edit.revision) return 409;
        // Update exactly one group. A scenario write cannot supply any base amounts.
        if (edit.section === "terms") pair[edit.slot].terms = edit.data;
        else pair[edit.slot].assumptions = edit.data;
        pair.revision++;
        db.prepare(`INSERT INTO offer_pairs(owner,data) VALUES (?,?)
          ON CONFLICT(owner) DO UPDATE SET data=excluded.data`).run(owner, JSON.stringify(pair));
        db.prepare("INSERT INTO offer_requests(owner,request,fingerprint) VALUES (?,?,?)")
          .run(owner, edit.request, fingerprint);
        if (now() >= expires) return 401;
        db.exec("COMMIT");
        return 303;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
