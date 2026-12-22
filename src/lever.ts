import { isDeepStrictEqual } from "node:util";
import { limits, normalizeUrl } from "./job.ts";
import type { Batch, Post } from "./feed.ts";

export const site = Object.freeze({ slug: "orchard-demo", employer: "Example Orchard Studio" });
export const leverSource = "synthetic-lever/" + site.slug;
export const commitments = ["Full-time", "Part-time", "Internship", "Contract"];

// Trusted fixture manifest. Neither a description nor a response field can
// claim the shared requisition. Every other posting keeps its own identity.
export const opening = Object.freeze({
  reference: "Orchard HYD-01", greenhouse: "73101", lever: "10000000-0000-4000-8000-000000000001",
});

function field(value: unknown, max: number) {
  if (typeof value !== "string" || value.length > max || /\p{Cc}/u.test(value.replace(/[\t\r\n]/g, ""))) return;
  return value.trim().replace(/\s+/gu, " ");
}

function address(value: unknown): value is string {
  return typeof value === "string" && value.length <= limits.sourceUrl &&
    /^https:\/\/[^/\\?#@]+(?:[/?#]|$)/i.test(value) && Boolean(normalizeUrl(value));
}

function posting(row: unknown): Post | undefined {
  if (!row || typeof row !== "object" || Array.isArray(row)) return;
  const data = row as Record<string, unknown>;
  const { id, hostedUrl, applyUrl } = data;
  if (typeof id !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) ||
      !address(hostedUrl) || (applyUrl != null && !address(applyUrl))) return;
  const sourceUrl = normalizeUrl(hostedUrl);
  if (!sourceUrl || sourceUrl.length > limits.sourceUrl) return;
  const categories = data.categories ?? {};
  if (typeof categories !== "object" || Array.isArray(categories)) return;
  const title = field(data.text, limits.title);
  const location = field("location" in categories ? categories.location ?? "" : "", limits.location);
  const raw = field("commitment" in categories ? categories.commitment ?? "" : "", 80);
  const workplace = field(data.workplaceType ?? "", 80);
  const text = data.descriptionPlain ?? data.description ?? "";
  if (!title || location === undefined || raw === undefined || workplace === undefined ||
      typeof text !== "string" || field(text, limits.description) === undefined) return;
  const commitment = commitments.find(c => c.toLowerCase() === raw.toLowerCase().replace(/\s+/g, "-")) ?? raw;
  const workMode = ["Remote", "Hybrid", "On-site"].find(m => m.toLowerCase() === workplace.toLowerCase()) ?? "";
  return {
    originalUrl: hostedUrl, updatedAt: "", lever: { commitment, applyUrl: applyUrl ?? "" },
    listing: {
      title, employer: site.employer, location, sourceUrl, postingId: id.toLowerCase(),
      description: text.trim(), postedOn: "", deadline: "", requiredSkills: "", preferredSkills: "",
      graduation: "", gradYear: "", salary: "", currency: "", period: "", workMode,
      experience: "", fresher: "", internship: commitment === "Internship" ? "Yes" : "",
    },
  };
}

export function parseLever(value: unknown, maxRows: number): Batch {
  if (!Array.isArray(value)) return { status: "malformed" };
  if (value.length > maxRows) return { status: "oversize" };
  const unique = new Map<string, Post>();
  for (const raw of value) {
    const post = posting(raw);
    if (!post) return { status: "malformed" };
    const key = post.listing.postingId;
    if (unique.has(key) && !isDeepStrictEqual(unique.get(key), post)) return { status: "malformed" };
    unique.set(key, post);
  }
  return { status: unique.size ? "ready" : "empty", posts: [...unique.values()] };
}
