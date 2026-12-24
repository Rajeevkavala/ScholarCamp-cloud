import assert from "node:assert/strict";
import { test } from "node:test";
import { demoJobs } from "../../src/fixtures/demo-jobs.ts";
import { evaluateFit, rubric, rules } from "../../src/modules/candidate-fit/fit.ts";
import { facts, validate } from "../../src/modules/profile/profile.ts";

const job = demoJobs(Date.UTC(2026, 0, 1))[0].listing;
const complete = {
  year: "2027", advanced: "Java, SQL, JUnit", projects: "Library catalogue with SQL and Java",
  roles: "Java graduate engineer", cities: "Hyderabad", mode: "Hybrid", experienceYears: "2",
  salary: "600000", currency: "INR", period: "Annual",
};
const factor = (result, label) => result.components.find(c => c.label === label);

test("P11 only half the required and all preferred skills earn 27.5 of 45 known points", () => {
  const fit = evaluateFit(job, facts({ beginner: "Java, JUnit" }));
  assert.deepEqual(fit.components.map(c => c.weight), [35, 10, 15, 10, 10, 10, 5, 5]);
  assert.deepEqual(fit.components.map(c => c.score), [0.5, 1, null, null, null, null, null, null]);
  assert.deepEqual([fit.earned, fit.known, fit.percentage], [27.5, 45, 61.1]);
  assert.match(fit.components[0].evidence, /Missing evidence · SQL/);
  assert.equal(fit.checks[0].status, "Unknown");
  assert.match(fit.next, /Confirm your graduation year/);
  assert.equal(fit.mismatch, undefined);
});

test("P11 a mandatory year mismatch takes priority over 90%, free text never sets a rule", () => {
  const listing = { ...job, gradYear: "2026", graduation: "2026 only", experience: "2" };
  const fit = evaluateFit(listing, facts(complete));
  assert.equal(fit.percentage, 90);
  assert.equal(fit.known, 100);
  assert.equal(fit.mismatch.status, "Unmet");
  assert.match(fit.mismatch.evidence, /2026.*2027/);
  assert.match(fit.next, /graduation year requirement/);
  assert.equal(fit.checks[1].status, "Met");
  const vague = evaluateFit({ ...listing, gradYear: "", experience: "", fresher: "No",
    graduation: "2026 preferred", description: "Ideally graduated by 2026 with 5 years of experience." }, facts(complete));
  assert.ok(vague.checks.every(rule => rule.status === "Unknown"));
  assert.equal(vague.mismatch, undefined);
  assert.equal(vague.known, 80);
  assert.equal(vague.percentage, 100);
});

test("P11 insufficient evidence stays unscored below 40, including empty facts, with real zero at 40", () => {
  for (const profile of [undefined, facts({}), facts({ year: "", advanced: "", projects: "" })]) {
    const result = evaluateFit(job, profile);
    assert.deepEqual([result.known, result.earned, result.percentage], [0, 0, null]);
    assert.equal(result.mismatch, undefined);
  }
  const listing = { ...job, preferredSkills: "" };
  const few = evaluateFit(listing, facts({ advanced: "Java, SQL" }));
  assert.deepEqual([few.earned, few.known, few.percentage], [35, 35, null]);
  const zero = evaluateFit(listing, facts({ advanced: "JavaScript", cities: "Pune", mode: "Hybrid" }));
  assert.deepEqual([zero.earned, zero.known, zero.percentage], [0, 40, 0]);
  assert.equal(zero.mismatch, undefined);
});

test("P11 experience requires structured years, preserves zero and rejects contradictory confirmation", () => {
  const listing = { ...job, experience: "2" };
  const prose = evaluateFit(listing, facts({ experience: "Worked 8 years as a developer" }));
  assert.equal(prose.checks[1].status, "Unknown");
  assert.equal(prose.known, 0);
  assert.match(prose.next, /graduation year/);
  for (const raw of [{ experience: "" }, { experienceYears: "0" }, { experienceYears: "1" }]) {
    const result = evaluateFit(listing, facts(raw));
    assert.equal(result.mismatch.label, "Minimum experience");
    assert.equal(factor(result, "Experience").score, 0);
    assert.equal(result.known, 10);
  }
  for (const experienceYears of ["-1", "1.5", "100", "five"]) {
    assert.ok(validate({ experienceYears }, true).experienceYears);
  }
  assert.ok(validate({ experience: "", experienceYears: "1" }, true).experienceYears);
  assert.deepEqual(validate({ experience: "", experienceYears: "0" }, true), {});
});

test("P11 confirmed lists, project mentions and comparable preferences use distinct evidence", () => {
  const result = evaluateFit({ ...job, requiredSkills: "Java, SQL, SQL, C++, C#", preferredSkills: "JS, SQL" },
    facts({ ...complete, advanced: "JavaScript, Structured Query Language", projects: "JavaScript C++ C# https://example.invalid/SQL",
      roles: "Backend engineer, java  graduate engineer", cities: "PUNE, HYDERABAD", mode: "Flexible", salary: "600000.000001" }));
  assert.deepEqual(result.components.map(c => c.score), [.25, 1, .5, null, 1, 1, 1, 0]);
  assert.match(factor(result, "Projects").evidence, /Found · C\+\+, C#\./);
  assert.equal(factor(evaluateFit(job, facts({ ...complete, salary: "0" })), "Compensation").score, 1);
  for (const change of [{ currency: "EUR" }, { period: "Monthly" }, { salary: "" }]) {
    assert.equal(factor(evaluateFit(job, facts({ ...complete, ...change })), "Compensation").score, null);
  }
  assert.equal(factor(evaluateFit(job, facts({ mode: "Hybrid" })), "Location").score, null);
  assert.equal(factor(evaluateFit({ ...job, workMode: "Remote" }, facts({ mode: "Remote" })), "Location").score, 1);
});

test("P11 all eight component combinations remain deterministic, bounded and immutable", () => {
  assert.deepEqual([rules, rubric], ["SC-RULES-1", "SC-FIT-1"]);
  const listing = Object.freeze({ ...job, experience: "2" });
  const entries = [{ advanced: "Java" }, { beginner: "JUnit" }, { projects: "Built with SQL" },
    { experienceYears: "2" }, { year: "2026" }, { roles: "Engineer" }, { mode: "Hybrid", cities: "Hyderabad" },
    { salary: "650000", currency: "INR", period: "Annual" }];
  for (let mask = 0; mask < 256; mask++) {
    const input = facts(Object.assign({}, ...entries.filter((_, i) => mask & (1 << i))));
    const before = structuredClone(input);
    const result = evaluateFit(listing, input);
    assert.deepEqual(evaluateFit(listing, input), result);
    assert.deepEqual(input, before);
    assert.ok(result.components.every(c => c.score === null || (c.score >= 0 && c.score <= 1)));
    assert.ok(result.earned >= 0 && result.earned <= result.known && result.known <= 100);
    assert.ok(result.known < 40 ? result.percentage === null : result.percentage >= 0 && result.percentage <= 100);
  }
});
