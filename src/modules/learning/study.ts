import { calendarDay } from "../applications/attempt-notes.ts";
import { termKey } from "../ats/coverage.ts";
import { utcDay } from "../jobs/discovery.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { catalog, lessons, roles, topics, type Lesson, type Role, type Skill } from "./study-catalog.ts";

type Profile = ReturnType<ProfileStore["confirmed"]>;
export const choices = { unknown: "Unsure · leave open", covered: "Already covered · leave out", gap: "I confirm a gap" };
type Evidence = { skill: Skill; source: string; choice: keyof typeof choices };
export type Settings = { role: Role; start: string; minutes: number[]; profile: number; evidence: Evidence[] };
type Completion = { lesson: Lesson; at: string; role: Role; profile: number; evidence: Evidence };
type Slot = { id: string; date: string };
export type Plan = Settings & {
  catalog: string; slots: Slot[]; completed: Completion[]; skipped: string[];
};
export type Update = { plan: Plan; reason: string };
export const budgetKeys = Array.from({ length: 7 }, (_, i) => "day" + i);
export const dayAt = (start: string, i: number) => utcDay(Date.parse(start) + i * 86400000);

export function evidenceFor(role: Role, profile: Profile): Evidence[] {
  return roles[role].skills.map(skill => {
    const matches = profile?.facts.skills?.filter(s => termKey(s.name) === termKey(topics[skill].name)) ?? [];
    const levels = [...new Set(matches.map(s => s.proficiency))];
    const source = levels.length > 1 ? "Uncertain · conflicting profile levels"
      : levels.length === 1 ? `Listed · ${levels[0]}` : "Unknown · no exact confirmed entry";
    return { skill, source, choice: "unknown" };
  });
}

export function settings(role: Role, profile: Profile, input: Record<string, string>): Settings | string {
  if (input.approve !== "yes") return "Confirm the choices before making a plan.";
  if (!calendarDay(input.start) || !input.start.startsWith("20")) return "Choose a real UTC start date in 2000–2099.";
  const minutes = budgetKeys.map(key => input[key]);
  if (minutes.some(value => !/^(0|[1-9]\d{0,2})$/.test(value) || Number(value) > 480)) {
    return "Enter seven whole-minute limits from 0 to 480.";
  }
  const evidence = evidenceFor(role, profile);
  for (const item of evidence) {
    const decision = input["skill_" + item.skill];
    if (!Object.hasOwn(choices, decision)) return "Choose a listed assessment for each skill.";
    item.choice = decision as Evidence["choice"];
  }
  return { role, profile: profile?.revision ?? 0, start: input.start, minutes: minutes.map(Number), evidence };
}

export function tasks(plan: Settings) {
  return plan.evidence.filter(item => item.choice === "gap").flatMap(item => lessons(item.skill));
}

// Completions spend the original estimates on their UTC date even after a role
// change. Lowering a limit never schedules extra work against spent minutes.
export function days(plan: Settings, completed: Completion[]) {
  return plan.minutes.map((limit, i) => {
    const date = dayAt(plan.start, i);
    const spent = completed.filter(item => item.at.slice(0, 10) === date)
      .reduce((sum, item) => sum + item.lesson.minutes, 0);
    return { date, limit, spent, left: Math.max(0, limit - spent) };
  });
}

function allocate(input: Settings, completed: Completion[], today: string): Slot[] {
  const week = days(input, completed);
  const slots: Slot[] = [];
  for (const item of input.evidence) {
    if (item.choice !== "gap") continue;
    let after = today;
    for (const unit of lessons(item.skill)) {
      const done = completed.find(c => c.lesson.id === unit.id);
      const day = done ? undefined : week.find(d => d.date >= after && d.left >= unit.minutes);
      if (!done && !day) break; // Leave this prerequisite and its dependants in backlog.
      if (day) {
        day.left -= unit.minutes;
        slots.push({ id: unit.id, date: day.date });
      }
      const date = done ? done.at.slice(0, 10) : day!.date;
      const earliest = unit.step === "Build" ? dayAt(date, 1) : date;
      if (earliest > after) after = earliest;
    }
  }
  return slots;
}

export function schedule(input: Settings, today: string, prior?: Plan): Update {
  const completed = prior?.completed ?? [];
  const plan: Plan = { ...input, catalog, completed, slots: allocate(input, completed, today), skipped: [] };
  const changes: string[] = [];
  if (!prior) changes.push("First approved week");
  else {
    if (prior.role !== input.role) changes.push(`Target changed from ${roles[prior.role].title} to ${roles[input.role].title}`);
    if (prior.profile !== input.profile) changes.push(prior.profile
      ? `Confirmed profile changed from P${prior.profile} to P${input.profile}` : `First confirmed profile · P${input.profile}`);
    if (prior.start !== input.start) changes.push(`Week moved from ${prior.start} to ${input.start}`);
    if (prior.minutes.some((n, i) => n !== input.minutes[i])) changes.push("Daily limits changed");
    const missed = prior.slots.filter(s => s.date < today).length;
    if (missed) changes.push(`Reconsidered ${missed} missed task${missed === 1 ? "" : "s"}`);
    if (prior.skipped.length) changes.push(`Reconsidered ${prior.skipped.length} skipped task${prior.skipped.length === 1 ? "" : "s"}`);
  }
  for (const item of input.evidence) {
    const before = prior?.evidence.find(e => e.skill === item.skill);
    if (item.choice !== before?.choice) changes.push(`${topics[item.skill].name} · ${choices[item.choice]}`);
  }
  if (!input.minutes.some(Boolean)) changes.push("Paused at zero minutes");
  return { plan, reason: changes.join(". ") || "Reallocated unfinished work using the approved limits." };
}

// Roll forward only by explicit request. Keep each weekday's budget.
export function replan(plan: Plan, today: string) {
  const start = plan.start < today ? today : plan.start;
  const shift = (Date.parse(start) - Date.parse(plan.start)) / 86400000;
  const minutes = plan.minutes.map((_, i) => plan.minutes[(i + shift) % 7]);
  const { role, evidence, profile } = plan;
  return schedule({ start, role, evidence, profile, minutes }, today, plan);
}

export function summary(plan: Plan) {
  const all = tasks(plan);
  const done = new Set(plan.completed.map(c => c.lesson.id));
  const pending = all.filter(t => !done.has(t.id));
  const backlog = pending.filter(t => !plan.slots.some(s => s.id === t.id));
  const week = days(plan, plan.completed).map(day => {
    const scheduled = pending.filter(t => plan.slots.some(s => s.date === day.date && s.id === t.id));
    const minutes = scheduled.reduce((sum, t) => sum + t.minutes, 0);
    return { ...day, scheduled, minutes };
  });
  return { week, backlog, done: all.length - pending.length, total: all.length };
}

export function available(plan: Plan, unit: Lesson, today: string) {
  const first = plan.slots.find(s => s.id.startsWith(`${catalog}/${unit.skill}/`));
  return first?.id === unit.id && first.date === today;
}

export function record(plan: Plan, action: "complete" | "skip", id: string, at: string): Update | undefined {
  const lesson = tasks(plan).find(unit => unit.id === id);
  if (!lesson || !available(plan, lesson, at.slice(0, 10)) || plan.completed.some(c => c.lesson.id === id)) return;
  const label = topics[lesson.skill].name + " · " + lesson.step;
  if (action === "skip") {
    const related = lessons(lesson.skill).map(unit => unit.id);
    return { plan: { ...plan, slots: plan.slots.filter(s => !related.includes(s.id)), skipped: [...plan.skipped, id] },
      reason: `Skipped ${label}. Later tasks for this skill also wait for replanning.` };
  }
  const evidence = plan.evidence.find(e => e.skill === lesson.skill)!;
  const item = { lesson, role: plan.role, profile: plan.profile, evidence, at };
  return { plan: { ...plan, slots: plan.slots.filter(s => s.id !== id), completed: [...plan.completed, item] },
    reason: `Marked ${label} complete. Reserved ${lesson.minutes} minutes on ${at.slice(0, 10)} UTC.` };
}
