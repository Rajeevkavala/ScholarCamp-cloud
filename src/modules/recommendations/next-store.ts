import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { utcDay } from "../jobs/discovery.ts";
import { digest } from "../jobs/job.ts";
import { indiaDay } from "../placement/placement.ts";

type Choice = { source: string; title: string; minutes: number };
type Entry = Choice & { seq: number; at: string; untilDay: string };
export type Choices = { recent: Entry[]; hidden: Set<string> };
export type Decision = { request: string; basis: string; untilDay: string };
export interface NextStore {
  choices(owner: string, today: string): Choices;
  record(owner: string, session: string, expires: number, input: Decision,
    resolve: (time: number, choices: Choices) => Choice | undefined): 303 | 401 | 409;
}

function choices(db: DatabaseSync, owner: string, today: string): Choices {
  const recent = db.prepare(`SELECT seq, source, title, minutes, at, untilDay FROM dashboard_choices
    WHERE owner=? ORDER BY seq DESC LIMIT 10`).all(owner) as Entry[];
  // A date is the first UTC day the suggestion may return. A dismissal
  // hides this source occurrence even when it falls out of the visible ten.
  const hidden = new Set(db.prepare(`SELECT source FROM dashboard_choices WHERE owner=?
    AND (untilDay='' OR untilDay>?)`).all(owner, today).map(r => String(r.source)));
  return { recent, hidden };
}

export function localNext(run: <T>(fn: (db: DatabaseSync) => T) => T, directory: string, now: () => number): NextStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS dashboard_choices (
        seq INTEGER PRIMARY KEY, owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL,
        source TEXT NOT NULL, title TEXT NOT NULL, minutes INTEGER NOT NULL, at TEXT NOT NULL, untilDay TEXT NOT NULL,
        UNIQUE(owner,request)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS recent_choices ON dashboard_choices(owner,seq)`);
      return fn(db);
    });
  }

  return {
    choices: (owner, today) => access(db => choices(db, owner, today)),
    record: (owner, session, expires, input, resolve) => access(db => {
      // The dashboard opened these stores on GET. Lock all three inputs while
      // re-reading through their normal read interfaces and appending one choice.
      const jobs = join(directory, "jobs", "imports.sqlite");
      const profile = join(directory, "profiles.sqlite");
      if (!existsSync(jobs) || !existsSync(profile)) return 409;
      db.prepare("ATTACH DATABASE ? AS tracker").run(jobs);
      db.prepare("ATTACH DATABASE ? AS student").run(profile);
      db.exec("BEGIN IMMEDIATE");
      try {
        const time = now();
        if (time >= expires) return 401;
        const fingerprint = digest([session, input.request, input.basis, input.untilDay]);
        const retry = db.prepare("SELECT fingerprint FROM dashboard_choices WHERE owner=? AND request=?")
          .get(owner, input.request);
        if (retry) return retry.fingerprint === fingerprint ? 303 : 409;
        const today = utcDay(time);
        const choice = resolve(time, choices(db, owner, today));
        if (!choice) return 409;
        const at = now();
        if (at >= expires) return 401;
        if (utcDay(at) !== today || indiaDay(at) !== indiaDay(time)) return 409;
        db.prepare(`INSERT INTO dashboard_choices (owner,request,fingerprint,source,title,minutes,at,untilDay)
          VALUES (?,?,?,?,?,?,?,?)`).run(owner, input.request, fingerprint, choice.source, choice.title,
          choice.minutes, new Date(at).toISOString(), input.untilDay);
        db.exec("COMMIT");
        return 303;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
