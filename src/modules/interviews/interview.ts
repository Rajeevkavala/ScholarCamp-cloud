import { digest } from "../jobs/job.ts";
import type { Job } from "../jobs/job-store.ts";
import type { ProfileStore } from "../profile/profile-store.ts";

export const tracks = {
  build: ["Project", "Technical", "Job description"],
  reflect: ["Résumé", "Behavioral", "HR"],
} as const;
export type Track = keyof typeof tracks;
export const answerLimit = 2000;
type Profile = NonNullable<ReturnType<ProfileStore["confirmed"]>>;
type Question = {
  number: number;
  category: typeof tracks[Track][number] | "Follow-up";
  prompt: string;
  source: string;
};

function excerpt(text: string, length: number) {
  const chars = Array.from(text.trim());
  return chars.length > length ? chars.slice(0, length).join("") + "…" : text.trim();
}

// A P08 import is immutable. Pin its full listing digest while retaining only
// the extracts used by the prompts. No name, contact fields or upload needed.
export function snapshot(profile: Profile, job: Job) {
  const { projects, skills, education } = profile.facts;
  const { title, employer, description } = job.listing;
  return {
    profile: profile.revision, project: excerpt(projects?.[0] ?? "", 240),
    skill: skills?.[0]?.name ?? "", degree: education.degree?.trim() ?? "",
    job: job.id, imported: job.importedAt, listing: digest(job.listing),
    title, employer, description: excerpt(description, 240),
  };
}
export type Snapshot = ReturnType<typeof snapshot>;

export function questions(s: Snapshot, track: Track): Question[] {
  const project = s.project ? "Confirmed project · " + s.project : "Project unknown";
  const role = "Manual job · " + s.title;
  const prompts = {
    Project: [project, s.project
      ? "What problem did this project address, and which decision was yours?"
      : "No project is confirmed. What small project would you propose for this role? Label it as a plan."],
    Technical: [s.skill ? "Confirmed skill · " + s.skill : "Skill unknown", s.skill
      ? "How would you use this skill to solve a small problem in this role, and how would you check the result?"
      : "Which technical skill would you need to investigate for this role, and how would you test your understanding?"],
    "Job description": ["Unverified description · " + s.description,
      "Pick a responsibility from this excerpt. What would you clarify before starting it?"],
    Résumé: [s.degree ? "Confirmed degree · " + s.degree : "Degree unknown", s.degree
      ? "How would you explain the relevance of this education on your résumé to this role?"
      : "No degree is confirmed. Which documented fact, if any, would you highlight on a résumé for this role?"],
    Behavioral: [project, s.project
      ? "Was there a trade-off during this project? Describe your response or say what remains unknown."
      : "With no confirmed project, how would you respond to conflicting priorities in this role? Keep it hypothetical."],
    HR: [role, "What interests you about this role, and what would you ask the team before deciding?"],
  };
  return tracks[track].map((category, i) => {
    const [source, prompt] = prompts[category];
    return { number: i + 1, category, source, prompt };
  });
}

function followUp(q: Question, answer: string): Question {
  const prompt = /\b(test(?:s|ing|ed)?|check(?:s|ing|ed)?|verified)\b/i.test(answer)
    ? "Which edge case would you consider when testing this example?"
    : /\b(chose|choice|decided|because|instead|selected)\b/i.test(answer)
      ? "What alternative, if any, would you consider and why?"
      : "What concrete example or limitation would clarify this part of your answer?";
  return { number: q.number, category: "Follow-up", source: "Your answer · " + excerpt(answer, 120), prompt };
}

const tips = {
  support: "Point to one specific example you can document, or label it as a proposal.",
  relevance: "Connect one detail of your example to a term in the prompt or role.",
  length: "Split the explanation into a short decision and a separate reason.",
  reason: "Add a reason for the choice, or explain one limitation of your example.",
};
type Signals = { support: boolean; relevance: boolean; words: number };
// In-process tests can substitute only the tip selector. It receives counts
// and flags, never a transcript, and cannot supply arbitrary feedback text.
export type TipSelector = (signals: Readonly<Signals>) => keyof typeof tips;
const localTip: TipSelector = s => !s.support ? "support" : !s.relevance ? "relevance"
  : s.words > 65 ? "length" : "reason";

const ignored = new Set(("this that with which what would your about from role confirmed manual answer project unknown " +
  "and the for you how any did was are have could can has been").split(" "));
function terms(text: string) {
  return (text.match(/[\p{L}\p{N}]+[+#]*/gu) ?? []).filter(t => t.length >= 3 && !ignored.has(t.toLowerCase()));
}

function review(s: Snapshot, q: Question, answer: string, select: TipSelector) {
  const words = answer.split(/\s+/u).length;
  const vocabulary = new Set(terms(answer).map(t => t.toLowerCase()));
  const overlap = (text: string) => terms(text).find(t => vocabulary.has(t.toLowerCase()));
  const fact = overlap([s.project, s.skill, s.degree].join(" "));
  const focus = overlap([q.source, s.title, q.prompt].join(" "));
  const signals = { support: !!fact, relevance: !!focus, words };
  const tip = select(Object.freeze(signals));
  if (tip !== localTip(signals)) throw new Error("Unavailable practice tip");
  return {
    quote: excerpt(answer, 120),
    support: fact ? `“${fact}” also appears in the pinned profile. Check the claim against the original evidence.`
      : "No shared term found in the selected profile extracts. Factual support remains unknown.",
    relevance: focus ? `“${focus}” overlaps with the question, its source or the job title.`
      : "No shared term found in the prompt, its source or the job title.",
    communication: `${words} whitespace-separated words. ` + (words > 65
      ? "This exceeds the 65-word practice target." : "Within the 65-word practice target."),
    tip: tips[tip],
  };
}

export type Turn = { question: Question; at: string } & (
  | { status: "skipped" }
  | { status: "answered"; answer: string; feedback: ReturnType<typeof review>; follow?: Question }
);
export type Round = {
  id: string; snapshot: Snapshot; questions: Question[]; turns: Turn[];
  revision: number; draft: string; fallback: boolean; finished: boolean;
};
export type Action = "save" | "answer" | "local" | "skip" | "finish";

export function current(round: Round) {
  const last = round.turns.at(-1);
  if (last?.status === "answered" && last.follow) return last.follow;
  return round.questions.at(round.turns.filter(t => t.question.category !== "Follow-up").length);
}

type Update = Pick<Round, "draft" | "fallback" | "finished"> & { turn?: Turn };
export function respond(round: Round, action: Action, text: string, at: string, double?: TipSelector): Update | undefined {
  if (round.finished) return;
  const question = current(round);
  if (!question) return action === "finish" ? { ...round, finished: true } : undefined;
  if (action === "finish") return;
  if (action === "save") return { ...round, draft: text };
  const next = { ...round, draft: "", fallback: false };
  if (action === "skip") return { ...next, turn: { question, at, status: "skipped" } as const };
  if (action !== (round.fallback ? "local" : "answer") || !text.trim()) return;
  const answer = text.trim();
  const select = action === "local" || !double ? localTip : double;
  let feedback;
  try {
    feedback = review(round.snapshot, question, answer, select);
  } catch (error) {
    if (select === localTip) throw error;
    return { ...round, draft: text, fallback: true };
  }
  const follow = round.turns.some(t => t.status === "answered") ? undefined : followUp(question, answer);
  const turn: Turn = { question, at, status: "answered", answer, feedback, follow };
  return { ...next, turn };
}
