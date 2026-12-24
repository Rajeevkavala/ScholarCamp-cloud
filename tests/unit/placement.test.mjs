import assert from "node:assert/strict";
import { test } from "node:test";
import { indiaDay, nextDate, questions, topics } from "../../src/modules/placement/placement.ts";
import { keyFor } from "../../src/modules/placement/placement-keys.ts";
import { utcDay } from "../../src/modules/jobs/discovery.ts";

function orderings(letters) {
  if (!letters.length) return [""];
  return [...letters].flatMap(c => orderings(letters.replace(c, "")).map(rest => c + rest));
}

test("P27 ten original questions, independently derived results and one key per prompt", () => {
  const stack = [];
  for (const value of [17, 34, null, 29, null, 46]) {
    if (value === null) stack.pop();
    else stack.push(value);
  }
  const orders = orderings("FJKR").filter(s => s.includes("JK") &&
    s.indexOf("R") < s.indexOf("J") && s.indexOf("F") > s.indexOf("K"));
  assert.equal(orders.length, 1);
  const closure = new Set("AC");
  let before;
  do {
    before = closure.size;
    for (const [from, to] of [["D", "E"], ["BC", "D"], ["A", "B"]]) {
      if ([...from].every(letter => closure.has(letter))) closure.add(to);
    }
  } while (closure.size !== before);
  const queue = [["X", 5], ["Y", 3], ["Z", 1]];
  const finish = {};
  let clock = 0;
  while (queue.length) {
    const [name, remaining] = queue.shift();
    clock += Math.min(remaining, 2);
    if (remaining > 2) queue.push([name, remaining - 2]);
    else finish[name] = clock;
  }
  const known = [9, null, 9, 4, null, 0].filter(value => value !== null);
  const expected = {
    dsa: stack.reduce((sum, n) => sum + n, 0), aptitude: 750 * 88 / 100 + 35,
    reasoning: orders[0], verbal: "carries", // Singular "each", consonant + y.
    dbms: [...closure].sort().join(""), os: finish.Y, networks: 1500 * 8 / 2,
    oop: "overriding", // Subclass supplies a new body for the same instance signature.
    sql: known.length + new Set(known).size, cs: (0b00101101 << 2) & 255,
  };
  assert.equal(questions.length, 10);
  assert.equal(new Set(questions.map(q => q.id)).size, 10);
  assert.deepEqual(new Set(questions.map(q => q.topic)), new Set(Object.keys(topics)));
  for (const q of questions) {
    assert.deepEqual(Object.keys(q).sort(), ["difficulty", "format", "id", "prompt", "title", "topic"]);
    assert.equal(keyFor(q).answer, String(expected[q.topic]));
    assert.ok(keyFor(q).explanation.length > 55);
  }
});

test("P27 India date ticks at IST midnight independently of the planner UTC day", () => {
  for (const [at, expected] of [
    ["2028-02-28T18:29:59Z", "2028-02-28"], ["2028-02-28T18:30:00Z", "2028-02-29"],
    ["2028-02-28T18:30:01Z", "2028-02-29"], ["2028-12-31T18:30:00Z", "2029-01-01"],
  ]) {
    assert.equal(indiaDay(Date.parse(at)), expected);
    assert.equal(utcDay(Date.parse(at)), at.slice(0, 10));
  }
  assert.equal(nextDate("2028-02-29"), "2028-03-01");
  assert.equal(nextDate("2028-12-31"), "2029-01-01");
});
