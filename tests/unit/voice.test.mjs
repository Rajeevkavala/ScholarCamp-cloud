import assert from "node:assert/strict";
import { test } from "node:test";
import { createVoiceReview, mockVoice } from "../../src/modules/interviews/voice-session.js";

function pair() {
  return Array.from({ length: 2 }, () => ({ stops: 0, stop() { this.stops++; } }));
}

function fixture(overrides = {}) {
  const tracks = pair();
  const states = [];
  const calls = [];
  const session = createVoiceReview({
    ...mockVoice,
    async acquire(...args) { calls.push(args); return tracks; },
    async transcript(...args) { calls.push(args); return "Synthetic"; },
    ...overrides,
  }, 24, (phase, text) => states.push([phase, text]));
  return { ...session, calls, states, tracks, phase: () => states.at(-1)?.[0] };
}

test("P34 requires fresh consent, releases each track once on stop, requires review and preserves draft", async () => {
  const f = fixture();
  await f.start(false);
  await f.start("yes");
  assert.deepEqual(f.calls, []);
  await Promise.all([f.start(true), f.start(true)]);
  assert.equal(f.phase(), "active");
  assert.equal(f.confirm("Draft", "Edit", true), undefined);
  const pending = f.stop();
  assert.deepEqual(f.tracks.map(t => t.stops), [1, 1]);
  assert.equal(f.phase(), "processing");
  await Promise.all([pending, f.stop()]);
  assert.deepEqual(f.states.at(-1), ["review", "Synthetic"]);
  const signal = f.calls[0][0];
  assert.ok(signal instanceof AbortSignal && signal.aborted);
  assert.deepEqual(f.calls, [[signal], [signal]]);
  assert.equal(f.confirm("Draft", "Edit", false), undefined);
  for (const invalid of [" ", "edit\u0000", "x".repeat(19)]) {
    assert.equal(f.confirm("Draft", invalid, true), undefined);
    assert.equal(f.phase(), "review");
  }
  assert.equal(f.confirm("Draft", "Edit", true), "Draft\nEdit");
  assert.equal(f.confirm("Draft", "Again", true), undefined);
  f.discard();
  await f.start(false);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.tracks.map(t => t.stops), [1, 1]);
});

test("P34 discards acquisition, releases a late pair independently of the next run", async () => {
  const late = Promise.withResolvers();
  const first = pair(), next = pair();
  let count = 0, signal;
  const f = fixture({ acquire(s) { if (count++) return next; signal = s; return late.promise; } });
  const pending = f.start(true);
  f.discard();
  assert.ok(signal.aborted);
  await f.start(true);
  late.resolve(first);
  await pending;
  assert.equal(f.phase(), "active");
  assert.deepEqual(first.map(t => t.stops), [1, 1]);
  assert.deepEqual(next.map(t => t.stops), [0, 0]);
  f.discard();
  f.discard();
  assert.deepEqual(next.map(t => t.stops), [1, 1]);
  assert.deepEqual(f.calls, []);
});

test("P34 discard during processing and after review leaves nothing to confirm", async () => {
  for (const during of [true, false]) {
    const result = Promise.withResolvers();
    const f = fixture({ transcript: () => result.promise });
    await f.start(true);
    const pending = f.stop();
    if (during) f.discard();
    result.resolve("Sample");
    await pending;
    assert.equal(f.phase(), during ? "idle" : "review");
    f.discard();
    assert.equal(f.confirm("Draft", "Sample", true), undefined);
    assert.deepEqual(f.tracks.map(t => t.stops), [1, 1]);
    if (during) assert.ok(f.states.every(([, text]) => text === undefined));
  }
});

test("P34 timeout covers acquisition, active and processing with no late transcript", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const phase of ["starting", "active", "processing"]) {
    const late = Promise.withResolvers();
    const tracks = pair();
    const f = fixture({
      async acquire() { return phase === "starting" ? late.promise : tracks; },
      transcript: () => late.promise,
    });
    let pending = f.start(true);
    if (phase !== "starting") await pending;
    if (phase === "processing") pending = f.stop();
    t.mock.timers.tick(29999);
    assert.equal(f.phase(), phase);
    t.mock.timers.tick(1);
    assert.equal(f.phase(), "fallback");
    late.resolve(phase === "starting" ? tracks : "Late");
    await pending;
    assert.deepEqual(f.states.at(-1), ["fallback", undefined]);
    assert.deepEqual(tracks.map(t => t.stops), [1, 1]);
    assert.equal(f.confirm("Draft", "Late", true), undefined);
  }
});

test("P34 rejects unsupported mode, denied access, invalid tracks and invalid output without leaking errors", async () => {
  const denied = async () => { throw new Error("Private detail"); };
  const tracks = pair();
  for (const props of [
    { mode: "unknown" }, { acquire: undefined }, { acquire: denied }, { acquire: async () => [] },
    { acquire: async () => [null, ...tracks] }, { transcript: denied },
    ...[" ", "x".repeat(25), "sample\u0000", {}].map(value => ({ transcript: async () => value })),
  ]) {
    const f = fixture(props);
    await f.start(true);
    await f.stop();
    assert.equal(f.phase(), "fallback");
    assert.ok(f.states.every(([, text]) => text === undefined));
    assert.equal(f.confirm("Draft", "Sample", true), undefined);
    if (props.mode || !props.acquire && !props.transcript) assert.deepEqual(f.calls, []);
    if (props.transcript) assert.deepEqual(f.tracks.map(t => t.stops), [1, 1]);
  }
  assert.deepEqual(tracks.map(t => t.stops), [1, 1]);
});

test("P34 a broken stop cannot prevent releasing another track or trigger transcription", async () => {
  const tracks = pair();
  tracks[0].stop = () => { throw new Error("broken mock"); };
  const f = fixture({ acquire: async () => tracks });
  await f.start(true);
  await f.stop();
  assert.equal(tracks[1].stops, 1);
  assert.equal(f.phase(), "fallback");
  assert.deepEqual(f.calls, []);
});
