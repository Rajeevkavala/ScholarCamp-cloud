import { createHash } from "node:crypto";

const originalLabels = {
  title: "Job title", employer: "Employer", description: "Job description", location: "Location",
  sourceUrl: "Source URL", postingId: "Source posting ID",
  requiredSkills: "Required skills and qualifications", preferredSkills: "Preferred skills",
  graduation: "Graduation rules", salary: "Salary amount", currency: "Currency",
  period: "Pay period", deadline: "Application deadline",
};
const discoveryLabels = {
  workMode: "Work mode", fresher: "Open to freshers", internship: "Internship",
  experience: "Minimum years of experience", gradYear: "Eligible graduation year", postedOn: "Posting date",
};
export const labels = { ...originalLabels, ...discoveryLabels };
export type Field = keyof typeof labels;
export type Listing = Record<Field, string>;
export type Errors = Partial<Listing>;
export const fields = Object.keys(labels) as Field[];
export const required: Field[] = ["title", "employer", "description"];
export const multiline: Field[] = ["description", "requiredSkills", "preferredSkills", "graduation"];
export const choices: Partial<Record<Field, string[]>> = {
  currency: ["INR", "USD", "EUR", "GBP"], period: ["Annual", "Monthly", "Hourly"],
  workMode: ["Remote", "Hybrid", "On-site"], fresher: ["Yes", "No"], internship: ["Yes", "No"],
};
export const limits: Record<Field, number> = {
  title: 160, employer: 160, description: 16000, location: 240, sourceUrl: 2048, postingId: 100,
  requiredSkills: 1200, preferredSkills: 1200, graduation: 800, salary: 16, currency: 3, period: 8, deadline: 10,
  workMode: 7, fresher: 3, internship: 3, experience: 2, gradYear: 4, postedOn: 10,
};
export const amount = /^\d{1,12}(?:\.\d{1,2})?$/;
export const years = /^(?:0|[1-9]\d?)$/;
export const year = /^[1-9]\d{3}$/;

const trackers = new Set(["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
  "gclid", "fbclid", "msclkid"]);
const flat = (value: string) => value.trim().replace(/\s+/gu, " ");

export function normalizeUrl(value: string) {
  // Preserve unknown keys, their order and encoding, and application fragments.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes("@") || /[\s\\<>"\p{Cc}\p{Cf}]/u.test(value)) return;
  const url = URL.parse(value);
  if (!url || url.username || url.password) return;
  url.search = url.search.slice(1).split("&").filter(pair => {
    const key = pair.split("=", 1)[0].toLowerCase();
    return !trackers.has(key);
  }).join("&");
  return url.href;
}

export function validate(raw: Listing, today: string) {
  const errors: Errors = {};
  const job = { ...raw };
  for (const key of fields) {
    const text = raw[key];
    job[key] = multiline.includes(key)
      ? text.split(/\r\n?|\n/).map(flat).join("\n").trim() : flat(text);
    if (required.includes(key) && !job[key]) errors[key] = "Enter a value.";
    if (text.length > limits[key]) errors[key] = `Use at most ${limits[key]} characters.`;
    if (/<(?:\/?[a-z][^<>]*|![^<>]*)>/iu.test(text)) errors[key] = "Remove HTML tags and use plain text.";
    if (/\p{Cc}/u.test(text.replace(/[\t\r\n]/g, ""))) errors[key] = "Remove control characters.";
    if (choices[key] && job[key] && !choices[key].includes(job[key])) errors[key] = "Choose a listed option.";
  }
  if (raw.sourceUrl.trim()) {
    const url = normalizeUrl(raw.sourceUrl.trim());
    if (url) job.sourceUrl = url;
    else errors.sourceUrl = "Use an absolute HTTP or HTTPS URL without spaces or credentials.";
  }
  if (job.postingId && !/^[a-z0-9][a-z0-9._/-]*$/i.test(job.postingId)) {
    errors.postingId = "Start with a letter or number. Use letters, numbers, dots, slashes, underscores or hyphens.";
  }
  if (job.salary || job.currency || job.period) {
    if (!amount.test(job.salary)) errors.salary = "Enter a non-negative amount with up to two decimal places.";
    if (!job.currency) errors.currency = "Choose the salary currency.";
    if (!job.period) errors.period = "Choose the pay period.";
  }
  if (job.experience && !years.test(job.experience)) errors.experience = "Enter whole years from 0 to 99.";
  if (job.gradYear && !year.test(job.gradYear)) errors.gradYear = "Enter a four-digit graduation year.";
  for (const key of ["postedOn", "deadline"] as const) {
    const value = job[key];
    if (!value) continue;
    const date = new Date(value);
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(date.getTime())
        || date.toISOString().slice(0, 10) !== value || value.startsWith("0000")) {
      errors[key] = "Enter a valid calendar date.";
    }
  }
  if (!errors.postedOn && job.postedOn > today) errors.postedOn = "Use today or an earlier date in UTC.";
  if (!errors.deadline && !errors.postedOn && job.deadline && job.postedOn > job.deadline) {
    errors.deadline = "The deadline cannot precede the posting date.";
  }
  return { job, errors };
}

export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Preserve P08 content keys and evidence fingerprints for unchanged submissions.
export function submitted(job: Listing) {
  const extra = (Object.keys(discoveryLabels) as Field[]).some(key => job[key]);
  if (extra) return job;
  return Object.fromEntries((Object.keys(originalLabels) as Field[]).map(key => [key, job[key]]));
}

function looksSpecific(url: URL) {
  // A department or campaign page can host many openings with the same title.
  const path = url.pathname.split("/").filter(Boolean);
  const posting = /^(?:jobs?|positions?|openings?|postings?|requisitions?|roles?|vacanc(?:y|ies))$/i;
  const tail = path.at(-1) ?? "";
  if (posting.test(path.at(-2) ?? "") && /^[a-z0-9._-]+$/i.test(tail) && /\d/.test(tail)) return true;
  return [...url.searchParams].some(([key, value]) => value.trim() &&
    (/^(?:job|posting|requisition)_?id$/i.test(key) || (posting.test(tail) && /^id$/i.test(key))));
}

export function identity(job: Listing) {
  // Even a reused posting link cannot collapse different roles at one employer.
  const role = digest([job.employer.toLowerCase(), job.title.toLowerCase()]);
  const url = job.sourceUrl && URL.parse(job.sourceUrl);
  if (url && job.postingId) {
    return { role, key: digest([role, "posting", url.origin, job.postingId]), method: "posting ID" };
  }
  if (url && looksSpecific(url)) {
    return { role, key: digest([role, "url", url.href]), method: "posting URL" };
  }
  // Missing or generic URLs have no authority to merge different pasted content.
  return { role, key: digest(["content", Object.values(submitted(job)).map(flat)]), method: "exact content" };
}
