import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { digest } from "../jobs/job.ts";
import { questions, respond, type Action, type Round, type Snapshot, type TipSelector, type Track } from "./interview.ts";

type Summary = { id: string; title: string; started: string; finished: number };
type Result = 303 | 401 | 409;
export interface InterviewStore {
  history(owner: string, before?: string): Summary[];
  read(owner: string, id: string): Round | undefined;
  start(owner: string, id: string, source: Snapshot, track: Track, expires: number): Result;
  update(owner: string, id: string, revision: number, action: Action, text: string,
    expires: number, double?: TipSelector): Result;
}

export function localInterviews(run: <T>(fn: (db: DatabaseSync) => T) => T, directory: string,
  now: () => number): InterviewStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS interviews (
          owner TEXT NOT NULL, id TEXT NOT NULL, job TEXT NOT NULL, started TEXT NOT NULL,
          snapshot TEXT NOT NULL, questions TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
          draft TEXT NOT NULL DEFAULT '', fallback INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(owner,id), FOREIGN KEY(owner,job) REFERENCES jobs(owner,id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS interview_turns (
          owner TEXT NOT NULL, round TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 4),
          item TEXT NOT NULL, PRIMARY KEY(owner,round,ordinal),
          FOREIGN KEY(owner,round) REFERENCES interviews(owner,id)
        ) STRICT`);
      return fn(db);
    });
  }

  function read(db: DatabaseSync, owner: string, id: string): Round | undefined {
    const row = db.prepare("SELECT * FROM interviews WHERE owner=? AND id=?").get(owner, id);
    if (!row) return;
    const turns = db.prepare("SELECT item FROM interview_turns WHERE owner=? AND round=? ORDER BY ordinal")
      .all(owner, id).map(t => JSON.parse(String(t.item)));
    return { id, turns, snapshot: JSON.parse(String(row.snapshot)), questions: JSON.parse(String(row.questions)),
      revision: Number(row.revision), draft: String(row.draft), fallback: !!row.fallback, finished: !!row.finished };
  }

  function transaction(db: DatabaseSync, expires: number, write: (at: string) => Result) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const time = now();
      const result = time >= expires ? 401 : write(new Date(time).toISOString());
      if (result !== 303 || now() >= expires) return result === 303 ? 401 : result;
      db.exec("COMMIT");
      return result;
    } finally {
      if (db.isTransaction) db.exec("ROLLBACK");
    }
  }

  return {
    history: (owner, before) => access(db => db.prepare(`SELECT id, started, finished,
      json_extract(snapshot, '$.title') AS title FROM interviews
      WHERE owner=? AND (? IS NULL OR rowid < (SELECT rowid FROM interviews WHERE owner=? AND id=?))
      ORDER BY rowid DESC LIMIT 11`).all(owner, before ?? null, owner, before ?? null) as Summary[]),
    read: (owner, id) => access(db => {
      // Read the head and transcript from one snapshot even across processes.
      db.exec("BEGIN");
      try { return read(db, owner, id); } finally { db.exec("ROLLBACK"); }
    }),
    start: (owner, id, source, track, expires) => access(db => {
      db.prepare("ATTACH DATABASE ? AS student").run(join(directory, "profiles.sqlite"));
      return transaction(db, expires, at => {
        const prompts = questions(source, track);
        const previous = read(db, owner, id);
        if (previous) return digest([previous.snapshot, previous.questions]) === digest([source, prompts]) ? 303 : 409;
        const profile = db.prepare("SELECT MAX(revision) AS revision FROM student.manual_profiles WHERE owner=? AND confirmed=1")
          .get(owner);
        const job = db.prepare("SELECT listing FROM jobs WHERE owner=? AND id=?").get(owner, source.job);
        if (profile?.revision !== source.profile || !job || digest(JSON.parse(String(job.listing))) !== source.listing) return 409;
        db.prepare("INSERT INTO interviews(owner,id,job,started,snapshot,questions) VALUES (?,?,?,?,?,?)")
          .run(owner, id, source.job, at, JSON.stringify(source), JSON.stringify(prompts));
        return 303;
      });
    }),
    update: (owner, id, revision, action, text, expires, double) => access(db => transaction(db, expires, at => {
      const round = read(db, owner, id);
      if (!round || revision !== round.revision) return 409;
      const next = respond(round, action, text, at, double);
      if (!next) return 409;
      if (next.turn) db.prepare("INSERT INTO interview_turns(owner,round,ordinal,item) VALUES (?,?,?,?)")
        .run(owner, id, round.turns.length + 1, JSON.stringify(next.turn));
      db.prepare("UPDATE interviews SET draft=?,fallback=?,finished=?,revision=revision+1 WHERE owner=? AND id=?")
        .run(next.draft, Number(next.fallback), Number(next.finished), owner, id);
      return 303;
    })),
  };
}
