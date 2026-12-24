import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { utcDay } from "../jobs/discovery.ts";
import { privateDatabase } from "../../core/database/private-database.ts";
import { localPrep, type PrepStore } from "../placement/prep-store.ts";
import { localPlacement, type PlacementStore } from "../placement/placement-store.ts";
import { localNext, type NextStore } from "../recommendations/next-store.ts";
import type { Update } from "./study.ts";

type Entry = { id: string; revision: number; at: string; reason: string };
export type Version = Entry & Pick<Update, "plan">;
type Write = Update & { base: string; request: string; fingerprint: string; today: string };
export interface StudyStore {
  next: NextStore;
  placement: PlacementStore;
  prep: PrepStore;
  read(owner: string, id?: string): Version | undefined;
  recent(owner: string): Entry[];
  save(owner: string, input: Write, expires: number): string | undefined;
}

export function localStudy(directory = ".scholarcamp-demo", now = Date.now): StudyStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    const db = privateDatabase(directory, "study", "weeks.sqlite");
    try {
      db.exec(`PRAGMA busy_timeout = 1000;
        CREATE TABLE IF NOT EXISTS study_versions (
          owner TEXT NOT NULL, id TEXT UNIQUE NOT NULL, revision INTEGER NOT NULL,
          at TEXT NOT NULL, reason TEXT NOT NULL, data TEXT NOT NULL,
          PRIMARY KEY(owner,revision)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS study_requests (
          owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, id TEXT NOT NULL,
          PRIMARY KEY(owner,request)
        ) STRICT`);
      return fn(db);
    } finally {
      db.close();
    }
  }

  function read(db: DatabaseSync, owner: string, id?: string): Version | undefined {
    const row = db.prepare(`SELECT id,revision,at,reason,data FROM study_versions
      WHERE owner = ? AND (? IS NULL OR id = ?) ORDER BY revision DESC LIMIT 1`)
      .get(owner, id ?? null, id ?? null);
    if (row) return { id: String(row.id), revision: Number(row.revision), at: String(row.at),
      reason: String(row.reason), plan: JSON.parse(String(row.data)) };
  }

  return {
    next: localNext(access, directory, now),
    placement: localPlacement(access, now),
    prep: localPrep(access, now),
    read: (owner, id) => access(db => read(db, owner, id)),
    recent: owner => access(db => db.prepare(`SELECT id,revision,at,reason FROM study_versions
      WHERE owner = ? ORDER BY revision DESC LIMIT 10`).all(owner) as Entry[]),
    save: (owner, input, expires) => access(db => {
      // The profile was opened by the authenticated evidence lookup. Keep
      // its revision and the current week fixed during this compare-and-append.
      db.prepare("ATTACH DATABASE ? AS student").run(join(directory, "profiles.sqlite"));
      db.exec("BEGIN IMMEDIATE");
      try {
        const time = now();
        if (time >= expires || utcDay(time) !== input.today) return;
        const retry = db.prepare(`SELECT id,fingerprint FROM study_requests WHERE owner = ? AND request = ?`)
          .get(owner, input.request);
        if (retry) return retry.fingerprint === input.fingerprint ? String(retry.id) : undefined;
        const prior = read(db, owner);
        if ((prior?.id ?? "") !== input.base) return;
        const latest = db.prepare(`SELECT MAX(revision) AS revision FROM student.manual_profiles
          WHERE owner = ? AND confirmed = 1`).get(owner);
        if ((latest?.revision ?? 0) !== input.plan.profile) return;
        // Identical replans consume a request ID without duplicating history.
        const id = prior && isDeepStrictEqual(prior.plan, input.plan) ? prior.id : randomUUID();
        if (id !== prior?.id) {
          db.prepare(`INSERT INTO study_versions (owner,id,revision,at,reason,data)
            VALUES (?,?,?,?,?,?)`).run(owner, id, (prior?.revision ?? 0) + 1, new Date(time).toISOString(),
            input.reason, JSON.stringify(input.plan));
        }
        db.prepare(`INSERT INTO study_requests (owner,request,fingerprint,id) VALUES (?,?,?,?)`)
          .run(owner, input.request, input.fingerprint, id);
        db.exec("COMMIT");
        return id;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
