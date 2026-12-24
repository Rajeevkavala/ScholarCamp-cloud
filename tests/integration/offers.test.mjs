import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { localJobs } from "../../src/modules/jobs/job-store.ts";
import { blankAssumptions, blankTerms, breakdown, money, rupees, validate } from "../../src/modules/offers/offers.ts";
import { createApp } from "../../src/app/server.ts";

const sample = { ...blankTerms, label: "Example <A> & Co", fixed: "₹6,00,000", ctc: "8.5", ctcUnit: "LPA",
  joining: "50000", joiningStatus: "guaranteed", joiningMonth: "1",
  employer: "25000", stock: "100000", vesting: "Unvested until month 48" };
const model = (terms, assumptions = {}) => breakdown({
  terms: { ...blankTerms, ...terms }, assumptions: { ...blankAssumptions, ...assumptions },
});

test("P35 annual INR and LPA are identical through the last rupee, with strict bounds and nulls", () => {
  for (const [inr, lpa, expected] of [
    ["0", "0", 0n], ["1", "0.00001", 1n], ["600000", "6.0", 600000n],
    ["₹6,00,001", "6.00001", 600001n], ["₹ 99,99,99,999", "9999.99999", 999999999n],
  ]) {
    assert.equal(rupees(inr), expected);
    assert.equal(rupees(lpa, "LPA"), expected);
    assert.equal(rupees(money(expected)), expected);
  }
  assert.equal(rupees(" "), null);
  assert.equal(rupees("", "LPA"), null);
  assert.equal(rupees("", "other"), undefined);
  for (const value of ["-1", "+1", "5.0", "6,00000", "600,000", "1 234", "2\n", "1e3", "1,00,00,00,000",
    "₹", "1000000000", "0".repeat(21), "Infinity"]) assert.equal(rupees(value), undefined, value);
  for (const value of ["-1", "6.", ".2", "0.000001", "1.000000", "₹6", "1,000", "6e1", "10000", "NaN"]) {
    assert.equal(rupees(value, "LPA"), undefined, value);
  }
});

test("P35 first-year fixture excludes CTC, variable, contributions and grants, even with vesting", () => {
  const report = model(sample);
  assert.equal(report.ctc, 850000n);
  assert.equal(report.fixed, 600000n);
  assert.equal(report.variable, null);
  assert.equal(report.firstYear, 650000n);
  assert.equal(money(report.firstYear), "₹6,50,000");
  assert.equal(money(report.gross, true), "₹50,000");
  assert.equal(report.cash, null);
  assert.equal(report.balance, null);
  assert.ok(report.checks.some(c => c.includes("variable")));
  const other = model({ ...sample, fixed: "6", fixedUnit: "LPA", ctc: "0", variable: "3.5", variableUnit: "LPA",
    stock: "200000", vesting: "Vests in month 1" });
  assert.equal(other.variable, 350000n);
  assert.equal(other.firstYear, report.firstYear);
  assert.equal(other.gross, report.gross);
  assert.ok(other.checks.some(c => c.includes("below fixed")));
});

test("P35 bonus timing requires independent guaranteed extras in months 1 through 12", () => {
  for (const [status, month, added] of [["guaranteed", "", false], ["guaranteed", "12", true],
    ["guaranteed", "13", false], ["guaranteed", "120", false], ["unknown", "1", false],
    ["included", "1", false], ["conditional", "1", false]]) {
    const result = model({ ...sample, retention: "7000", retentionStatus: status, retentionMonth: month });
    assert.equal(result.retention.counted, added);
    assert.equal(result.firstYear, added ? 657000n : 650000n);
  }
  assert.equal(model({ ...sample, joining: "" }).firstYear, 600000n);
  assert.equal(model({ ...sample, fixed: "" }).firstYear, 50000n);
  assert.equal(model({ ...sample, joiningStatus: "included" }).firstYear, 600000n);
  for (const bad of ["0", "00", "-1", "1.5", "121", "1e1"]) {
    assert.ok(validate("terms", { ...sample, retentionMonth: bad }).retentionMonth);
  }
});

test("P35 unknown is distinct from zero in each period and monthly illustrations use entered amounts only", () => {
  const empty = model({});
  for (const key of ["ctc", "fixed", "firstYear", "employer", "stock", "variable", "gross", "cash", "balance"]) {
    assert.equal(empty[key], null);
    assert.equal(money(empty[key]), "Unknown");
  }
  const zero = model({ fixed: "0", variable: "0", stock: "0" }, { deductions: "0", expenses: "0" });
  assert.equal(zero.firstYear, 0n);
  assert.equal(money(zero.balance, true), "₹0");
  assert.ok(!zero.checks.some(c => c.includes("variable") || c.includes("vesting")));
  for (const [fixed, expected] of [["1", "₹0.08"], ["2", "₹0.17"], ["3", "₹0.25"], ["12", "₹1"]]) {
    assert.equal(money(model({ fixed }).gross, true), expected);
  }
  const first = model(sample, { location: "Hyderabad", deductions: "2500", expenses: "15000" });
  assert.equal(money(first.cash, true), "₹47,500");
  assert.equal(money(first.balance, true), "₹32,500");
  assert.deepEqual(first, model(sample, { location: "Pune", deductions: "2500", expenses: "15000" }));
  assert.equal(money(model(sample, { deductions: "0", expenses: "50001" }).balance, true), "−₹1");
  assert.equal(model(sample, { expenses: "2000" }).balance, null);
  assert.equal(model(sample, { deductions: "0" }).balance, null);
});

const root = "/offers", terms = root + "/a/terms", scenario = root + "/a/assumptions";
const owner = "student-a";
async function fixture(t, mode = "development", enabled = "1") {
  const dir = mkdtempSync(join(tmpdir(), "scholarcamp-offers-"));
  let clock = Date.UTC(2027, 6, 1);
  const app = createApp({ NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: enabled, SCHOLARCAMP_DEMO_DATA_DIR: dir }, () => clock);
  const server = createServer(app).listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  async function request(cookie, path, body, source = origin) {
    const response = await fetch(origin + path, { redirect: "manual", method: body ? "POST" : "GET",
      headers: { connection: "close", ...cookie && { cookie }, ...body && { origin: source } },
      body: body && new URLSearchParams(body) });
    if (mode === "development" && enabled === "1") assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  }
  const login = async (account = owner) => {
    const r = await request(null, "/sign-in", { account, returnTo: root });
    assert.equal(r.headers.get("location"), root);
    return r.headers.get("set-cookie").split(";")[0];
  };
  async function read(cookie, path = root) {
    const r = await request(cookie, path);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
    return r.text();
  }
  async function form(cookie, path, fields) {
    const html = await read(cookie, path);
    const hidden = Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([a-f0-9-]+)"/g)]
      .map(m => [m[1], m[2]]));
    assert.deepEqual(Object.keys(hidden), ["revision", "request", "basis"]);
    return { ...hidden, ...fields };
  }
  return { request, login, read, form, dir, expire: () => { clock += 1800001; } };
}

test("P35 HTTP two offers, exact retry after a later edit, isolated assumptions and durable base terms", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const save = await f.form(a, terms, sample);
  const r = await f.request(a, terms, save);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), root);
  const second = root + "/b/terms";
  const bTerms = { ...blankTerms, fixed: "6.00001", fixedUnit: "LPA" };
  assert.equal((await f.request(a, second, await f.form(a, second, bTerms))).status, 303);
  for (const location of ["Hyderabad", "Pune <b>fixture</b>"]) {
    const next = await f.form(a, scenario, { location, deductions: "2500", expenses: "15000" });
    assert.equal((await f.request(a, scenario, { ...next, fixed: "0" })).status, 400);
    assert.equal((await f.request(a, scenario, next)).status, 303);
    assert.equal((await f.request(a, scenario, next)).status, 303);
  }
  assert.equal((await f.request(a, terms, save)).status, 303);
  assert.equal((await f.request(a, terms, { ...save, fixed: "0" })).status, 409);
  const current = localJobs(f.dir).offers.read(owner);
  assert.equal(current.revision, 4);
  assert.deepEqual(current.a.terms, sample);
  assert.deepEqual(current.b.terms, bTerms);
  const result = await f.read(a);
  assert.match(result, /Example &lt;A&gt; &amp; Co/);
  assert.match(result, /Pune &lt;b&gt;fixture&lt;\/b&gt;/);
  assert.doesNotMatch(result, /<script|<b>fixture|Hyderabad|type="file"/);
  for (const part of ["₹6,50,000", "₹50,000", "₹47,500", "₹32,500", "₹6,00,001", "Annual fixed cash · ₹1"]) {
    assert.ok(result.includes(part), part);
  }
});

test("P35 HTTP races, stale versions, copied session and offer, expiry and private responses", async t => {
  const f = await fixture(t);
  const a = await f.login(), b = await f.login("student-b");
  const edit = await f.form(a, terms, sample);
  const stale = await f.form(a, scenario, blankAssumptions);
  assert.equal((await f.request(b, terms, edit)).status, 409);
  assert.equal((await f.request(a, root + "/b/terms", edit)).status, 409);
  assert.equal((await f.request(a, terms, edit, "null")).status, 403);
  assert.equal((await f.request(a, terms, { ...edit, owner: "student-b" })).status, 400);
  const results = await Promise.all([edit, edit].map(payload => f.request(a, terms, payload)));
  assert.deepEqual(results.map(r => r.status), [303, 303]);
  assert.equal((await f.request(a, scenario, stale)).status, 409);
  const competing = await Promise.all(["Pune", "Kochi"].map(location =>
    f.form(a, scenario, { ...blankAssumptions, location })));
  const responses = await Promise.all(competing.map(payload => f.request(a, scenario, payload)));
  assert.deepEqual(responses.map(r => r.status).sort(), [303, 409]);
  assert.equal(localJobs(f.dir).offers.read(owner).revision, 2);
  assert.doesNotMatch(await f.read(b), /Example|₹6,50,000|Pune|Kochi/);
  assert.doesNotMatch(await f.read(b, terms), /Example|6,00,000/);
  assert.equal((await f.request(b, root + "?owner=student-a")).status, 400);
  assert.equal((await f.request(b, root + "/student-a/terms")).status, 404);
  assert.equal((await f.request(await f.login(), terms, edit)).status, 409);
  f.expire();
  assert.equal((await f.request(a, terms, edit)).status, 401);
  assert.equal((await f.request(a, root)).status, 303);
  assert.equal(localJobs(f.dir).offers.read("student-b").revision, 0);
});

test("P35 HTTP invalid, forged and excessive inputs are rejected and corrected fields remain editable", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const valid = await f.form(a, terms, sample);
  for (const patch of [{ fixed: "6.000001", fixedUnit: "LPA" }, { fixed: "1e3" }, { ctcUnit: "USD" },
    { joiningStatus: "yes" }, { retentionMonth: "13.5" }, { stock: "-2" }, { label: "x".repeat(61) },
    { vesting: "bad\nfield" }, { employer: "1000000000" }]) {
    const r = await f.request(a, terms, { ...valid, ...patch });
    assert.equal(r.status, 422);
    const html = await r.text();
    assert.match(html, /aria-invalid="true" aria-describedby="\w+-error" autofocus/);
    assert.match(html, /value="50000"/);
  }
  assert.equal((await f.request(a, terms, { ...valid, label: "x".repeat(9000) })).status, 413);
  const duplicate = new URLSearchParams(valid);
  duplicate.append("fixed", "123");
  assert.equal((await f.request(a, terms, duplicate)).status, 400);
  assert.equal((await f.request(a, scenario, await f.form(a, scenario, { ...blankAssumptions, expenses: "-2" }))).status, 422);
  assert.equal(localJobs(f.dir).offers.read(owner).revision, 0);
});

test("P35 rollback on expiry during a save, with no consumed retry receipt", async t => {
  const f = await fixture(t);
  const input = { slot: "a", section: "terms", request: "test-only", revision: 0, data: sample };
  let time = 0;
  const store = localJobs(f.dir, () => ++time).offers;
  assert.equal(store.save(owner, input, 2), 401);
  assert.equal(store.read(owner).revision, 0);
  assert.equal(store.save(owner, input, 20), 303);
  assert.equal(store.read(owner).revision, 1);
});

test("P35 requires an active synthetic demo and has no public production handlers", async t => {
  for (const [mode, flag] of [["development", "0"], ["production", "1"]]) {
    const f = await fixture(t, mode, flag);
    assert.equal((await f.request(null, root)).status, 404);
    assert.equal((await f.request(null, terms, sample)).status, 404);
  }
  const f = await fixture(t);
  assert.equal((await f.request(null, root)).headers.get("location"), "/sign-in?returnTo=%2Foffers");
  assert.equal((await f.request(null, scenario, {})).status, 401);
});
