import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, test } from "node:test";
import handleRequest from "../../src/app/server.ts";

const server = createServer(handleRequest).listen(0, "127.0.0.1");
after(() => server.close());
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

test("GET / welcomes students and links to the health check", async () => {
  const response = await fetch(origin);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/html\b/);
  const html = await response.text();
  assert.match(html, /<title>Welcome to ScholarCamp<\/title>/);
  assert.match(html, /<h1>.*ScholarCamp.*<\/h1>/);
  assert.match(html, /students and freshers in India/);
  assert.match(html, /href="\/health"/);
});

test("GET /health returns only the expected JSON status", async () => {
  const response = await fetch(`${origin}/health`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json\b/);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("an unknown path returns a plain 404", async () => {
  const response = await fetch(`${origin}/missing`);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), "Not found");
});

test("HEAD omits the body and writes are not supported", async () => {
  const head = await fetch(`${origin}/health`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const post = await fetch(origin, { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
});
