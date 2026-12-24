import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { digest, type Listing } from "../jobs/job.ts";
import { projects } from "../networking/network.ts";
import { facts } from "../profile/profile.ts";
import { currentContact, pinJob, revise, validate, type Change, type Referral, type Sources } from "./referral.ts";

type Input = { id: string; revision: number; request: string; change: Change };
type Result = { id: string } | { status: number; error: string; existing?: string };
export interface ReferralStore {
  list(owner: string): Referral[];
  endedCount(owner: string, contact: string, job: string): number;
  read(owner: string, id: string): Referral | undefined;
  write(owner: string, input: Input, expires: number): Result;
}

const conflict = { status: 409, error: "Details changed. Reopen the latest record and check the sources." };

function read(db: DatabaseSync, owner: string, id: string): Referral | undefined {
  const row = db.prepare("SELECT data FROM referrals WHERE owner = ? AND id = ?").get(owner, id);
  if (row) return JSON.parse(String(row.data));
}

// Recheck the exact preview inside the write lock, including the attached profile.
function current(db: DatabaseSync, owner: string, sources: Sources) {
  const job = db.prepare("SELECT listing, imported_at FROM jobs WHERE owner = ? AND id = ?")
    .get(owner, sources.job.id);
  const contact = db.prepare("SELECT data FROM network_contacts WHERE owner = ? AND id = ?")
    .get(owner, sources.contact.id);
  if (!job || !contact || !currentContact(sources, JSON.parse(String(contact.data)))) return false;
  const listing: Listing = JSON.parse(String(job.listing));
  if (digest(pinJob(sources.job.id, listing, String(job.imported_at))) !== digest(sources.job)) return false;
  const row = db.prepare(`SELECT revision, raw FROM student.manual_profiles
    WHERE owner = ? AND confirmed = 1 ORDER BY revision DESC LIMIT 1`).get(owner);
  return !!row && projects(owner, { revision: Number(row.revision), source: "manual",
    facts: facts(JSON.parse(String(row.raw))) }).some(p => digest(p) === digest(sources.project));
}

function endedCount(db: DatabaseSync, owner: string, contact: string, job: string) {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM referrals WHERE owner = ? AND contact = ? AND job = ? AND active = 0")
    .get(owner, contact, job)!.n);
}

export function localReferrals(run: <T>(fn: (db: DatabaseSync) => T) => T,
  directory: string, now: () => number): ReferralStore {
  function access<T>(fn: (db: DatabaseSync) => T) {
    return run(db => {
      db.exec(`CREATE TABLE IF NOT EXISTS referrals (
        owner TEXT NOT NULL, id TEXT NOT NULL, contact TEXT NOT NULL, job TEXT NOT NULL, data TEXT NOT NULL,
        active INTEGER GENERATED ALWAYS AS (json_extract(data, '$.reminder') IS NOT NULL) STORED,
        PRIMARY KEY(owner,id), FOREIGN KEY(owner,job) REFERENCES jobs(owner,id)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS active_referral ON referrals(owner,contact,job) WHERE active = 1;
      CREATE TABLE IF NOT EXISTS referral_requests (
        owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, target TEXT NOT NULL,
        PRIMARY KEY(owner,request), FOREIGN KEY(owner,target) REFERENCES referrals(owner,id)
      ) STRICT`);
      return fn(db);
    });
  }
  return {
    list: owner => access(db => db.prepare(`SELECT data FROM referrals
      WHERE owner = ? ORDER BY active DESC, json_extract(data, '$.reminder.due'), rowid DESC`)
      .all(owner).map(row => JSON.parse(String(row.data)))),
    endedCount: (owner, contact, job) => access(db => endedCount(db, owner, contact, job)),
    read: (owner, id) => access(db => read(db, owner, id)),
    write: (owner, input, expires) => access(db => {
      const { change, id, request, revision } = input;
      const fingerprint = digest([id, revision, change]);
      const checkSources = change.action === "plan" || change.action === "edit" ||
        (change.action === "stage" && change.target === "Requested");
      if (checkSources) db.prepare("ATTACH DATABASE ? AS student").run(join(directory, "profiles.sqlite"));
      db.exec("BEGIN IMMEDIATE");
      try {
        const time = now();
        if (expires <= time) return { status: 401, error: "Sign in again." };
        const prior = db.prepare(`SELECT fingerprint, target FROM referral_requests
          WHERE owner = ? AND request = ?`).get(owner, request);
        if (prior) return prior.fingerprint === fingerprint ? { id: String(prior.target) } : conflict;
        const error = validate(change);
        if (error) return { status: 422, error };
        const at = new Date(time).toISOString();
        let record: Referral;
        if (change.action === "plan") {
          if (id || !current(db, owner, change.sources)) return conflict;
          const { contact, job } = change.sources;
          const existing = db.prepare(`SELECT id FROM referrals
            WHERE owner = ? AND contact = ? AND job = ? AND active = 1`).get(owner, contact.id, job.id);
          if (existing) return { status: 409, error: "An active plan already links this contact and job.",
            existing: String(existing.id) };
          // A losing concurrent preview cannot turn into a new plan after the winner closes.
          if (revision !== endedCount(db, owner, contact.id, job.id)) return conflict;
          record = { ...change.sources, id: randomUUID(), revision: 1, text: change.text,
            reminder: change.reminder, history: [{ stage: "Planned", at }] };
          db.prepare("INSERT INTO referrals (owner,id,contact,job,data) VALUES (?,?,?,?,?)")
            .run(owner, record.id, contact.id, job.id, JSON.stringify(record));
        } else {
          const saved = read(db, owner, id);
          if (!saved) return { status: 404, error: "Record unavailable." };
          if (saved.revision !== revision || (checkSources && !current(db, owner, saved))) return conflict;
          const invalid = revise(saved, change, at);
          if (invalid) return { status: 422, error: invalid };
          record = saved;
          record.revision++;
          db.prepare("UPDATE referrals SET data = ? WHERE owner = ? AND id = ?")
            .run(JSON.stringify(record), owner, id);
        }
        db.prepare("INSERT INTO referral_requests (owner,request,fingerprint,target) VALUES (?,?,?,?)")
          .run(owner, request, fingerprint, record.id);
        db.exec("COMMIT");
        return { id: record.id };
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
