import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { privateDatabase } from "../../core/database/private-database.ts";
import type { Content, Role } from "./social.ts";

type Entry = { id: string; revision: number; restored: number | null };
export type Version = Entry & Content;
export type Write = { request: string; base: string; fingerprint: string } &
  ({ content: Content } | { restore: string });
export interface SocialStore {
  history(owner: string, role: Role): Entry[];
  read(owner: string, role: Role, id: string): Version | undefined;
  append(owner: string, role: Role, input: Write, expires: number): string | undefined;
}

export function localSocial(directory = ".scholarcamp-demo", now = Date.now): SocialStore {
  function access<T>(operation: (db: DatabaseSync) => T) {
    const db = privateDatabase(directory, "social", "profiles.sqlite");
    try {
      db.exec(`PRAGMA busy_timeout = 1000;
        CREATE TABLE IF NOT EXISTS social_versions (
          owner TEXT NOT NULL, role TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
          revision INTEGER NOT NULL, restored INTEGER, content TEXT NOT NULL,
          request TEXT NOT NULL, fingerprint TEXT NOT NULL,
          PRIMARY KEY(owner,role,revision), UNIQUE(owner,request)
        ) STRICT`);
      return operation(db);
    } finally {
      db.close();
    }
  }

  return {
    history: (owner, role) => access(db => db.prepare(`SELECT id, revision, restored FROM social_versions
      WHERE owner = ? AND role = ? ORDER BY revision DESC`).all(owner, role) as Entry[]),
    read: (owner, role, id) => access(db => {
      const row = db.prepare(`SELECT id, revision, restored, content FROM social_versions
        WHERE owner = ? AND role = ? AND id = ?`).get(owner, role, id);
      if (row) return { id, revision: Number(row.revision), restored: row.restored as number | null,
        ...JSON.parse(String(row.content)) };
    }),
    append: (owner, role, input, expires) => access(db => {
      if ("content" in input) db.prepare("ATTACH DATABASE ? AS student").run(join(directory, "profiles.sqlite"));
      db.exec("BEGIN IMMEDIATE");
      try {
        if (expires <= now()) return;
        const previous = db.prepare(`SELECT id, fingerprint FROM social_versions
          WHERE owner = ? AND request = ?`).get(owner, input.request);
        if (previous) return previous.fingerprint === input.fingerprint ? String(previous.id) : undefined;
        const head = db.prepare(`SELECT id, revision FROM social_versions
          WHERE owner = ? AND role = ? ORDER BY revision DESC LIMIT 1`).get(owner, role);
        if ((head?.id ?? "") !== input.base) return;

        let restored = null;
        let payload: string;
        if ("restore" in input) {
          const row = db.prepare(`SELECT revision, content FROM social_versions
            WHERE owner = ? AND role = ? AND id = ?`).get(owner, role, input.restore);
          if (!row || row.revision === head?.revision) return;
          restored = Number(row.revision);
          payload = String(row.content);
        } else {
          // Hold the profile writer lock through the commit so a concurrent
          // confirmation cannot change the source underneath a selected line.
          const profile = db.prepare(`SELECT MAX(revision) AS revision FROM student.manual_profiles
            WHERE owner = ? AND confirmed = 1`).get(owner);
          if ((profile?.revision ?? 0) !== input.content.profile) return;
          payload = JSON.stringify(input.content);
        }
        const id = randomUUID();
        db.prepare(`INSERT INTO social_versions (owner,role,id,revision,restored,content,request,fingerprint)
          VALUES (?,?,?,?,?,?,?,?)`).run(owner, role, id, Number(head?.revision ?? 0) + 1, restored,
            payload, input.request, input.fingerprint);
        db.exec("COMMIT");
        return id;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    }),
  };
}
