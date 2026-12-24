import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { board, listJobs, listLever, maxBytes, maxRows } from "../../src/integrations/job-feeds/feed.ts";
import { leverSource, site } from "../../src/integrations/job-feeds/lever.ts";
import { leverTransport, sampleTransport } from "../../src/fixtures/demo-feed.ts";
import { localJobs } from "../../src/modules/jobs/job-store.ts";

const owner = "student-a";
const town = { company: site.employer, location: "Hyderabad" };
const run = transport => listLever({ enabled: true, site: site.slug, transport });
const parse = json => run(async () => Response.json(json));
const row = {
  id: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", text: "  Sample    developer ",
  categories: { location: " Test   City ", commitment: "FULL    TIME" }, workplaceType: "hybrid",
  hostedUrl: "https://example.invalid/board/1?utm_source=demo", applyUrl: "https://example.invalid/board/1/apply",
  description: "<p>Sample markup</p>",
};

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "lever-demo-"));
  const jobs = localJobs(dir);
  const active = filters => jobs.search(owner, { company: site.employer, ...filters }, "2026-08-15");
  jobs.lever.status(owner);
  const db = new DatabaseSync(join(dir, "jobs", "imports.sqlite"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { jobs, active, dir, db };
}

test("P30 Lever requires an explicit local transport and fixed site, one bounded GET and no redirects", async () => {
  const seen = [];
  const transport = async request => {
    seen.push(request);
    return Response.redirect(row.hostedUrl);
  };
  for (const options of [{}, { transport, site: site.slug }, { enabled: true, site: site.slug },
    { enabled: true, transport, site: row.hostedUrl }, { enabled: true, transport, site: "../other" }]) {
    assert.deepEqual(await listLever(options), { status: "disabled" });
  }
  assert.equal(seen.length, 0);
  assert.deepEqual(await run(transport), { status: "unavailable" });
  assert.equal(seen.length, 1);
  const [request] = seen;
  assert.equal(request.url, "https://api.lever.co/v0/postings/orchard-demo?mode=json");
  assert.deepEqual([request.method, request.body, request.credentials, request.redirect, request.referrerPolicy],
    ["GET", null, "omit", "error", "no-referrer"]);
  assert.deepEqual([...request.headers], [["accept", "application/json"]]);
  assert.equal((await parse(Array(maxRows + 1).fill(row))).status, "oversize");
  assert.equal((await parse(["x".repeat(maxBytes)])).status, "oversize");
  assert.equal((await run(async () => Response.json([], { headers: { link: '<https://example.invalid>; rel="next"' } }))).status,
    "partial");
});

test("P30 timeout reaches both transport signals even when only the signals are retained", () => {
  // Force collection in a disposable child only. The two promises never
  // settle and the transport intentionally does not keep either Request.
  execFileSync(process.execPath, ["--expose-gc", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { board, listJobs, listLever } from "./src/integrations/job-feeds/feed.ts";
    import { site } from "./src/integrations/job-feeds/lever.ts";
    const signals = [];
    const transport = req => { signals.push(req.signal); return new Promise(() => {}); };
    const pending = Promise.all([
      listJobs({ enabled: true, board: board.slug, transport }),
      listLever({ enabled: true, site: site.slug, transport }),
    ]);
    for (let i = 0; i < 2; i++) {
      await new Promise(resolve => setImmediate(resolve));
      global.gc();
    }
    assert.deepEqual((await pending).map(r => r.status), ["timeout", "timeout"]);
    assert.deepEqual(signals.map(s => s.aborted), [true, true]);
  `], { timeout: 15000 });
});

test("P30 Lever normalizes fixed-site identity, separate addresses, optional unknowns and rejects bad lists", async () => {
  const result = await parse([row, { ...row, id: row.id.toLowerCase() }]);
  assert.equal(result.posts.length, 1);
  const [{ listing, originalUrl, lever, updatedAt }] = result.posts;
  assert.equal(listing.postingId, row.id.toLowerCase());
  assert.equal(listing.employer, site.employer);
  assert.equal(listing.title, "Sample developer");
  assert.equal(listing.location, "Test City");
  assert.equal(listing.workMode, "Hybrid");
  assert.equal(listing.description, row.description);
  assert.equal(listing.sourceUrl, "https://example.invalid/board/1");
  assert.equal(originalUrl, row.hostedUrl);
  assert.deepEqual(lever, { commitment: "Full-time", applyUrl: row.applyUrl });
  assert.equal(updatedAt, "");
  const empty = (await parse([{ ...row, applyUrl: null, categories: null, workplaceType: "unspecified" }])).posts[0];
  assert.deepEqual(empty.lever, { applyUrl: "", commitment: "" });
  for (const k of ["postedOn", "deadline", "workMode", "location", "internship"]) assert.equal(empty.listing[k], "");
  assert.deepEqual(await parse([]), { status: "empty", posts: [] });
  for (const invalid of [null, {}, [row, null], [row, { ...row, text: "Conflict" }],
    ...[{ id: "invalid" }, { text: "" }, { categories: [] }, { categories: { commitment: true } },
      { hostedUrl: "file:///sample" }, { applyUrl: "javascript:void(0)" }, { description: {} },
      { descriptionPlain: "x".repeat(16001) }].map(change => [{ ...row, ...change }])]) {
    assert.deepEqual(await parse(invalid), { status: "malformed" });
  }
});

test("P30 last good sources are independent through failures, empty lists, re-listing and changed metadata", async t => {
  const { jobs, active, db } = setup(t);
  const original = await parse([row]);
  const green = await listJobs({ enabled: true, board: board.slug, transport: sampleTransport("original") });
  assert.equal(jobs.lever.record(owner, 0, green), false);
  assert.ok(jobs.lever.record(owner, 0, original));
  assert.ok(jobs.feed.record(owner, 0, green));
  const before = active();
  assert.equal(before.total, 3);
  const status = jobs.lever.status(owner), independent = jobs.feed.status(owner);
  const record = batch => assert.ok(jobs.lever.record(owner, jobs.lever.status(owner).sequence, batch));
  let signal;
  const timeout = await run(req => { signal = req.signal; return new Promise(() => {}); });
  assert.ok(signal.aborted);
  assert.equal(timeout.status, "timeout");
  for (const result of [timeout, await run(leverTransport("limited")), await run(leverTransport("partial")),
    await parse([row, null]), await run(async () => { throw new Error("test only"); })]) {
    assert.ok(!("posts" in result));
    record(result);
    assert.equal(jobs.lever.status(owner).retrieved, status.retrieved);
    assert.deepEqual(jobs.feed.status(owner), independent);
    assert.deepEqual(active(), before);
  }
  record(await parse([]));
  assert.equal(active().total, 2);
  assert.equal(jobs.lever.status(owner).status, "empty");
  record(original);
  assert.deepEqual(active(), before);
  const first = active({ location: "Test City" }).items[0];
  record(await parse([{ ...row, applyUrl: row.applyUrl + "?ref=2" }]));
  const changed = active({ location: "Test City" }).items[0];
  assert.equal(changed.feed.source, leverSource);
  assert.equal(changed.feed.previous, first.id);
  assert.equal(changed.feed.revision, 2);
  assert.equal(jobs.opportunity(owner, first.id).feed.applyUrl, row.applyUrl);
  assert.equal(jobs.feed.record(owner, 1, { status: "empty", posts: [] }), true);
  assert.equal(active().total, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM feed_snapshots").get().n, 4);
});

test("P30 failed match transaction cannot publish a partial feed or advance the sequence", async t => {
  const { jobs, active, db } = setup(t);
  const id = jobs.searches.save(owner, town);
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON search_matches BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
  const batch = await run(leverTransport("original"));
  assert.throws(() => jobs.lever.record(owner, 0, batch), /test rollback/);
  assert.equal(jobs.lever.status(owner).sequence, 0);
  assert.equal(active().total, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM lever_snapshots").get().n, 0);
  db.exec("DROP TRIGGER stop");
  assert.ok(jobs.lever.record(owner, 0, batch));
  assert.equal(jobs.searches.read(owner, id, 1).hits.length, 1);
});

// Two fresh Node processes read the same pre-write state before the parent
// releases either writer. No HTTP clients or external services are involved.
async function race(dir, mode, search = "", match = "") {
  const code = `
    import { localJobs } from "./src/modules/jobs/job-store.ts";
    import { listLever } from "./src/integrations/job-feeds/feed.ts";
    import { site } from "./src/integrations/job-feeds/lever.ts";
    import { leverTransport } from "./src/fixtures/demo-feed.ts";
    const [dir, mode, search, match] = process.argv.slice(1);
    const jobs = localJobs(dir), owner = "student-a";
    const state = jobs.lever.status(owner);
    const batch = await listLever({ enabled: true, site: site.slug, transport: leverTransport("original") });
    process.stdin.once("data", () => {
      const result = mode === "save" ? jobs.searches.save(owner, { company: site.employer, location: "Hyderabad" })
        : mode === "dismiss" ? jobs.searches.dismiss(owner, search, match)
        : jobs.lever.record(owner, state.sequence, batch);
      console.log(String(result));
    });
    console.log("ready");
  `;
  const pair = [0, 1].map(() => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code, dir, mode, search, match],
      { timeout: 15000, stdio: ["pipe", "pipe", "inherit"] });
    const closed = once(child, "close");
    const ready = Promise.race([once(child.stdout, "data").then(([v]) => assert.equal(String(v).trim(), "ready")),
      closed.then(() => { throw new Error("Writer exited before barrier"); })]);
    return { child, closed, ready };
  });
  await Promise.all(pair.map(p => p.ready));
  return Promise.all(pair.map(async ({ child, closed }) => {
    let value = "";
    child.stdout.on("data", v => value += v);
    child.stdin.end("go");
    assert.equal((await closed)[0], 0);
    return value.trim();
  }));
}

test("P30 parallel save, refresh and dismiss serialize without duplicate matches or snapshot drift", async t => {
  const { jobs, dir, db } = setup(t);
  const [id, same] = await race(dir, "save");
  assert.equal(id, same);
  assert.equal(jobs.searches.list(owner).length, 1);
  assert.deepEqual((await race(dir, "refresh")).sort(), ["false", "true"]);
  const { hits } = jobs.searches.read(owner, id, 1);
  assert.equal(hits.length, 1);
  const pinned = jobs.opportunity(owner, hits[0].snapshot);
  assert.ok(jobs.setSaved(owner, pinned.id, true));
  const batch = await listJobs({ enabled: true, board: board.slug, transport: sampleTransport("original") });
  assert.ok(jobs.feed.record(owner, 0, batch));
  const [green] = jobs.search(owner, town, "2026-08-15").items;
  assert.equal(green.feed.peer, pinned.id);
  assert.equal(green.feed.bookmark, pinned.id);
  assert.equal(green.feed.post, pinned.feed.post);
  assert.deepEqual(jobs.searches.read(owner, id, 1).hits, hits);
  assert.deepEqual(await race(dir, "dismiss", id, hits[0].id), ["true", "true"]);
  assert.ok(jobs.lever.record(owner, 1, await run(leverTransport("original"))));
  const reopened = localJobs(dir);
  assert.equal(reopened.searches.read(owner, id, 1).search.dismissed, 1);
  assert.equal(reopened.searches.read(owner, id, 1).hits.length, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM search_matches").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM feed_snapshots").get().n, 5);
});
