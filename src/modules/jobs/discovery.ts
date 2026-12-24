import { amount, choices, year, years, type Listing } from "./job.ts";
import { commitments } from "../../integrations/job-feeds/lever.ts";
import type { FeedInfo } from "../../integrations/job-feeds/feed-store.ts";

export const root = "/jobs/discover";
export const pageSize = 5;
export const names = {
  keyword: "Keyword", company: "Company", technology: "Technology", location: "Location",
  workMode: "Work mode", commitment: "Commitment", fresher: "Open to freshers", internship: "Internship",
  experience: "Your experience in years", gradYear: "Graduation year",
  salary: "Minimum salary", currency: "Currency", period: "Pay period", age: "Posted within",
};
export type Input = keyof typeof names;
export type Filters = Partial<Record<Input | "page" | "view", string>>;
export const options: Partial<Record<Input, string[]>> = {
  workMode: choices.workMode, commitment: commitments, fresher: choices.fresher, internship: choices.internship,
  currency: choices.currency, period: choices.period, age: ["1", "7", "30", "90"],
};
export const views = { active: "Active jobs", saved: "Saved jobs", all: "All jobs" };
export type Opportunity = {
  feed?: FeedInfo;
  id: string; listing: Listing; originalUrl: string; importedAt: string | null; savedAt: string | null;
};
export type Results = { items: Opportunity[]; total: number; page: number };

export function parseFilters(query: Record<string, unknown>) {
  const filters: Filters = {};
  for (const [name, value] of Object.entries(query)) {
    if (typeof value !== "string" || value.length > 100 || /\p{Cc}/u.test(value)) return;
    if (name === "page") {
      if (!/^[1-9]\d{0,5}$/.test(value)) return;
    } else if (name === "view") {
      if (!Object.hasOwn(views, value)) return;
    } else if (!Object.hasOwn(names, name)) return;
    const text = value.trim().replace(/\s+/g, " ");
    if (text) filters[name as keyof Filters] = text;
  }
  for (const key of Object.keys(options) as Input[]) {
    const value = filters[key];
    if (value && !options[key]?.includes(value)) return;
  }
  const { experience, gradYear, salary, currency, period } = filters;
  if (experience && !years.test(experience)) return;
  if (gradYear && !year.test(gradYear)) return;
  if (salary && (!amount.test(salary) || !currency || !period)) return;
  return filters;
}

export function queryString(filters: Filters) {
  const query = new URLSearchParams(filters).toString();
  return query ? "?" + query : "";
}

export function utcDay(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function ageDays(today: string, postedOn: string) {
  return (Date.parse(today) - Date.parse(postedOn)) / 86400000;
}

export function expired(job: Listing, today: string) {
  return Boolean(job.deadline && job.deadline < today);
}

// Match a whole technology name so Java and JavaScript remain separate.
function technology(text: string, term: string) {
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_+#])${literal}(?![\\p{L}\\p{N}_+#])`, "iu").test(text);
}

const includes = (value: string, term: string) => value.toLowerCase().includes(term.toLowerCase());

function keywordField(job: Listing, keyword: string) {
  const fields = ["title", "employer", "description", "requiredSkills", "preferredSkills"] as const;
  return fields.find(key => includes(job[key], keyword));
}

// Same active-job semantics as the discovery form. Page position and pay
// selectors without an amount are display state, not search requirements.
export function criteria(filters: Filters) {
  const result: Filters = {};
  for (const key of Object.keys(names) as Input[]) {
    if ((key === "currency" || key === "period") && !filters.salary) continue;
    if (filters[key]) result[key] = filters[key];
  }
  return result;
}

export function description(filters: Filters, job?: Listing) {
  return Object.entries(filters).map(([key, value]) => {
    if (key === "keyword" && job) {
      const field = keywordField(job, value);
      return "Keyword in " + (field === "requiredSkills" || field === "preferredSkills" ? "skills" : field) + " · " + value;
    }
    if (key === "experience" && job) return "Minimum experience · " + job.experience + " ≤ " + value + " years";
    if (key === "salary" && job) return "Salary · " + job.salary + " ≥ " + value;
    if (key === "age") return "Posted within " + value + (value === "1" ? " day" : " days");
    return names[key as Input] + " · " + value;
  }).join(" / ");
}

export function matches(job: Listing, f: Filters, today: string, commitment = "") {
  if (f.commitment && commitment !== f.commitment) return false;
  if ((!f.view || f.view === "active") && expired(job, today)) return false;
  if (f.company && !includes(job.employer, f.company)) return false;
  if (f.location && !includes(job.location, f.location)) return false;
  const skills = job.requiredSkills + "\n" + job.preferredSkills;
  if (f.keyword && !keywordField(job, f.keyword)) return false;
  if (f.technology && !technology(skills, f.technology)) return false;
  for (const key of ["workMode", "fresher", "internship", "gradYear"] as const) {
    if (f[key] && job[key] !== f[key]) return false;
  }
  if (f.experience && (!job.experience || Number(job.experience) > Number(f.experience))) return false;
  if (f.salary && (!job.salary || f.currency !== job.currency || f.period !== job.period ||
      Number(job.salary) < Number(f.salary))) return false;
  if (f.age) {
    const age = ageDays(today, job.postedOn);
    if (!Number.isFinite(age) || age < 0 || age >= Number(f.age)) return false;
  }
  return true;
}
