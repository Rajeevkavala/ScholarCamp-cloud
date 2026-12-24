import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { privateDatabase } from "../../core/database/private-database.ts";
import type { DocumentReview, Review } from "./resume-facts.ts";

export const maxBytes = 4 * 1024 * 1024;
export const mediaTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export type Format = keyof typeof mediaTypes;
export type Resume = {
  id: string; name: string; format: Format; size: number; created: string; status: "pending" | Review["state"];
};
export interface ResumeStore {
  list(owner: string): Resume[];
  save(owner: string, name: string, format: Format, bytes: Buffer): string;
  download(owner: string, id: string): { format: Format; bytes: Uint8Array } | undefined;
  review(owner: string, id: string): DocumentReview | undefined;
  writeReview(owner: string, id: string, version: number, review: Review): string | false;
  confirmedReviews(owner: string): { id: string; review: Review }[];
}

export function localResumes(directory = ".scholarcamp-demo"): ResumeStore {
  function withDatabase<T>(operation: (db: DatabaseSync) => T): T {
    const db = privateDatabase(directory, "intake", "resumes.sqlite");
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS resumes (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
        format TEXT NOT NULL CHECK(format IN ('pdf','docx')), created TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', original BLOB NOT NULL,
        size INTEGER NOT NULL CHECK(size = length(original) AND size BETWEEN 1 AND ${maxBytes})
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resumes_by_owner ON resumes(owner, created DESC);
      CREATE TABLE IF NOT EXISTS resume_reviews (
        owner TEXT NOT NULL, document TEXT NOT NULL, version INTEGER NOT NULL,
        payload TEXT NOT NULL, PRIMARY KEY(owner, document)
      ) STRICT`);
      return operation(db);
    } finally {
      db.close();
    }
  }

  return {
    list(owner) {
      return withDatabase(db => db.prepare(`SELECT id, name, format, created,
        COALESCE(json_extract(payload, '$.state'), status) AS status, size
        FROM resumes r LEFT JOIN resume_reviews v ON v.owner = r.owner AND v.document = r.id
        WHERE r.owner = ? ORDER BY created DESC, id`).all(owner) as Resume[]);
    },
    save(owner, name, format, bytes) {
      const id = randomUUID();
      // One atomic insert owns both metadata and bytes. No staging files to clean up.
      withDatabase(db => db.prepare(`INSERT INTO resumes
        (id, owner, name, format, created, original, size) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, owner, name, format, new Date().toISOString(), bytes, bytes.byteLength));
      return id;
    },
    download(owner, id) {
      return withDatabase(db => db.prepare(`SELECT format, original AS bytes FROM resumes
        WHERE owner = ? AND id = ?`).get(owner, id) as ReturnType<ResumeStore["download"]>);
    },
    review(owner, id) {
      return withDatabase(db => {
        // A separate manual workspace also works when intake rejected the original.
        const row = db.prepare("SELECT version, payload FROM resume_reviews WHERE owner = ? AND document = ?")
          .get(owner, id);
        const document = id === "manual" || (id.startsWith("paste-") && row) ? { name: "Pasted text" }
          : db.prepare("SELECT name FROM resumes WHERE owner = ? AND id = ?").get(owner, id);
        if (!document) return;
        return { name: String(document.name), version: Number(row?.version ?? 0),
          review: row && JSON.parse(String(row.payload)) };
      });
    },
    writeReview(owner, id, version, review) {
      // Compare and save one whole review. Retries cannot replace a confirmation.
      const target = id === "manual" ? "paste-" + randomUUID() : id;
      const written = withDatabase(db => db.prepare(`INSERT INTO resume_reviews (owner, document, version, payload)
        SELECT ?, ?, ?, ?
        WHERE (? = 'manual' OR EXISTS (SELECT 1 FROM resumes WHERE owner = ? AND id = ?)
          OR EXISTS (SELECT 1 FROM resume_reviews WHERE owner = ? AND document = ?))
        AND COALESCE((SELECT version FROM resume_reviews WHERE owner = ? AND document = ?), 0) = ?
        ON CONFLICT(owner, document) DO UPDATE SET version = excluded.version, payload = excluded.payload
        WHERE json_extract(resume_reviews.payload, '$.state') != 'confirmed'`)
        .run(owner, target, version + 1, JSON.stringify(review), id, owner, id,
          owner, target, owner, target, version).changes === 1);
      return written ? target : false;
    },
    confirmedReviews(owner) {
      return withDatabase(db => db.prepare(`SELECT document, payload FROM resume_reviews
        WHERE owner = ? AND json_extract(payload, '$.state') = 'confirmed' ORDER BY document`)
        .all(owner).map(row => ({ id: String(row.document), review: JSON.parse(String(row.payload)) })));
    },
  };
}
