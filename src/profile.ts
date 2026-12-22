export const labels = {
  demoName: "Synthetic name for local previews",
  degree: "Degree", branch: "Branch or major", college: "College", year: "Graduation year",
  gradeType: "Grade type", grade: "Grade", scale: "Grade scale",
  beginner: "Beginner skills", intermediate: "Intermediate skills", advanced: "Advanced skills",
  projects: "Projects", experience: "Work experience", certificates: "Certificates", links: "Links",
  experienceYears: "Completed years of work experience",
  roles: "Preferred roles", cities: "Preferred cities", mode: "Work arrangement",
  availability: "Availability", salary: "Expected salary", currency: "Currency", period: "Pay period",
};

export type Field = keyof typeof labels;
export type RawProfile = Partial<Record<Field, string>>;
export type Errors = Partial<Record<Field, string>>;
export const fields = Object.keys(labels) as Field[];

export const choices: Partial<Record<Field, string[]>> = {
  demoName: ["Sample Student", "Example Student"],
  gradeType: ["CGPA", "GPA", "Percentage"],
  mode: ["On-site", "Hybrid", "Remote", "Flexible"],
  currency: ["INR", "USD", "EUR", "GBP"],
  period: ["Monthly", "Annual"],
};

export const multiline: Field[] = ["projects", "experience", "certificates", "links"];
export const limit = (key: Field) => multiline.includes(key) ? 1200 : 160;
const levels = ["beginner", "intermediate", "advanced"] as const;

// Missing means unknown. A deliberate clear is an empty string. Keep the
// original decimal text (including trailing zeroes) and scale for each revision.
export function applyEdits(previous: RawProfile, input: Record<string, string>) {
  const raw = { ...previous };
  for (const field of fields) {
    if (!Object.hasOwn(input, field)) continue;
    const value = input[field];
    if (value.trim() || previous[field] !== undefined) raw[field] = value;
  }
  if (input.noExperience === "yes" && !raw.experience?.trim()) raw.experience = "";
  else if (Object.hasOwn(input, "experience") && !raw.experience?.trim()) delete raw.experience;
  return raw;
}

function list(raw: string | undefined, separator: string | RegExp) {
  return raw === undefined ? null : raw.split(separator).map(s => s.trim()).filter(Boolean);
}

// Downstream consumers receive a structured projection, never a replacement
// for the original input. The store controls which revisions are confirmed.
export function facts(raw: RawProfile) {
  const skills = levels.flatMap(level =>
    (list(raw[level], ",") ?? []).map(name => ({ name, proficiency: level })));
  return {
    demoName: raw.demoName,
    education: {
      degree: raw.degree, branch: raw.branch, college: raw.college, graduationYear: raw.year,
      grade: raw.grade, scale: raw.scale, gradeType: raw.gradeType,
    },
    skills: levels.every(level => raw[level] === undefined) ? null : skills,
    projects: list(raw.projects, /\r?\n/), experience: list(raw.experience, /\r?\n/),
    experienceYears: raw.experience === "" ? "0" : raw.experienceYears?.trim() || undefined,
    certificates: list(raw.certificates, /\r?\n/), links: list(raw.links, /\r?\n/),
    preferences: {
      roles: list(raw.roles, ","), cities: list(raw.cities, ","), mode: raw.mode,
      availability: raw.availability, salary: raw.salary, currency: raw.currency, period: raw.period,
    },
  };
}

export function completeness(raw: RawProfile) {
  const core: Field[] = ["degree", "branch", "college", "year", "gradeType", "grade", "scale",
    "projects", "roles", "cities", "mode", "availability"];
  const profile = facts(raw);
  const missing = core.filter(key => key === "roles" || key === "cities"
    ? !profile.preferences[key]?.length : !raw[key]?.trim()).map(field => ({ field, label: labels[field] }));
  if (!profile.skills?.length) missing.push({ field: "beginner", label: "At least one skill" });
  return { total: core.length + 1, missing };
}

export function validate(raw: RawProfile, confirming: boolean): Errors {
  const errors: Errors = {};
  for (const field of fields) {
    const value = raw[field];
    if (!value) continue;
    if (value.length > limit(field)) errors[field] = `Use at most ${limit(field)} characters.`;
    if (choices[field] && !choices[field].includes(value)) errors[field] = "Choose a listed option.";
    if (!multiline.includes(field) && /[\r\n]/.test(value)) errors[field] = "Use a single line.";
  }
  if (raw.year && !/^(19|20|21)\d{2}$/.test(raw.year.trim())) errors.year = "Enter a four-digit year from 1900 to 2199.";
  const years = raw.experienceYears?.trim();
  if (years && !/^(0|[1-9]\d?)$/.test(years)) errors.experienceYears = "Enter whole years from 0 to 99.";
  else if (years && years !== "0" && raw.experience === "") {
    errors.experienceYears = "Clear the years or uncheck No work experience yet.";
  }
  for (const key of ["grade", "scale", "salary"] as const) {
    const value = raw[key]?.trim();
    if (value && !/^\d{1,12}(?:\.\d{1,6})?$/.test(value)) errors[key] = "Enter a non-negative decimal number.";
  }
  if (raw.scale?.trim() && Number(raw.scale) <= 0) errors.scale = "Use a scale greater than zero.";
  if (raw.gradeType === "Percentage" && raw.scale?.trim() && Number(raw.scale) !== 100) {
    errors.scale = "Use 100 as the percentage scale.";
  }
  if (raw.scale?.trim() && Number(raw.grade) > Number(raw.scale)) errors.grade = "Grade cannot exceed its scale.";
  if (confirming) {
    const groups: Field[][] = [["gradeType", "grade", "scale"], ["salary", "currency", "period"]];
    for (const group of groups) {
      if (group.some(key => raw[key]?.trim())) {
        for (const key of group) if (!raw[key]?.trim()) errors[key] = "Complete this group to confirm, or save a draft.";
      }
    }
  }
  for (const link of list(raw.links, /\r?\n/) ?? []) {
    const url = URL.parse(link);
    if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) {
      errors.links = "Use one HTTP or HTTPS link per line, without credentials.";
    }
  }
  const seen = new Set<string>();
  for (const { name, proficiency } of facts(raw).skills ?? []) {
    if (seen.has(name.toLowerCase())) errors[proficiency] = "List each skill only once.";
    seen.add(name.toLowerCase());
  }
  return errors;
}
