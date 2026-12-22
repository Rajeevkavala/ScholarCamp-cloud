import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { revise, type Contact, type Change, type Summary } from "./network.ts";

type Input = {
  id: string; draft: string; revision: number; request: string; fingerprint: string; change: Change;
};
type Result = { path: string } | { status: number; error: string; existing?: string };
export interface NetworkStore {
  list(owner: string): Summary[];
  read(owner: string, id: string): Contact | undefined;
  write(owner: string, input: Input, expires: number): Result;
}

function read(db: DatabaseSync, owner: string, id: string): Contact | undefined {
  const row = db.prepare("SELECT data FROM network_contacts WHERE owner = ? AND id = ?").get(owner, id);
  if (row) return JSON.parse(String(row.data));
}

const stale = { status: 409, error: "This form is out of date. Reopen the contact and review the latest details." };
const missing = { status: 404, error: "Record unavailable." };

export function localNetwork(run: <T>(fn: (db: DatabaseSync) => T) => T,
  directory: string, now: () => number): NetworkStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS network_contacts (
        owner TEXT NOT NULL, id TEXT NOT NULL, code TEXT, job TEXT, data TEXT NOT NULL,
        PRIMARY KEY(owner,id), UNIQUE(owner,code), FOREIGN KEY(owner,job) REFERENCES jobs(owner,id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS network_requests (
        owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT, target TEXT, path TEXT,
        PRIMARY KEY(owner,request)
      ) STRICT`);
      return fn(db);
    });
  }
  return {
    list: owner => access(db => db.prepare(`SELECT id, json_extract(data,'$.alias') AS alias,
      json_extract(data,'$.company') AS company, json_extract(data,'$.due') AS due,
      json_extract(data,'$.completed') AS completed FROM network_contacts WHERE owner = ?
      ORDER BY rowid DESC`).all(owner) as Summary[]),
    read: (owner, id) => access(db => read(db, owner, id)),
    write: (owner, input, expires) => access(db => {
      const { id, request, change, fingerprint } = input;
      if (change.action === "save") db.prepare("ATTACH DATABASE ? AS student").run(join(directory, "profiles.sqlite"));
      db.exec("BEGIN IMMEDIATE");
      try {
        const time = now();
        if (expires <= time) return { status: 401, error: "Sign in again." };
        const prior = db.prepare(`SELECT fingerprint, path FROM network_requests
          WHERE owner = ? AND request = ?`).get(owner, request);
        if (prior) return prior.fingerprint === fingerprint ? { path: String(prior.path) } : stale;

        const contact: Contact | undefined = change.action === "add"
          ? { ...change.fields, id: randomUUID(), revision: 0, due: "", completed: "", drafts: [] }
          : read(db, owner, id);
        const draft = contact?.drafts.find(d => d.id === input.draft);
        if (!contact || (input.draft && !draft)) return missing;
        if (contact.revision !== input.revision) return stale;
        if (change.action === "save") {
          // Lock the confirmed source through commit, including edits to a saved draft.
          const latest = db.prepare(`SELECT MAX(revision) AS revision FROM student.manual_profiles
            WHERE owner = ? AND confirmed = 1`).get(owner);
          if (change.project.revision !== latest?.revision ||
              (draft && (draft.kind !== change.kind || draft.project.key !== change.project.key))) return stale;
        }
        const error = revise(contact, draft, change, new Date(time).toISOString());
        if (error) return { status: 422, error };
        const path = "/network/" + contact.id;
        let next = path;
        if (change.action === "delete") {
          db.prepare("DELETE FROM network_contacts WHERE owner = ? AND id = ?").run(owner, id);
          // Keep only spent request IDs so a late add cannot resurrect deleted data.
          db.prepare(`UPDATE network_requests SET fingerprint = NULL, target = NULL, path = NULL
            WHERE owner = ? AND target = ?`).run(owner, id);
          next = "/network";
        } else {
          const { code, job } = contact;
          if (job && !db.prepare("SELECT 1 FROM jobs WHERE owner = ? AND id = ?").get(owner, job)) return missing;
          const other = code && db.prepare(`SELECT id FROM network_contacts
            WHERE owner = ? AND code = ? AND id <> ?`).get(owner, code, contact.id);
          if (other) return { status: 409, error: "That confirmed code already belongs to a contact. Nothing changed.",
            existing: String(other.id) };
          contact.revision++;
          db.prepare(`INSERT INTO network_contacts (owner,id,code,job,data) VALUES (?,?,?,?,?)
            ON CONFLICT(owner,id) DO UPDATE SET code = excluded.code, job = excluded.job, data = excluded.data`)
            .run(owner, contact.id, code || null, job || null, JSON.stringify(contact));
          if (change.action === "remove") {
            db.prepare(`UPDATE network_requests SET fingerprint = NULL, path = NULL
              WHERE owner = ? AND target = ? AND path = ?`).run(owner, id, path + "/" + input.draft);
          } else if (draft || change.action === "save") {
            next += "/" + (draft ?? contact.drafts.at(-1)!).id;
          }
        }
        db.prepare(`INSERT INTO network_requests (owner,request,fingerprint,target,path)
          VALUES (?,?,?,?,?)`).run(owner, request, fingerprint, change.action === "delete" ? null : contact.id, next);
        db.exec("COMMIT");
        return { path: next };
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
