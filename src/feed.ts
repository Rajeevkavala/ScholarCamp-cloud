import { isDeepStrictEqual } from "node:util";
import { parseLever, site } from "./lever.ts";
import { limits, normalizeUrl, type Listing } from "./job.ts";

// The only configured board is fictional. No default HTTP client.
export const board = Object.freeze({ slug: "scholarcamp-demo", employer: "Example Orchard Studio" });
export const source = "synthetic-greenhouse/" + board.slug;
export const maxBytes = 128 * 1024;
export const maxRows = 50;
export type Transport = (request: Request) => Promise<Response>;
export type Post = { listing: Listing; originalUrl: string; updatedAt: string; lever?: { applyUrl: string; commitment: string } };
export type Failure = "timeout" | "limited" | "malformed" | "partial" | "oversize" | "unavailable";
export type Batch = { status: "ready" | "empty"; posts: Post[] } | { status: Failure };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function field(value: unknown, max: number) {
  if (typeof value !== "string" || value.length > max || /\p{Cc}/u.test(value.replace(/[\t\r\n]/g, ""))) return;
  return value.trim().replace(/\s+/gu, " ");
}

function timestamp(value: unknown): value is string {
  if (typeof value !== "string" ||
      !/^[1-9]\d{3}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

function normalize(row: unknown): Post | undefined {
  if (!object(row)) return;
  // id identifies the job post. Two posts may share an internal job, title or URL.
  const id = row.id;
  if (!(typeof id === "number" && Number.isSafeInteger(id) && id > 0) &&
      !(typeof id === "string" && /^\d{1,16}$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0)) return;
  const title = field(row.title, limits.title);
  if (row.location != null && !object(row.location)) return;
  const location = field(row.location?.name ?? "", limits.location);
  const company = field(row.company_name ?? "", limits.employer);
  const originalUrl = row.absolute_url;
  if (!title || location === undefined || company === undefined || !timestamp(row.updated_at) ||
      typeof originalUrl !== "string" || originalUrl.length > limits.sourceUrl ||
      !/^https?:\/\/[^/\\?#@]+(?:[/?#]|$)/i.test(originalUrl) || /[\\<>]|\p{Cf}/u.test(originalUrl)) return;
  const sourceUrl = normalizeUrl(originalUrl);
  if (!sourceUrl || sourceUrl.length > limits.sourceUrl) return;
  const content = row.content ?? "";
  if (typeof content !== "string" || content.length > limits.description ||
      /\p{Cc}/u.test(content.replace(/[\t\r\n]/g, ""))) return;
  // Keep description markup literal. All display paths escape it as plain text.
  return {
    originalUrl, updatedAt: row.updated_at,
    listing: {
      title, employer: company || board.employer, location, sourceUrl, postingId: String(Number(id)),
      description: content.trim(), postedOn: "", deadline: "", requiredSkills: "", preferredSkills: "",
      graduation: "", gradYear: "", salary: "", currency: "", period: "", workMode: "",
      experience: "", fresher: "", internship: "",
    },
  };
}

function parse(value: unknown): Batch {
  if (!object(value) || !Array.isArray(value.jobs) || "error" in value || "errors" in value) return { status: "malformed" };
  if (value.jobs.length > maxRows) return { status: "oversize" };
  if ([value, value.meta].some(v => object(v) && (v.partial || v.has_more || v.next || v.next_page))) {
    return { status: "partial" };
  }
  if (value.meta !== undefined) {
    if (!object(value.meta) || !Number.isSafeInteger(value.meta.total) || Number(value.meta.total) < 0) {
      return { status: "malformed" };
    }
    if (value.meta.total !== value.jobs.length) return { status: "partial" };
  }
  const unique = new Map<string, Post>();
  for (const row of value.jobs) {
    const post = normalize(row);
    if (!post) return { status: "malformed" };
    const previous = unique.get(post.listing.postingId);
    if (previous && !isDeepStrictEqual(post, previous)) return { status: "malformed" };
    unique.set(post.listing.postingId, post);
  }
  return { status: unique.size ? "ready" : "empty", posts: [...unique.values()] };
}

async function receive(transport: Transport, request: Request, lever: boolean): Promise<Batch> {
  const { url, signal } = request;
  const response = await transport(request);
  const reader = response.body?.getReader();
  const cancel = () => { void reader?.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) return { status: "timeout" };
    if (response.redirected || (response.url && response.url !== url)) return { status: "unavailable" };
    if (response.status === 429) return { status: "limited" };
    if (response.status === 206 || response.headers.has("content-range") ||
        /\brel\s*=\s*"?next\b/i.test(response.headers.get("link") ?? "")) return { status: "partial" };
    if (response.status !== 200) return { status: "unavailable" };
    if (!reader || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return { status: "malformed" };
    }
    const length = response.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return { status: "oversize" };
    const bytes = new Uint8Array(maxBytes);
    let size = 0;
    for (let chunks = 0; ; chunks++) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal.aborted) return { status: "timeout" };
      if (chunks >= 512 || size + value.byteLength > maxBytes) return { status: "oversize" };
      bytes.set(value, size);
      size += value.byteLength;
    }
    if (length !== null && !response.headers.has("content-encoding") && Number(length) !== size) return { status: "partial" };
    try {
      const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
      return lever ? parseLever(data, maxRows) : parse(data);
    } catch {
      return { status: "malformed" };
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

type Options = { enabled?: boolean; board?: string; transport?: Transport };
export async function listJobs(options: Options = {}): Promise<Batch | { status: "disabled" }> {
  if (options.enabled !== true || options.board !== board.slug || !options.transport) return { status: "disabled" };
  return bounded(options.transport, false);
}

export async function listLever(options: { enabled?: boolean; site?: string; transport?: Transport } = {}):
    Promise<Batch | { status: "disabled" }> {
  if (options.enabled !== true || options.site !== site.slug || !options.transport) return { status: "disabled" };
  return bounded(options.transport, true);
}

async function bounded(transport: Transport, lever: boolean): Promise<Batch> {
  const controller = new AbortController();
  const url = lever ? `https://api.lever.co/v0/postings/${site.slug}?mode=json` :
    `https://boards-api.greenhouse.io/v1/boards/${board.slug}/jobs?content=true`;
  const request = new Request(url, {
    method: "GET", headers: { Accept: "application/json" }, signal: controller.signal,
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
  });
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<Batch>(resolve => {
    timer = setTimeout(() => {
      resolve({ status: "timeout" });
      // Node can detach a collected Request from its parent signal while
      // a pending transport still holds the child signal. Retain it here.
      if (!request.signal.aborted) controller.abort();
    }, 1500);
  });
  try {
    return await Promise.race([receive(transport, request, lever), deadline]);
  } catch {
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
