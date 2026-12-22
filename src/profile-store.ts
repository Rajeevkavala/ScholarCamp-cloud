import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { facts, type RawProfile } from "./profile.ts";

export type Snapshot = { revision: number; raw: RawProfile; confirmed: boolean };
export interface ProfileStore {
  latest(owner: string): Snapshot | undefined;
  confirmed(owner: string): { revision: number; source: "manual"; facts: ReturnType<typeof facts> } | undefined;
  append(owner: string, expected: number, raw: RawProfile, confirmed: boolean): boolean;
}

// Deliberately separate manual snapshots from any future imported suggestions.
// Open only on an authenticated profile request, never for public routes.
export function localProfiles(directory = ".scholarcamp-demo"): ProfileStore {
  function withDatabase<T>(operation: (db: DatabaseSync) => T): T {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(join(directory, "profiles.sqlite"));
    try {
      // Allow brief locks from job transactions that attach the profile database.
      db.exec(`PRAGMA busy_timeout = 1000;
        CREATE TABLE IF NOT EXISTS manual_profiles (
        owner TEXT NOT NULL, revision INTEGER NOT NULL, raw TEXT NOT NULL,
        confirmed INTEGER NOT NULL, PRIMARY KEY (owner, revision)
      ) STRICT`);
      return operation(db);
    } finally {
      db.close();
    }
  }

  function read(owner: string, confirmedOnly: boolean): Snapshot | undefined {
    return withDatabase(db => {
      const row = db.prepare(`SELECT revision, raw, confirmed FROM manual_profiles
        WHERE owner = ? AND confirmed >= ? ORDER BY revision DESC LIMIT 1`)
        .get(owner, Number(confirmedOnly));
      if (!row) return undefined;
      return {
        revision: Number(row.revision), confirmed: row.confirmed === 1,
        raw: JSON.parse(String(row.raw)) as RawProfile,
      };
    });
  }

  return {
    latest: owner => read(owner, false),
    confirmed(owner) {
      const snapshot = read(owner, true);
      if (!snapshot) return undefined;
      return { revision: snapshot.revision, source: "manual", facts: facts(snapshot.raw) };
    },
    append(owner, expected, raw, confirmed) {
      // Compare and append in one statement so stale tabs cannot overwrite a newer save.
      return withDatabase(db => db.prepare(`INSERT INTO manual_profiles (owner, revision, raw, confirmed)
        SELECT ?, ?, ?, ? WHERE ? = (
          SELECT COALESCE(MAX(revision), 0) FROM manual_profiles WHERE owner = ?
        )`).run(owner, expected + 1, JSON.stringify(raw), Number(confirmed), expected, owner).changes === 1);
    },
  };
}
