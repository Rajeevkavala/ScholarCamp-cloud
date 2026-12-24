import type { Opportunity } from "../jobs/discovery.ts";
import { digest } from "../jobs/job.ts";
import { choices } from "../profile/profile.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { VersionInfo } from "../resumes/version-store.ts";

export const groups = ["Blue", "Green"] as const;
export type Group = typeof groups[number] | "";
export type DocumentRef = Pick<VersionInfo, "id" | "revision">;
export type Preview = {
  listing: string; role: string; profile: number; name: string; year: string;
  group: Group; document: DocumentRef | null;
};

export function validGroup(value: string): value is Group {
  return value === "" || groups.some(group => group === value);
}

// The fixture has a fixed schema. Never infer a name from an account, a role
// from preferences, a current city from desired cities or facts from free text.
export function mapped(item: Opportunity, confirmed: ReturnType<ProfileStore["confirmed"]>): Preview {
  const name = confirmed?.facts.demoName;
  const year = confirmed?.facts.education.graduationYear?.trim();
  return {
    listing: digest(item.listing), role: item.listing.title,
    profile: confirmed?.revision ?? 0,
    name: name && choices.demoName?.includes(name) ? name : "",
    year: year && /^(19|20|21)\d{2}$/.test(year) ? year : "",
    group: "", document: null,
  };
}

export function permitted(rows: VersionInfo[], job: string, listing: string): DocumentRef[] {
  return rows.filter(v => !v.tailoredJob || (v.tailoredJob === job && v.tailoredListing === listing))
    .map(({ id, revision }) => ({ id, revision }));
}

export function missing(data: Preview) {
  const gaps: string[] = [];
  if (!data.name) gaps.push("Confirmed synthetic name");
  if (!data.role) gaps.push("Job role");
  if (!data.document) gaps.push("Résumé version");
  if (!data.group) gaps.push("Practice group");
  return gaps;
}
