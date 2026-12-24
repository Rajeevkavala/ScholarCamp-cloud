import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { calendarDay } from "../applications/attempt-notes.ts";
import { digest } from "../jobs/job.ts";
import { keyFor } from "./placement-keys.ts";
import { indiaDay, nextDate, responseFor, type Question } from "./placement.ts";

export type Progress = {
  question: string; revision: number; bookmark: number; due: string;
  attempts: number; correct: number; lastRight: number | null;
};
export type Attempt = { id: string; ordinal: number; response: string; right: number; at: string };
export type Change =
  | { action: "answer" | "retry"; response: string }
  | { action: "schedule"; due: string }
  | { action: "bookmark" | "unbookmark" | "clear" };
type Input = { request: string; revision: number; change: Change };
export interface PlacementStore {
  list(owner: string): Progress[];
  countsOn(owner: string, utcDate: string): Map<string, number>;
  history(owner: string, question: string, id?: string): Attempt[];
  write(owner: string, question: Question, input: Input, expires: number): string | 409 | 422 | 401;
}

export function initial(question: string): Progress {
  return { question, revision: 0, bookmark: 0, due: "", attempts: 0, correct: 0, lastRight: null };
}

export function localPlacement(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): PlacementStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS placement_state (
        owner TEXT NOT NULL, question TEXT NOT NULL, revision INTEGER NOT NULL,
        bookmark INTEGER NOT NULL, due TEXT NOT NULL, PRIMARY KEY(owner,question)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS placement_answers (
        owner TEXT NOT NULL, question TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
        ordinal INTEGER NOT NULL, response TEXT NOT NULL, correct INTEGER NOT NULL, at TEXT NOT NULL,
        PRIMARY KEY(owner,question,ordinal)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS placement_requests (
        owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, path TEXT NOT NULL,
        PRIMARY KEY(owner,request)
      ) STRICT`);
      return fn(db);
    });
  }

  // Derive counts from immutable responses. Bookmarks and date changes never
  // create attempts, and multiple correct attempts still represent one question.
  const scores = `SELECT s.question, s.revision, s.bookmark, s.due, COUNT(a.ordinal) AS attempts,
    COALESCE(SUM(a.correct),0) AS correct,
    (SELECT correct FROM placement_answers WHERE owner=s.owner AND question=s.question
      ORDER BY ordinal DESC LIMIT 1) AS lastRight
    FROM placement_state s LEFT JOIN placement_answers a ON a.owner=s.owner AND a.question=s.question
    WHERE s.owner=?`;

  return {
    list: owner => access(db => db.prepare(scores + " GROUP BY s.question").all(owner) as Progress[]),
    countsOn: (owner, date) => access(db => new Map(db.prepare(`SELECT question, COUNT(*) AS n
      FROM placement_answers WHERE owner=? AND substr(at,1,10)=? GROUP BY question`)
      .all(owner, date).map(row => [String(row.question), Number(row.n)]))),
    // The selected attempt and up to ten predecessors. The last link opens
    // the next slice without a client-supplied offset.
    history: (owner, question, id) => access(db => db.prepare(`SELECT id,ordinal,response,correct AS "right",at
      FROM placement_answers WHERE owner=? AND question=? AND
      (? IS NULL OR ordinal <= (SELECT ordinal FROM placement_answers WHERE owner=? AND question=? AND id=?))
      ORDER BY ordinal DESC LIMIT 11`).all(owner, question, id ?? null, owner, question, id ?? null) as Attempt[]),
    write: (owner, question, input, expires) => access(db => {
      const { id } = question;
      const { request, revision, change } = input;
      const fingerprint = digest([id, revision, change]);
      db.exec("BEGIN IMMEDIATE");
      try {
        const time = now();
        if (time >= expires) return 401;
        const retry = db.prepare(`SELECT fingerprint,path FROM placement_requests
          WHERE owner=? AND request=?`).get(owner, request);
        if (retry) return retry.fingerprint === fingerprint ? String(retry.path) : 409;
        const row = db.prepare(scores + " AND s.question=? GROUP BY s.question").get(owner, id) as Progress | undefined;
        const state = row ?? initial(id);
        if (state.revision !== revision) return 409;
        const today = indiaDay(time);
        let path = "/placement/" + id;
        switch (change.action) {
          case "answer":
          case "retry": {
            if ((change.action === "answer") !== (state.attempts === 0)) return 409;
            const response = responseFor(question, change.response);
            if (!response) return 422;
            const correct = response === keyFor(question).answer.toLowerCase();
            const attempt = randomUUID();
            db.prepare(`INSERT INTO placement_answers (owner,question,id,ordinal,response,correct,at)
              VALUES (?,?,?,?,?,?,?)`).run(owner, id, attempt, state.attempts + 1, response,
                Number(correct), new Date(time).toISOString());
            state.due = correct ? "" : nextDate(today);
            path += "/attempt/" + attempt;
            break;
          }
          case "bookmark":
          case "unbookmark":
            state.bookmark = Number(change.action === "bookmark");
            break;
          case "schedule":
            if (!state.attempts || !calendarDay(change.due) || change.due < today || change.due > "2099-12-31") return 422;
            state.due = change.due;
            break;
          case "clear":
            if (!state.due) return 409;
            state.due = "";
            break;
        }
        db.prepare(`INSERT INTO placement_state (owner,question,revision,bookmark,due) VALUES (?,?,?,?,?)
          ON CONFLICT(owner,question) DO UPDATE SET revision=excluded.revision,
            bookmark=excluded.bookmark, due=excluded.due`).run(owner, id, revision + 1, state.bookmark, state.due);
        db.prepare(`INSERT INTO placement_requests (owner,request,fingerprint,path)
          VALUES (?,?,?,?)`).run(owner, request, fingerprint, path);
        db.exec("COMMIT");
        return path;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
