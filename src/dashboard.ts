import type { Row } from "./application.ts";
import { ageDays, expired, utcDay, type Opportunity } from "./discovery.ts";
import { fitBasis } from "./fit.ts";
import { digest } from "./job.ts";
import type { JobStore } from "./job-store.ts";
import { completeness } from "./profile.ts";
import type { ProfileStore } from "./profile-store.ts";
import type { ResumeStore } from "./resume-store.ts";
import type { VersionStore } from "./version-store.ts";

export type Sources = { profiles: ProfileStore; resumes: ResumeStore; versions: VersionStore; jobs: JobStore };

// One candidate per opening. Tracking takes precedence over the bookmark,
// including after closure. A new Saved / Preparing attempt makes it actionable again.
export function applicationSummary(rows: Row[], saved: Opportunity[], today: string) {
  const tracked = new Set(rows.map(r => r.job.feedPost ?? r.job.id));
  const pending = [
    ...rows.filter(r => r.current.status === "Saved" || r.current.status === "Preparing")
      .map(r => ({ job: r.job, href: "/jobs/applications/" + r.id, status: r.current.status })),
    ...saved.filter(item => !tracked.has(item.feed?.post ?? item.id))
      .map(({ id, listing: { title, employer, deadline } }) => ({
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

export function nextStep(data: Dashboard) {
  const { deadlines, latest, missing, version, unreviewed, preparing, stale, submitted } = data;
  const first = deadlines[0];
  if (first && ageDays(first.job.deadline, data.today) <= 7) {
    const due = first.job.deadline === data.today ? "today" : "on " + first.job.deadline;
    return { href: first.href, label: "Review opening", title: "Check the nearest deadline",
      reason: `${first.job.title} at ${first.job.employer} closes ${due} (UTC). Verify the date with the source.` };
  }
  if (!latest) return { href: "/profile#degree", label: "Start profile", title: "Start with your degree",
    reason: "Save a few details now. You can come back to finish your profile at any time." };
  if (missing.length) return { href: "/profile#" + missing[0].field, label: "Continue profile",
    title: "Fill in a missing detail", reason: `${missing[0].label} is missing. Confirmed details can be reused in your résumé.` };
  if (!latest.confirmed) return { href: "/profile#save", label: "Review profile", title: "Confirm your profile",
    reason: "All core details are filled in. Your latest draft is still excluded from fit checks." };
  if (!version && unreviewed) return { href: "/resumes/" + unreviewed.id + "/review", label: "Review original",
    title: "Check your uploaded résumé", reason: "Your editor can reuse facts once you confirm them." };
  if (!version) return { href: "/resumes/editor", label: "Open editor", title: "Save your first résumé version",
    reason: "A saved version gives you a specific copy to export or attach to a tracking record." };
  if (preparing) return { href: preparing.href, label: "Open attempt", title: "Review your preparation",
    reason: `You started preparing for ${preparing.job.title}. Only record Applied if you submitted it elsewhere.` };
  if (stale.length) return { href: "/account/assessed", label: "Review changes", title: "Recheck a previous assessment",
    reason: "Your profile or job inputs changed. An earlier assessment needs a fresh review." };
  if (first) return { href: first.href, label: "Review opening", title: "Plan for the next deadline",
    reason: `The next known closing date is ${first.job.deadline} for ${first.job.title}.` };
  if (data.saved > data.expired && !submitted.length) return { href: "/jobs/discover?view=saved#results",
    label: "Review saved jobs", title: "Choose an opening to review", reason: "Check the requirements against your confirmed profile before deciding." };
  return { href: "/jobs/discover", label: "Explore jobs", title: "Find another opportunity",
    reason: "Filter by your skills and graduation year to find openings to save." };
}
