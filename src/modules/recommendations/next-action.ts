import { calendarDay } from "../applications/attempt-notes.ts";
import type { Dashboard } from "../dashboard/dashboard.ts";
import { digest } from "../jobs/job.ts";
import type { Choices } from "./next-store.ts";
import { indiaDay, questions, topics as practiceTopics, type Question } from "../placement/placement.ts";
import type { Progress } from "../placement/placement-store.ts";
import { costs } from "../placement/prep-track.ts";
import { dueReviews } from "../analytics/progress.ts";
import { roles, topics, type Skill } from "../learning/study-catalog.ts";
import { available, dayAt, summary } from "../learning/study.ts";
import type { StudyStore, Version } from "../learning/study-store.ts";

type Context = Pick<Dashboard, "today" | "profile" | "deadlines">;
type Step = { title: string; reason: string; href: string; label: string };
type Work = { source: string; revision: number; minutes: number; role: string; budget: string };
export type Suggestion = Step & { work?: Work };
export type Panel = { step: Suggestion; choices: Choices; form?: { request: string; basis: string } };

// Only explicit curriculum links. A miss can break a tie among approved gaps,
// but neither a miss nor an absent profile entry creates a gap.
const links: Partial<Record<Question["topic"], Skill>> = {
  oop: "java", sql: "sql", dbms: "sql", dsa: "algorithms", networks: "networks", os: "linux",
};

const settings = { href: "/study#settings", label: "Review weekly plan" };

export function onboarding(d: Dashboard): Step {
  if (!d.latest) return { href: "/profile#degree", label: "Start profile", title: "Start with your degree",
    reason: "Save a few details now. Then choose your target and daily minutes in the weekly plan." };
  if (!d.latest.confirmed && !d.profile) {
    const first = d.missing[0];
    if (first) return { href: "/profile#" + first.field, label: "Continue profile", title: "Fill in a missing detail",
      reason: first.label + " is missing. You can confirm just the details you know." };
    return { href: "/profile#save", label: "Review profile", title: "Confirm your profile",
      reason: "Confirm your draft before you review your skills in the weekly plan." };
  }
  return { ...settings, title: "Choose a role and daily limit",
    reason: "Approve your target, gaps and seven daily limits to get a suggestion that fits." };
}

export function choose(d: Context, version: Version, scores: Progress[], counts: Map<string, number>,
  india: string, hidden: Set<string>): Suggestion {
  const { today } = d;
  const { plan } = version;
  const role = roles[plan.role];
  const day = summary(plan).week.find(item => item.date === today);
  if (!day) return { ...settings, title: "Choose a week that includes today",
    reason: `Your approved ${role.title} plan has no limit for ${today} UTC. Review the start date and minutes.` };
  // Planned work is an alternative for this one slot, never added to today's schedule.
  const practice = questions.reduce((sum, q) => sum + costs[q.difficulty] * (counts.get(q.id) ?? 0), 0);
  const left = Math.max(0, day.left - practice);
  const budget = `${left} min left on ${today} UTC · ${day.limit} approved, ${day.spent} marked in your plan, ${practice} estimated for practice attempts.`;
  if (!left) return { ...settings, title: "No minutes remaining today", reason: budget };
  if (plan.profile !== (d.profile ?? 0)) return { ...settings, title: "Review your changed profile",
    reason: "Your confirmed profile changed. Check the skill evidence and approve your plan again." };

  function fits(source: string, minutes: number) {
    return minutes <= left && !hidden.has(source);
  }
  function work(source: string, revision: number, minutes: number): Work {
    return { source, revision, minutes, budget, role: role.title };
  }
  // P14 has already folded closures, corrections and retries, sorted by date and job ID.
  for (const item of d.deadlines) {
    const { job, href, status } = item;
    const source = "attempt:" + href;
    if (!item.manual || status === "Bookmark" || !calendarDay(job.deadline) ||
        job.deadline < today || job.deadline > dayAt(today, 6) || !fits(source, 5)) continue;
    return { title: "Check the date for " + job.title, href, label: "Review opening",
      reason: `Tracker · ${status} at ${job.employer}. Your unverified entry lists ${job.deadline} UTC within the next seven days including today. Check the date and remaining steps locally.`,
      work: work(source, item.revision, 5) };
  }

  const due = dueReviews(scores, india);
  const related = scores.flatMap(score => {
    const q = questions.find(question => question.id === score.question);
    const skill = q && links[q.topic];
    return q && skill && role.skills.includes(skill) && score.attempts ? [{ q, score, skill }] : [];
  });
  related.sort((a, b) => a.score.due.localeCompare(b.score.due) || a.q.id.localeCompare(b.q.id));
  for (const { q, score, skill } of related) {
    const source = `review:${q.id}:${score.attempts}:${score.due}`;
    const minutes = costs[q.difficulty];
    if (!due.has(q.id) || !fits(source, minutes)) continue;
    return { title: "Revisit “" + q.title + "”", label: "Open practice review", href: "/placement/" + q.id + "/retry",
      reason: `Placement practice · due ${score.due} IST. ${practiceTopics[q.topic]} connects to ${topics[skill].name} in your ${role.title} plan. Try the question again.`,
      work: work(source, score.revision, minutes) };
  }

  const missed = new Set(related.filter(r => r.score.lastRight === 0).map(r => r.skill));
  const lessons = day.scheduled.filter(unit => available(plan, unit, today)).sort((a, b) =>
    Number(missed.has(b.skill)) - Number(missed.has(a.skill)) ||
    role.skills.indexOf(a.skill) - role.skills.indexOf(b.skill) || a.id.localeCompare(b.id));
  for (const unit of lessons) {
    // A replan can move the same unfinished lesson to a new week.
    const source = `lesson:${plan.role}:${unit.id}`;
    if (!fits(source, unit.minutes)) continue;
    const miss = related.find(r => r.skill === unit.skill && r.score.lastRight === 0);
    const evidence = miss ? `You missed “${miss.q.title}” on your latest attempt.`
      : "This is the first eligible gap in your role order.";
    return { title: topics[unit.skill].name + " · " + unit.step, href: `/study#lesson-${unit.skill}-${unit.step}`,
      label: "Open study task", reason: `Weekly plan V${version.revision} · confirmed gap. ${evidence} ${unit.objective}`,
      work: work(source, version.revision, unit.minutes) };
  }
  if (plan.evidence.every(e => e.choice === "unknown")) return { ...settings, title: "Check one skill for " + role.title,
    reason: "No gaps confirmed. Review the first skill and leave uncertain abilities open. " + budget };
  return { ...settings, title: "No eligible task fits right now",
    reason: budget + " Check your plan for deferred, missed or future work." };
}

export function panel(owner: string, session: string, request: string, time: number, d: Context,
  version: Version, study: StudyStore, choices: Choices): Panel {
  const india = indiaDay(time);
  const step = choose(d, version, study.placement.list(owner), study.placement.countsOn(owner, d.today), india, choices.hidden);
  const basis = digest(["next", owner, session, request, version.id, d.today, india, choices.recent[0]?.seq, step]);
  return { step, choices, form: step.work ? { request, basis } : undefined };
}
