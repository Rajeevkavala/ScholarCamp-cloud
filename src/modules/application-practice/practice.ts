import { isDeepStrictEqual } from "node:util";
import { digest } from "../jobs/job.ts";
import type { Opportunity } from "../jobs/discovery.ts";
import { missing, validGroup, type DocumentRef, type Preview } from "./preview.ts";
import type { SavedPreview } from "./preview-store.ts";

export const destination = "ScholarCamp practice desk";

export type Practice = {
  destination: typeof destination; job: string; employer: string; draft: string; edit: number;
  answers: Preview & { document: DocumentRef };
};
export type Outcome = { state: "pending" } | { state: "confirmed"; receipt: string; snapshot: Practice };
export type PracticeEvent = { job: string; draft: string; role: string; revision: number; receipt: string };

// Rebuild from typed sources for both review and confirmation. Only the two
// explicit choices come from the saved draft, never from the confirmation POST.
export function snapshot(item: Opportunity, saved: SavedPreview, current: Preview,
  versions: DocumentRef[]): Practice | undefined {
  const { group, document } = saved.data;
  if (!validGroup(group) || !document) return;
  const selected = versions.find(v => v.id === document.id && v.revision === document.revision);
  if (!selected) return;
  const answers = { ...current, group, document: selected };
  if (missing(answers).length || !isDeepStrictEqual(saved.data, answers)) return;
  return { destination, job: item.id, employer: item.listing.employer, draft: saved.id, edit: saved.edit, answers };
}

// Independent of the ephemeral browser review. Two sessions reviewing the
// same draft revision must still contend for the same local attempt.
export function attemptKey(owner: string, job: string, draft: string, edit: number) {
  return digest(["local-practice-v1", owner, job, draft, edit]);
}
