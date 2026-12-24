import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { board, listJobs, maxBytes, maxRows } from "../../src/integrations/job-feeds/feed.ts";
import { sampleTransport } from "../../src/fixtures/demo-feed.ts";
import { localJobs } from "../../src/modules/jobs/job-store.ts";

const run = transport => listJobs({ enabled: true, board: board.slug, transport });
const parse = data => run(async () => Response.json(data));
const post = {
  id: 89, internal_job_id: 120, title: "  Sample  role ", location: { name: "  Test City " },
  updated_at: "2026-08-12T11:30:00+05:30", absolute_url: "https://EXAMPLE.invalid:443/jobs/89?utm_medium=demo&group=1",
  content: "<p>Synthetic description</p>",
};
const single = { jobs: [post], meta: { total: 1 } };
const json = { "Content-Type": "application/json" };

test("P19 disabled by default, fixed board GET only, no redirects, credentials, retries or arbitrary URLs", async () => {
  const seen = [];
  const transport = async request => {
    seen.push(request);
    return Response.redirect("https://example.invalid/jobs/89");
  };
  for (const options of [{}, { transport, board: board.slug }, { enabled: true, board: board.slug },
    { enabled: true, board: "https://example.invalid", transport }, { enabled: true, board: "../other", transport }]) {
    assert.deepEqual(await listJobs(options), { status: "disabled" });
  }
  assert.equal(seen.length, 0);
  assert.deepEqual(await run(transport), { status: "unavailable" });
  assert.equal(seen.length, 1);
  const [request] = seen;
  assert.equal(request.method, "GET");
  assert.equal(request.url, "https://boards-api.greenhouse.io/v1/boards/scholarcamp-demo/jobs?content=true");
  assert.equal(request.redirect, "error");
  assert.equal(request.credentials, "omit");
  assert.equal(request.referrerPolicy, "no-referrer");
  assert.deepEqual([...request.headers], [["accept", "application/json"]]);
  assert.equal(request.body, null);
});

test("P19 job-post identity, trusted fallback, offset, literal content, display URL and optional unknowns", async () => {
  const result = await parse({ jobs: [post, { ...post, id: "00089" },
    { ...post, id: 90, company_name: "Fixture company", location: null, content: undefined }], meta: { total: 3 } });
  assert.equal(result.status, "ready");
  assert.equal(result.posts.length, 2);
  const [first, second] = result.posts;
  assert.equal(first.originalUrl, post.absolute_url);
  assert.equal(first.updatedAt, post.updated_at);
  assert.equal(first.listing.sourceUrl, "https://example.invalid/jobs/89?group=1");
  assert.equal(first.listing.title, "Sample role");
  assert.equal(first.listing.location, "Test City");
  assert.equal(first.listing.description, post.content);
  assert.equal(first.listing.employer, board.employer);
  assert.equal(first.listing.postingId, "89");
  assert.equal(second.listing.postingId, "90");
  assert.equal(second.listing.employer, "Fixture company");
  for (const key of ["location", "description", "deadline", "postedOn", "gradYear", "salary", "experience", "workMode"]) {
    assert.equal(second.listing[key], "");
  }
  assert.deepEqual(await parse({ jobs: [] }), { status: "empty", posts: [] });
  assert.deepEqual(await parse({ jobs: [post, { ...post, title: "Conflict" }] }), { status: "malformed" });
});

test("P19 bad rows, inconsistent counts, invalid timestamps and unsafe display addresses fail the entire list", async () => {
  const bad = [null, ...[0, -1, "0", "1.5", 2.5, "x", Number.MAX_SAFE_INTEGER + 1].map(id => ({ id })),
    { title: " " }, { location: { name: false } }, { content: {} }, { content: "x".repeat(16001) },
    { updated_at: "2026-02-30T11:30:00Z" }, { updated_at: "2026-08-01" }, { updated_at: null },
    ...["javascript:void(0)", "https://name@example.invalid/job", "https://@example.invalid", "http:example.invalid",
      "//example.invalid", "https://example.invalid/line one"].map(absolute_url => ({ absolute_url }))];
  for (const invalid of bad) {
    assert.deepEqual(await parse({ jobs: [post, invalid && { ...post, id: 91, ...invalid }] }), { status: "malformed" });
  }
  for (const invalid of [null, {}, { jobs: {} }, { jobs: [], errors: ["sample"] }, { jobs: [], meta: { total: "0" } }]) {
    assert.deepEqual(await parse(invalid), { status: "malformed" });
  }
  assert.deepEqual(await parse({ jobs: [post], meta: { total: 2 } }), { status: "partial" });
  assert.deepEqual(await parse({ jobs: [], meta: { total: 1 } }), { status: "partial" });
  assert.deepEqual(await parse({ jobs: [], meta: { total: 0, next_page: 2 } }), { status: "partial" });
  assert.deepEqual(await parse({ jobs: [post], partial: true }), { status: "partial" });
});

test("P19 caps rows, chunks and decoded bytes and rejects malformed JSON, bad encoding and partial responses", async () => {
  assert.equal((await parse({ jobs: Array(maxRows + 1).fill(post) })).status, "oversize");
  for (const [response, status] of [
    [new Response("{}", { headers: { ...json, "content-length": String(maxBytes + 1) } }), "oversize"],
    [new Response("x".repeat(maxBytes + 1), { headers: json }), "oversize"],
    [new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1)); } }), { headers: json }), "oversize"],
    [new Response("not JSON", { headers: json }), "malformed"],
    [new Response(new Uint8Array([255]), { headers: json }), "malformed"],
    [new Response(JSON.stringify(single)), "malformed"],
    [Response.json(single, { status: 206 }), "partial"],
    [Response.json(single, { headers: { "content-length": "12345" } }), "partial"],
    [Response.json(single, { headers: { link: '<https://example.invalid>; rel="next"' } }), "partial"],
    [new Response(null, { status: 503 }), "unavailable"],
  ]) assert.deepEqual(await run(async () => response), { status });
});

function local(t) {
  const directory = mkdtempSync(join(tmpdir(), "feed-demo-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let time = Date.parse("2026-08-15T00:00:00Z");
  return { directory, jobs: localJobs(directory, () => time += 1000) };
}

test("P19 timeouts abort both pending transport and stalled body, failures keep the last complete list", async t => {
  const { jobs } = local(t);
  const owner = "student-a";
  const current = () => jobs.search(owner, { company: board.employer }, "2026-08-15");
  const initial = await run(sampleTransport("original"));
  assert.ok(jobs.feed.record(owner, 0, initial));
  const before = current();
  const status = jobs.feed.status(owner);
  let signal, cancelled = false;
  const results = await Promise.all([
    run(request => { signal = request.signal; return new Promise(() => {}); }),
    run(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: json })),
    run(sampleTransport("limited")), run(sampleTransport("partial")), parse({ jobs: [post, null] }),
    run(async () => { throw new Error("Private transport details"); }),
  ]);
  assert.equal(signal.aborted, true);
  assert.ok(cancelled);
  assert.deepEqual(results.map(r => r.status), ["timeout", "timeout", "limited", "partial", "malformed", "unavailable"]);
  for (const batch of results) {
    const prior = jobs.feed.status(owner);
    assert.ok(jobs.feed.record(owner, prior.sequence, batch));
    const after = jobs.feed.status(owner);
    assert.equal(after.status, batch.status);
    assert.ok(after.checked > prior.checked);
    assert.equal(after.retrieved, status.retrieved);
    assert.deepEqual(current(), before);
  }
  assert.equal(jobs.feed.record(owner, 0, await parse({ jobs: [] })), false);
  assert.deepEqual(current(), before);
});

test("P19 storage failure rolls back all membership, snapshot and timestamp changes", async t => {
  const { jobs, directory } = local(t);
  const owner = "student-a";
  const before = await run(sampleTransport("original"));
  assert.ok(jobs.feed.record(owner, 0, before));
  const state = jobs.feed.status(owner);
  const visible = () => jobs.search(owner, { company: board.employer }, "2026-08-15");
  const rows = visible();
  const db = new DatabaseSync(join(directory, "jobs", "imports.sqlite"));
  try {
    db.exec(`CREATE TRIGGER interrupt_snapshot BEFORE INSERT ON feed_snapshots
      BEGIN SELECT RAISE(ABORT, 'sample interruption'); END`);
    const changed = await parse(single);
    assert.throws(() => jobs.feed.record(owner, 1, changed), /sample interruption/);
    assert.deepEqual(visible(), rows);
    assert.deepEqual(jobs.feed.status(owner), state);
    assert.equal(db.prepare("SELECT count(*) AS n FROM feed_posts").get().n, 2);
    db.exec("DROP TRIGGER interrupt_snapshot");
    assert.ok(jobs.feed.record(owner, 1, changed));
  } finally {
    db.close();
  }
});

test("P19 manual integration check with synthetic list, storage and filtered discovery", {
  skip: process.env.SCHOLARCAMP_FEED_CHECK === "synthetic" ? false : "Opt in explicitly to the synthetic check",
}, async t => {
  const { jobs } = local(t);
  const owner = "student-a";
  const sample = await run(sampleTransport("original"));
  assert.equal(sample.status, "ready");
  assert.ok(jobs.feed.record(owner, 0, sample));
  const result = jobs.search(owner, { company: board.employer, location: "Hyderabad" }, "2026-08-15");
  assert.equal(result.total, 1);
  assert.equal(result.items[0].listing.postingId, "73101");
  assert.equal(result.items[0].feed.revision, 1);
});
