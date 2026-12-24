import { utcDay } from "../jobs/discovery.ts";
import { indiaDay, questions, type Question } from "./placement.ts";
import { initial, type Progress } from "./placement-store.ts";
import { summary, type Plan } from "../learning/study.ts";

export const path = "/placement/track";
export const sourceId = "SC-P27-1";
export const progressions = { levels: "Finish Foundation before Intermediate", sequence: "One exercise at a time" };
export const areas = { logic: "Reasoning and communication", software: "Software and systems", data: "Data" };
export type Area = keyof typeof areas;
const group: Record<Question["topic"], Area> = {
  dsa: "logic", aptitude: "logic", reasoning: "logic", verbal: "logic",
  cs: "software", oop: "software", os: "software", networks: "software",
  dbms: "data", sql: "data",
};
export const areaOf = (q: Question) => group[q.topic];
export const areaKeys = Object.keys(areas) as Area[];
export const costs = { basic: 10, intermediate: 15 };
export type Definition = {
  source: typeof sourceId; edition: string; progression: keyof typeof progressions;
  order: string[]; weights: Record<Area, number>;
};
export type Track = { revision: number; definition: Definition; retired: string[] };
export const original: Definition = {
  source: sourceId, edition: "01", progression: "levels",
  order: ["stack-1", "crates-1", "dispatch-1", "counts-1", "closure-1", "quantum-1"],
  weights: { logic: 40, software: 30, data: 30 },
};

export function exercise(id: string) {
  return questions.find(q => q.id === id);
}

export function definition(input: Record<string, string>): Definition | string {
  const { source, edition, progression } = input;
  if (source !== sourceId || !/^\d{2}$/.test(edition)) return "Keep the original source and enter a two-digit local edition.";
  if (progression !== "levels" && progression !== "sequence") return "Choose a progression from the list.";
  const order = input.order.trim().split(/\s+/);
  if (input.order.length > 160 || !order[0] || order.length > questions.length || new Set(order).size !== order.length) {
    return "List one or more distinct exercise IDs, separated by spaces.";
  }
  const present = new Set<Area>();
  let advanced = false;
  for (const id of order) {
    const q = exercise(id);
    if (!q) return "Use only the listed exercise IDs.";
    if (advanced && q.difficulty === "basic") return "Place every Foundation ID before the Intermediate IDs.";
    advanced = q.difficulty === "intermediate";
    present.add(areaOf(q));
  }
  const weights = {} as Record<Area, number>;
  for (const area of areaKeys) {
    const value = input[area];
    if (!/^(0|[1-9]\d?|100)$/.test(value) || present.has(area) !== (value !== "0")) {
      return "Use positive whole weights for included topics and zero for omitted topics.";
    }
    weights[area] = Number(value);
  }
  if (areaKeys.reduce((sum, area) => sum + weights[area], 0) !== 100) return "Topic weights must total 100.";
  return { source, edition, progression, order, weights };
}

export function revise(prior: Track, next: Definition): Track {
  const seen = new Set([...prior.retired, ...prior.definition.order]);
  return { revision: prior.revision + 1, definition: next, retired: [...seen].filter(id => !next.order.includes(id)) };
}

export type Item = { q: Question; score: Progress };
export function progress(track: Track, scores: Progress[], todayIST: string) {
  const { order, weights, progression } = track.definition;
  const states = new Map(scores.map(s => [s.question, s]));
  const rows = (ids: string[]): Item[] => ids.map(id => ({ q: exercise(id)!, score: states.get(id) ?? initial(id) }));
  const active = rows(order);
  const retired = rows(track.retired);
  const topics = areaKeys.filter(k => weights[k]).map(area => {
    const items = active.filter(i => areaOf(i.q) === area);
    const done = items.filter(i => i.score.correct > 0).length;
    const attempts = items.reduce((n, i) => n + i.score.attempts, 0);
    const misses = items.reduce((n, i) => n + i.score.attempts - i.score.correct, 0);
    return { area, weight: weights[area], total: items.length, done, attempts, misses };
  });
  const weighted = topics.reduce((n, t) => n + t.weight * t.done / t.total, 0);
  const unfinished = active.filter(i => !i.score.correct);
  const level = unfinished[0]?.q.difficulty;
  const eligible = progression === "sequence" ? unfinished.slice(0, 1)
    : unfinished.filter(i => i.q.difficulty === level);
  // An explicit review (including a corrected question scheduled by hand) has
  // one place in the shared queue. Clearing its date never creates another one.
  const reviews = active.filter(i => i.score.due).sort((a, b) => a.score.due.localeCompare(b.score.due));
  const ready = eligible.filter(i => !i.score.due);
  const resume = reviews.find(i => i.score.due <= todayIST) ?? ready[0];
  return { active, retired, topics, weighted, done: active.length - unfinished.length, reviews, ready, resume };
}

// This is a projection. The approved week and placement review rows stay authoritative.
export function calendar(track: Track, report: ReturnType<typeof progress>, plan: Plan | undefined,
  todayCounts: Map<string, number>, time: number) {
  const today = utcDay(time);
  const local = indiaDay(time);
  // Retiring an exercise shouldn't make time already spent today available again.
  const spent = [...track.definition.order, ...track.retired].reduce((minutes, id) =>
    minutes + costs[exercise(id)!.difficulty] * (todayCounts.get(id) ?? 0), 0);
  const week = (plan ? summary(plan).week : []).map(day => {
    const used = day.date === today ? spent : 0;
    return { date: day.date, limit: day.limit, marked: day.spent, reserved: day.minutes, used,
      available: day.date < today ? 0 : Math.max(0, day.left - day.minutes - used),
      minutes: 0, items: [] as Item[] };
  });
  const waiting: Item[] = [];
  for (const item of [...report.reviews, ...report.ready]) {
    const minutes = costs[item.q.difficulty];
    // Due now uses the current UTC day. For future days use the first UTC
    // midnight on or after the India review opens, never an earlier slot.
    const earliest = item.score.due > local ? item.score.due : today;
    const day = week.find(d => d.date >= earliest && d.available - d.minutes >= minutes);
    if (!day) waiting.push(item);
    else {
      day.items.push(item);
      day.minutes += minutes;
    }
  }
  return { week, waiting };
}
