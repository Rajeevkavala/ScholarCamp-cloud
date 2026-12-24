import type { Row } from "../applications/application.ts";
import { expired, utcDay, type Opportunity } from "../jobs/discovery.ts";
import { fitBasis } from "../candidate-fit/fit.ts";
import { digest } from "../jobs/job.ts";
import type { JobStore } from "../jobs/job-store.ts";
import { completeness } from "../profile/profile.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { ResumeStore } from "../resumes/resume-store.ts";
import type { VersionStore } from "../resumes/version-store.ts";

export type Sources = { profiles: ProfileStore; resumes: ResumeStore; versions: VersionStore; jobs: JobStore };

// One candidate per opening. Tracking takes precedence over the bookmark,
// including after closure. A new Saved / Preparing attempt makes it actionable again.
export function applicationSummary(rows: Row[], saved: Opportunity[], today: string) {
  const tracked = new Set(rows.map(r => r.job.feedPost ?? r.job.id));
  const pending = [
    ...rows.filter(r => r.current.status === "Saved" || r.current.status === "Preparing")
      .map(r => ({ job: r.job, revision: r.revision, manual: !!r.job.importedAt && !r.job.feedPost,
        href: "/jobs/applications/" + r.id, status: r.current.status })),
    ...saved.filter(item => !tracked.has(item.feed?.post ?? item.id))
      .map(({ id, importedAt, feed, listing: { title, employer, deadline } }) => ({
        manual: !!importedAt && !feed, revision: 0,
        job: { id, title, employer, deadline }, href: "/jobs/discover/" + id + "?view=saved", status: "Bookmark",
      })),
  ];
  const deadlines = pending.filter(p => p.job.deadline && p.job.deadline >= today)
    .sort((a, b) => a.job.deadline.localeCompare(b.job.deadline) || a.job.id.localeCompare(b.job.id));
  const unknown = pending.filter(p => !p.job.deadline).length;
  // P13 already folds corrections and reversals into the effective applied date.
  // Each row represents one distinct attempt, even if its current status is closed.
  const submitted = rows.filter(r => r.current.appliedOn !== null)
    .sort((a, b) => b.current.appliedOn!.localeCompare(a.current.appliedOn!));
  return { submitted, deadlines, unknown, past: pending.length - unknown - deadlines.length,
    preparing: pending.find(p => p.status === "Preparing" && (!p.job.deadline || p.job.deadline >= today)) };
}

export function dashboard(owner: string, now: number, { profiles, resumes, versions, jobs }: Sources) {
  const today = utcDay(now);
  const latest = profiles.latest(owner);
  const profile = latest?.confirmed ? latest.revision : profiles.confirmed(owner)?.revision;
  const { total, missing } = completeness(latest?.raw ?? {});
  const version = versions.list(owner)[0];
  const documents = resumes.list(owner);
  const unreviewed = documents.find(d => d.status !== "confirmed");
  const saved = jobs.bookmarks(owner);
  const active = saved.filter(s => !expired(s.listing, today));
  const work = applicationSummary(jobs.applications.list(owner), saved, today);
  const fits = jobs.recordedFits(owner).map(({ id, listing, review, basis }) => ({
    id, title: listing.title, employer: listing.employer, basis,
    current: fitBasis(owner, id, digest(listing), review, profile) === basis,
  }));
  const assessed = fits.filter(f => f.current);
  const stale = fits.filter(f => !f.current);
  return { today, latest, profile, total, missing, version, unreviewed, originals: documents.length,
    saved: saved.length, expired: saved.length - active.length, assessed, stale, ...work };
}

export type Dashboard = ReturnType<typeof dashboard>;
