import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { closed, decide, summary, type Attempt, type Command, type JobSnapshot, type Row } from "./application.ts";
import { digest } from "../jobs/job.ts";
import { changeDetails, empty, type Note, type Update } from "./attempt-notes.ts";

type Destination = { job: JobSnapshot; previous: string } | { id: string };
type Result = { id: string } | { error: 404 | 409 | 422; message: string };
export interface ApplicationStore {
  list(owner: string, job?: string): Row[];
  read(owner: string, id: string): Attempt | undefined;
  histories(owner: string): Attempt[];
  notes(owner: string, id?: string): Map<string, Note>;
  updateNotes(owner: string, id: string, input: Update): Result;
  write(owner: string, destination: Destination, input: Command): Result;
}

function prepare(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS applications (
      owner TEXT NOT NULL, id TEXT NOT NULL, job_id TEXT NOT NULL, attempt INTEGER NOT NULL,
      job TEXT NOT NULL, revision INTEGER NOT NULL, current TEXT NOT NULL, active INTEGER NOT NULL,
      PRIMARY KEY (owner, id), UNIQUE(owner, job_id, attempt)
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_application
      ON applications(owner, job_id) WHERE active = 1;
    CREATE TABLE IF NOT EXISTS application_events (
      owner TEXT NOT NULL, application TEXT NOT NULL, revision INTEGER NOT NULL,
      request TEXT NOT NULL, fingerprint TEXT NOT NULL, event TEXT NOT NULL,
      PRIMARY KEY(owner, application, revision), UNIQUE(owner, request),
      FOREIGN KEY(owner, application) REFERENCES applications(owner, id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS application_notes (
      owner TEXT NOT NULL, application TEXT NOT NULL, edit INTEGER NOT NULL,
      request TEXT NOT NULL, fingerprint TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(owner, application), UNIQUE(owner, request),
      FOREIGN KEY(owner, application) REFERENCES applications(owner, id)
    ) STRICT`);
}

// Keep only the current private wording and its latest retry receipt. Status
// history and the pinned job, résumé and letter associations stay untouched.
function updateNotes(db: DatabaseSync, owner: string, id: string, input: Update, at: string): Result {
  const conflict = { error: 409, message: "The attempt or private details changed. Reopen before editing again." } as const;
  const fingerprint = digest([id, input]);
  const retry = db.prepare("SELECT fingerprint FROM application_notes WHERE owner = ? AND request = ?")
    .get(owner, input.request);
  if (retry) return retry.fingerprint === fingerprint ? { id } : conflict;
  const row = db.prepare(`SELECT a.revision, n.edit, n.data,
      (SELECT MAX(attempt) FROM applications WHERE owner = a.owner AND job_id = a.job_id) AS latest, a.attempt
    FROM applications a LEFT JOIN application_notes n ON n.owner = a.owner AND n.application = a.id
    WHERE a.owner = ? AND a.id = ?`).get(owner, id);
  if (!row) return { error: 404, message: "Attempt unavailable." };
  if (row.revision !== input.revision || (row.edit ?? 0) !== input.edit || row.attempt !== row.latest) return conflict;
  const details = changeDetails(row.data ? JSON.parse(String(row.data)) : empty, input, at);
  if (typeof details === "string") return { error: 422, message: details };
  db.prepare(`INSERT INTO application_notes (owner,application,edit,request,fingerprint,data)
    VALUES (?,?,?,?,?,?) ON CONFLICT(owner,application) DO UPDATE SET edit = excluded.edit,
      request = excluded.request, fingerprint = excluded.fingerprint, data = excluded.data`)
    .run(owner, id, input.edit + 1, input.request, fingerprint, JSON.stringify(details));
  return { id };
}

function decode(row: Record<string, unknown>): Row {
  return { id: String(row.id), attempt: Number(row.attempt), revision: Number(row.revision),
    job: JSON.parse(String(row.job)), current: JSON.parse(String(row.current)) };
}

function read(db: DatabaseSync, owner: string, id: string): Attempt | undefined {
  const row = db.prepare("SELECT * FROM applications WHERE owner = ? AND id = ?").get(owner, id);
  if (!row) return;
  const events = db.prepare(`SELECT event FROM application_events WHERE owner = ? AND application = ?
    ORDER BY revision`).all(owner, id).map(e => JSON.parse(String(e.event)));
  return { ...decode(row), events };
}

function record(db: DatabaseSync, owner: string, dest: Destination, input: Command, at: string): Result {
  // Fingerprint the submitted command, excluding mutable bookmark and clock data.
  // Look up a receipt before the revision check so an exact retry stays safe even
  // if another event or a later attempt has since been recorded.
  const creating = "job" in dest;
  const fingerprint = digest([creating ? ["new", dest.job.id, dest.previous] : ["event", dest.id], input]);
  const retry = db.prepare("SELECT application, fingerprint FROM application_events WHERE owner = ? AND request = ?")
    .get(owner, input.request);
  if (retry) return retry.fingerprint === fingerprint ? { id: String(retry.application) }
    : { error: 409, message: "This request was already used for a different change." };

  const existing = creating ? undefined : read(db, owner, dest.id);
  if (!creating && !existing) return { error: 404, message: "Attempt unavailable." };
  const job = creating ? dest.job : existing!.job;
  const latest = db.prepare(`SELECT id, revision, attempt, active, json_extract(current, '$.date') AS date FROM applications
    WHERE owner = ? AND job_id = ? ORDER BY attempt DESC LIMIT 1`).get(owner, job.id);
  const conflict = { error: 409, message: "This attempt changed or another attempt exists. Reopen the tracker." } as const;
  if (input.revision !== Number(latest?.revision ?? 0)) return conflict;
  if (creating) {
    if (latest ? latest.active || dest.previous !== latest.id || input.action !== "retry"
      : dest.previous !== "" || input.action !== "start") return conflict;
  } else if (latest?.id !== dest.id) return conflict;

  const history = existing?.events ?? [];
  const event = decide(history, input, at);
  if (typeof event === "string") return { error: 422, message: event };
  if (creating && latest && event.step.date < String(latest.date)) {
    return { error: 422, message: "Start the new attempt on or after the last attempt closed." };
  }
  if (existing && existing.attempt > 1 && event.kind === "correct" && event.step.status === "Saved") {
    const previous = db.prepare(`SELECT json_extract(current, '$.date') AS date FROM applications
      WHERE owner = ? AND job_id = ? AND attempt = ?`).get(owner, job.id, existing.attempt - 1);
    if (previous && event.step.date < String(previous.date)) {
      return { error: 422, message: "Keep the start date on or after the previous attempt closed." };
    }
  }
  const current = summary([...history, event]);
  const active = Number(!closed(current.status));
  // Guard both creation and reversal of a closing event across snapshots.
  if (active && job.feedPost && db.prepare(`SELECT 1 FROM applications WHERE owner = ? AND active = 1
      AND job_id <> ? AND json_extract(job, '$.feedPost') = ?`).get(owner, job.id, job.feedPost)) {
    return { error: 409, message: "This post is already tracked under another snapshot. Open the tracker." };
  }
  const id = existing?.id ?? randomUUID();
  if (creating) {
    db.prepare(`INSERT INTO applications (owner,id,job_id,attempt,job,revision,current,active)
      VALUES (?,?,?,?,?,?,?,?)`).run(owner, id, job.id, Number(latest?.attempt ?? 0) + 1,
      JSON.stringify(job), event.revision, JSON.stringify(current), active);
  } else {
    const updated = db.prepare(`UPDATE applications SET revision = ?, current = ?, active = ?
      WHERE owner = ? AND id = ? AND revision = ?`)
      .run(event.revision, JSON.stringify(current), active, owner, id, input.revision);
    if (!updated.changes) return conflict;
  }
  db.prepare(`INSERT INTO application_events (owner,application,revision,request,fingerprint,event)
    VALUES (?,?,?,?,?,?)`).run(owner, id, event.revision, input.request, fingerprint, JSON.stringify(event));
  return { id };
}

export function localApplications(run: <T>(fn: (db: DatabaseSync) => T) => T, now: () => number): ApplicationStore {
  function transaction<T>(write: boolean, operation: (db: DatabaseSync) => T) {
    return run(db => {
      prepare(db);
      db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
      try {
        const result = operation(db);
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
  }
  return {
    list: (owner, job) => transaction(false, db => db.prepare(`SELECT * FROM applications WHERE owner = ?
      AND (? IS NULL OR job_id = ?) ORDER BY rowid DESC`).all(owner, job ?? null, job ?? null).map(decode)),
    read: (owner, id) => transaction(false, db => read(db, owner, id)),
    // Read the owner's tracker histories in one snapshot. Exclude notes,
    // correction reasons and all practice tables from the progress report.
    histories: owner => transaction(false, db => db.prepare(`SELECT a.*,
      (SELECT json_group_array(json_remove(e.event, '$.reason') ORDER BY e.revision)
       FROM application_events e WHERE e.owner=a.owner AND e.application=a.id) AS events
      FROM applications a WHERE a.owner=? ORDER BY a.rowid DESC`).all(owner)
      .map(row => ({ ...decode(row), events: JSON.parse(String(row.events)) }))),
    notes: (owner, id) => transaction(false, db => {
      const rows = db.prepare(`SELECT application, edit, data FROM application_notes
        WHERE owner = ? AND (? IS NULL OR application = ?)`).all(owner, id ?? null, id ?? null);
      return new Map(rows.map(row => [String(row.application),
        { edit: Number(row.edit), data: JSON.parse(String(row.data)) }]));
    }),
    updateNotes: (owner, id, input) => transaction(true, db =>
      updateNotes(db, owner, id, input, new Date(now()).toISOString())),
    write: (owner, dest, input) => transaction(true, db => record(db, owner, dest, input, new Date(now()).toISOString())),
  };
}
