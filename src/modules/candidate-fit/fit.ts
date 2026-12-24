import { reviewTerms, termKey, termPattern, type Groups } from "../ats/coverage.ts";
import { digest, type Listing } from "../jobs/job.ts";
import type { facts } from "../profile/profile.ts";

export const rules = "SC-RULES-1";
export const rubric = "SC-FIT-1";
export const threshold = 40;

// Same revision check for the report link, explicit recording and dashboard.
export function fitBasis(owner: string, job: string, revision: string, review?: string, profile?: number) {
  return digest([owner, job, revision, review, profile, rules, rubric]);
}

type Profile = ReturnType<typeof facts>;
type Check = { label: string; status: "Met" | "Unmet" | "Unknown"; evidence: string };
type Component = { label: string; weight: number; score: number | null; evidence: string; inactive?: boolean };

const key = (value: string) => value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const check = (label: string, match: boolean | null, evidence: string): Check => ({
  label, status: match === null ? "Unknown" : match ? "Met" : "Unmet", evidence,
});

// Only explicit structured criteria can establish a mismatch.
function mandatory(job: Listing, profile?: Profile) {
  const year = profile?.education.graduationYear?.trim();
  const years = profile?.experienceYears;
  const graduation = check("Graduation year", job.gradYear && year ? job.gradYear === year : null,
    job.gradYear ? `Only ${job.gradYear} listed. Confirmed year · ${year || "unknown"}.`
      : "No single eligible year specified. Verify the graduation rules with the employer.");
  const experience = check("Minimum experience", job.experience === "0" ? true
    : job.experience && years ? Number(years) >= Number(job.experience) : null,
    job.experience === "0" ? "The listed minimum is zero. No prior experience required."
      : job.experience ? `Minimum · ${job.experience} years. Confirmed years · ${years || "unknown"}.`
      : "No minimum specified. Check how the employer counts experience.");
  const checks = [graduation, experience];
  if (job.fresher === "No") {
    checks.push(check("Fresher restriction", null, "The listing excludes freshers. Verify the employer’s definition."));
  }
  return checks;
}

// Both inputs are validated nonnegative decimal strings with at most six fractional digits.
function units(text: string) {
  const [whole, part = ""] = text.trim().split(".");
  return BigInt(whole + part.padEnd(6, "0"));
}

function pay(job: Listing, prefs?: Profile["preferences"]): Component {
  const amount = prefs?.salary?.trim();
  const base = { label: "Compensation", weight: 5 };
  if (!job.salary || !amount || !job.currency || !job.period ||
      job.currency !== prefs?.currency || job.period !== prefs.period) {
    return { ...base, score: null, evidence: "A salary on each side with the same currency and pay period is needed." };
  }
  return { ...base, score: Number(units(job.salary) >= units(amount)),
    evidence: `${job.currency} · ${job.period}. Offered ${job.salary}, expected ${amount}.` };
}

function location(job: Listing, prefs?: Profile["preferences"]): Component {
  const base = { label: "Location", weight: 5 };
  const remote = job.workMode === "Remote";
  const cities = prefs?.cities;
  if (!job.workMode || !prefs?.mode || (!remote && (!job.location || !cities?.length))) {
    return { ...base, score: null, evidence: "Compare both work modes and, for on-site or hybrid roles, both locations." };
  }
  const mode = prefs.mode === "Flexible" || prefs.mode === job.workMode;
  const city = remote || cities?.some(name => key(name) === key(job.location));
  return { ...base, score: Number(mode && !!city),
    evidence: remote ? `Remote role. Preferred mode · ${prefs.mode}. Verify geographic restrictions.`
      : `${job.location} · ${job.workMode}. Preferences · ${cities?.join(", ")} · ${prefs.mode}.` };
}

function overlap(label: string, weight: number, terms: string[], hasData: boolean, matches: (term: string) => boolean): Component {
  if (!terms.length) return { label, weight, score: null, evidence: "No usable terms for this comparison. Check the job lists." };
  if (!hasData) {
    const field = label === "Projects" ? "project" : "skill";
    return { label, weight, score: null, evidence: `No confirmed ${field} entries to compare with ${terms.join(", ")}.` };
  }
  const found = terms.filter(matches);
  const missing = terms.filter(term => !found.includes(term));
  return { label, weight, score: found.length / terms.length,
    evidence: [`${found.length} of ${terms.length} matched.`, found.length && `Found · ${found.join(", ")}.`,
      missing.length && `Missing evidence · ${missing.join(", ")}.`].filter(Boolean).join(" ") };
}

export function evaluateFit(job: Listing, profile?: Profile, reviewed?: Groups) {
  const parsed = reviewed ?? reviewTerms({ required: job.requiredSkills, preferred: job.preferredSkills });
  const { required, preferred } = typeof parsed === "string" ? { required: [], preferred: [] } : parsed;
  const skills = new Set(profile?.skills?.map(skill => termKey(skill.name)));
  const hasSkill = (term: string) => skills.has(termKey(term));
  const projects = (profile?.projects ?? []).map(line => key(line.replace(/https?:\/\/\S+/giu, " "))).filter(Boolean);
  const prefs = profile?.preferences;
  const roles = prefs?.roles;
  const checks = mandatory(job, profile);
  const [graduation, experience] = checks;
  const binary = (rule: Check) => rule.status === "Unknown" ? null : Number(rule.status === "Met");
  const components: Component[] = [
    overlap("Required skills", 35, required, skills.size > 0, hasSkill),
    overlap("Preferred skills", 10, preferred, skills.size > 0, hasSkill),
    overlap("Projects", 15, required, projects.length > 0, term => {
      const pattern = termPattern(term);
      return projects.some(line => pattern.test(line));
    }),
    { label: "Experience", weight: 10, ...(job.experience === "0"
      ? { score: null, inactive: true, evidence: "No prior experience required. Excluded from the estimate." }
      : { score: binary(experience), evidence: experience.evidence }) },
    { label: "Education", weight: 10, score: binary(graduation), evidence: graduation.evidence },
    { label: "Interests", weight: 10,
      score: roles?.length ? Number(roles.some(role => key(role) === key(job.title))) : null,
      evidence: roles?.length ? `Title · ${job.title}. Preferred roles · ${roles.join(", ")}.` : "Confirm preferred roles to compare titles." },
    location(job, prefs),
    pay(job, prefs),
  ];
  let earned = 0;
  let known = 0;
  for (const { weight, score } of components) {
    if (score === null) continue;
    earned += weight * score;
    known += weight;
  }
  const percentage = known < threshold ? null : Math.round(earned * 1000 / known) / 10;
  const mismatch = checks.find(rule => rule.status === "Unmet");
  function nextStep() {
    if (mismatch) return `Check the ${mismatch.label.toLowerCase()} requirement with the employer before relying on the estimate.`;
    if (job.gradYear && graduation.status === "Unknown") return "Confirm your graduation year to check the listed restriction.";
    if (job.experience && experience.status === "Unknown") return "Confirm your completed years of work experience.";
    if (!profile) return "Confirm the details you know in your profile.";
    if (!required.length) return "Check the original listing for an explicit list of required skills.";
    if (!skills.size) return "Confirm the skills you can demonstrate in your profile.";
    const missing = required.find(term => !hasSkill(term));
    if (missing) return `Check whether you have evidence for ${missing} before adding it.`;
    return "Verify the employer’s remaining requirements against the original listing.";
  }
  return { checks, components, earned, known, percentage, mismatch, next: nextStep() };
}
