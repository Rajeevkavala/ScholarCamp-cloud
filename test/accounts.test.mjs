import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { createApp } from "../src/server.ts";

async function fixture(t, mode = "development", enabled = "1") {
  let now = Date.now();
  const app = createApp({ NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: enabled }, () => now);
  const server = createServer(app).listen(0, "127.0.0.1");
  t.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path, cookie, fields, source = origin) => fetch(origin + path, {
    method: fields ? "POST" : "GET",
    headers: { ...(cookie && { cookie }), ...(fields && source && { origin: source }) },
    body: fields && new URLSearchParams(fields),
    redirect: "manual",
  });
  const login = async (account, returnTo = "/account", cookie) => {
    const response = await request("/sign-in", cookie, { account, returnTo });
    assert.equal(response.status, 303);
    const setCookie = response.headers.get("set-cookie");
    assert.ok(setCookie && /HttpOnly/i.test(setCookie) && /SameSite=Strict/i.test(setCookie));
    return { cookie: setCookie.split(";")[0], location: response.headers.get("location") };
  };
  return { request, login, expire: () => { now += 31 * 60 * 1000; } };
}

test("a session survives reload, returns to the requested note and is revoked on logout", async (t) => {
  const { request, login } = await fixture(t);
  const target = "/account?record=note-a";
  const redirect = await request(target);
  assert.equal(redirect.status, 303);
  const path = redirect.headers.get("location");
  assert.equal(path, "/sign-in?returnTo=%2Faccount%3Frecord%3Dnote-a");
  assert.match(await (await request(path)).text(), /name="returnTo" value="\/account\?record=note-a"/);
  const { cookie, location } = await login("student-a", target);
  assert.equal(location, target);
  for (let i = 0; i < 2; ++i) {
    const page = await request(location, cookie);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(await page.text(), /Welcome, Student A/);
  }
  const logout = await request("/sign-out", cookie, {});
  assert.equal(logout.status, 303);
  assert.ok(logout.headers.get("set-cookie")?.startsWith("scholarcamp.sid=;"));
  assert.equal((await request(target, cookie)).status, 303);
  assert.equal((await request(target, cookie, { status: "read" })).status, 401);
});

test("expired, malformed and absent sessions cannot access or mutate private state", async (t) => {
  const { request, login, expire } = await fixture(t);
  const { cookie } = await login("student-a");
  expire();
  for (const invalid of [cookie, "scholarcamp.sid=invalid", undefined]) {
    assert.equal((await request("/account", invalid)).status, 303);
    assert.equal((await request("/account", invalid, { status: "read" })).status, 401);
  }
  const fresh = await login("student-a");
  assert.match(await (await request("/account", fresh.cookie)).text(), /<strong>Unread/);
});

test("owner checks prevent cross-account reads and writes without changing either record", async (t) => {
  const { request, login } = await fixture(t);
  const a = await login("student-a");
  const b = await login("student-b");
  const target = "/account?record=note-a";
  assert.equal((await request(target, a.cookie, { status: "read" })).status, 303);
  const beforeA = await (await request("/account", a.cookie)).text();
  const beforeB = await (await request("/account", b.cookie)).text();
  assert.match(beforeA, /<strong>Read/);
  assert.match(beforeB, /<strong>Unread/);
  for (const fields of [undefined, { status: "unread" }]) {
    const denied = await request(target, b.cookie, fields);
    const absent = await request("/account?record=unknown", b.cookie, fields);
    assert.equal(denied.status, 404);
    assert.equal(absent.status, 404);
    assert.equal(await denied.text(), await absent.text());
  }
  assert.equal((await request("/account", b.cookie,
    { status: "read", owner: "student-a", record: "note-a" })).status, 400);
  assert.equal(await (await request("/account", a.cookie)).text(), beforeA);
  assert.equal(await (await request("/account", b.cookie)).text(), beforeB);
});

test("switching demo accounts rotates the session and invalidates the prior cookie", async (t) => {
  const { request, login } = await fixture(t);
  const a = await login("student-a");
  const b = await login("student-b", "/account", a.cookie);
  assert.ok(a.cookie !== b.cookie);
  assert.equal((await request("/account", a.cookie)).status, 303);
  assert.match(await (await request("/account", b.cookie)).text(), /Welcome, Student B/);
});

test("redirects accept only a local account destination", async (t) => {
  const { login } = await fixture(t);
  for (const input of ["//example.invalid", "https://example.invalid", "/account/../health",
    "/account?record=note-a&next=/health", "/account?record=%22", "/account\r\nX-Test: 1"]) {
    assert.equal((await login("student-a", input)).location, "/account");
  }
});

test("invalid login and disabled recovery avoid account details and create no session", async (t) => {
  const { request } = await fixture(t);
  for (const [route, accounts, status] of [
    ["/sign-in", ["", "unknown"], 401],
    ["/recover", ["student-a", "unknown"], 200],
  ]) {
    const pages = [];
    for (const account of accounts) {
      const response = await request(route, null, { account });
      assert.equal(response.status, status);
      assert.ok(!response.headers.has("set-cookie"));
      pages.push(await response.text());
    }
    assert.equal(pages[0], pages[1]);
    assert.match(pages[0], /role="alert"/);
    assert.doesNotMatch(pages[0], /unknown/);
  }
});

test("missing and foreign origins cannot sign in, sign out or write", async (t) => {
  const { request, login } = await fixture(t);
  const { cookie } = await login("student-b");
  for (const source of [null, "https://example.invalid"]) {
    for (const path of ["/sign-in", "/sign-out", "/account"]) {
      assert.equal((await request(path, cookie, { status: "read" }, source)).status, 403);
    }
  }
  assert.match(await (await request("/account", cookie)).text(), /<strong>Unread/);
});

test("production ignores the fixture switch and development requires explicit opt-in", async (t) => {
  for (const [mode, flag] of [["production", "1"], ["development", "0"], ["", "1"]]) {
    const { request } = await fixture(t, mode, flag);
    assert.doesNotMatch(await (await request("/")).text(), /href="\/account"/);
    for (const path of ["/sign-in", "/sign-out", "/recover", "/account"]) {
      assert.equal((await request(path)).status, 404);
      assert.equal((await request(path, null, { account: "student-a" })).status, 404);
    }
  }
});
