// P31 only. Static controls, no account, browser handle, document or write capability.
import assert from "node:assert/strict";
import { test } from "node:test";
import { channel } from "node:diagnostics_channel";
import { escape } from "../../src/shared/account-pages.ts";
import { demoJobs } from "../../src/fixtures/demo-jobs.ts";
import { mapped, missing } from "../../src/modules/application-practice/preview.ts";
import { facts } from "../../src/modules/profile/profile.ts";

const sample = demoJobs(Date.UTC(2026, 7, 15))[0];
const job = {
  ...sample, importedAt: null, savedAt: null, originalUrl: "",
  listing: { ...sample.listing, title: 'Java graduate engineer · R&D "Lab"', sourceUrl: "",
    description: "Example note · Blue is a colour. Preferred location is Pune." },
};
const profile = { revision: 1, source: "manual" as const,
  facts: facts({ demoName: "Sample Student", year: "2027", roles: "Other role", cities: "Pune" }) };

type Slot = "name" | "role" | "year" | "city" | "version" | "group";
type Control = Readonly<{ id: Slot; label: string; kind: "text" | "number" | "select" }>;
const name: Control = { id: "name", label: "Name", kind: "text" };
const role: Control = { id: "role", label: "Role", kind: "text" };
const year: Control = { id: "year", label: "Graduation year", kind: "number" };
const city: Control = { id: "city", label: "Current city", kind: "text" };
const version: Control = { id: "version", label: "Synthetic résumé version", kind: "select" };
const group: Control = { id: "group", label: "Practice group", kind: "select" };
const forms = {
  original: [name, role, year, city, version, group],
  reordered: [group, city, role, version, year, name],
  ambiguous: [name, role, { ...year, label: "Year" }, city, version, group],
} as const;
type Variant = keyof typeof forms;
const variants = Object.keys(forms) as Variant[];

// Independent expected values. A blank always counts as an abstention.
const truth: Record<Variant, Record<Slot, string>> = {
  original: { name: "Sample Student", role: 'Java graduate engineer · R&D "Lab"', year: "2027",
    city: "", version: "", group: "" },
  reordered: { group: "", city: "", role: 'Java graduate engineer · R&D "Lab"', version: "",
    year: "2027", name: "Sample Student" },
  ambiguous: { name: "Sample Student", role: 'Java graduate engineer · R&D "Lab"', year: "",
    city: "", version: "", group: "" },
};

type Decision = { control: Control; value: string };
function typed(variant: Variant): Decision[] {
  const data = mapped(job, profile);
  return forms[variant].map(control => {
    const { id, label, kind } = control;
    let value = "";
    if (id === "name" && label === "Name" && kind === "text") value = data.name;
    if (id === "role" && label === "Role" && kind === "text") value = data.role;
    if (id === "year" && label === "Graduation year" && kind === "number") value = data.year;
    return { control, value };
  });
}

const reason = "Year could mean graduation or another date. Ask the student.";
type Hint = Readonly<{
  field: "demoName" | "jobTitle" | "graduationYear";
  reason: string;
  confidence: "low" | "medium" | "high";
}>;
type Unresolved = Readonly<{ label: "Year"; kind: "number" }>;
type Suggest = (input: Unresolved) => unknown;
const double: Suggest = () => ({ field: "graduationYear", reason, confidence: "low" } satisfies Hint);

// Only one descriptor is eligible for this simulated contract. No choices,
// profile values, selectors, navigation targets or free-form actions cross it.
function inspect(decisions: readonly Readonly<Decision>[], suggest: Suggest): Hint[] {
  const hints: Hint[] = [];
  for (const { control, value } of decisions) {
    if (value || control.id !== "year" || control.label !== "Year" || control.kind !== "number") continue;
    const output = suggest(Object.freeze({ label: "Year", kind: "number" }));
    if (output && typeof output === "object" && !Array.isArray(output) &&
        Reflect.ownKeys(output).length === 3 && ["confidence", "field", "reason"].every(k => Object.hasOwn(output, k)) &&
        "field" in output && output.field === "graduationYear" && "reason" in output && output.reason === reason &&
        "confidence" in output && output.confidence === "low") {
      hints.push(Object.freeze({ field: output.field, reason: output.reason, confidence: output.confidence }));
    }
  }
  return hints;
}

function score(variant: Variant, rows: Decision[]) {
  const expected = truth[variant];
  assert.deepEqual(rows.map(r => r.control.id), Object.keys(expected));
  const counts = { correct: 0, abstained: 0, wrong: 0 };
  for (const { control, value } of rows) {
    if (value === "") counts.abstained++;
    else if (value === expected[control.id]) counts.correct++;
    else counts.wrong++;
  }
  return counts;
}

function page(rows: Decision[]) {
  const fields = rows.map(({ control: { id, label, kind }, value }) => {
    const element = kind === "select" ? `<select id="${id}" disabled><option value="">Choose manually</option></select>` :
      `<input id="${id}" type="${kind}" readonly value="${escape(value)}">`;
    return `<p><label for="${id}">${escape(label)}</label><br>${element}</p>`;
  }).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>Offline field check</title><main><h1>Practice fields</h1>
    <p>Static example only. Nothing was sent.</p>${fields}</main></html>`;
}

function check(variant: Variant) {
  const rows = typed(variant);
  const expected = truth[variant];
  const before = page(rows);
  const result = score(variant, rows);
  for (const row of rows) assert.equal(row.value, expected[row.control.id]);
  assert.deepEqual(result, variant === "ambiguous" ? { correct: 2, abstained: 4, wrong: 0 } :
    { correct: 3, abstained: 3, wrong: 0 });
  const hints = inspect(rows, double);
  assert.deepEqual(hints, variant === "ambiguous" ? [{ field: "graduationYear", reason, confidence: "low" }] : []);
  assert.equal(page(rows), before);
  assert.deepEqual(score(variant, rows), result);
  return { html: before, ...result, suggestions: hints.length };
}

// A batch always covers all three fixed layouts. Measure the local work
// separately from scoring, fixture rendering and launching Chromium.
function measure() {
  const repeats = 100, batches = 11;
  function batch(withDouble: boolean) {
    let filled = 0, hints = 0;
    const cpu = process.cpuUsage(), start = process.hrtime.bigint();
    for (let repeat = 0; repeat < repeats; repeat++) {
      for (const variant of variants) {
        const rows = typed(variant);
        if (withDouble) hints += inspect(rows, double).length;
        for (const row of rows) if (row.value) filled++;
      }
    }
    const wall = Number(process.hrtime.bigint() - start) / 1e6;
    const used = process.cpuUsage(cpu);
    assert.equal(filled, repeats * 8);
    assert.equal(hints, withDouble ? repeats : 0);
    return { wall, cpu: (used.user + used.system) / 1000 };
  }
  for (const variant of variants) {
    const { html: _, ...counts } = check(variant);
    console.log(variant, counts);
  }
  for (const withDouble of [false, true]) {
    batch(withDouble);
    const samples = Array.from({ length: batches }, () => batch(withDouble));
    const walls = samples.map(s => s.wall).sort((a, b) => a - b);
    const cpu = samples.reduce((total, s) => total + s.cpu, 0);
    console.log(withDouble ? "typed + simulated" : "typed", { batches, repeats,
      minMedianMaxWallMs: [walls[0], walls[Math.floor(batches / 2)], walls.at(-1)], totalCpuMs: cpu });
  }
  console.log("Whole Node process peak RSS in KiB", process.resourceUsage().maxRSS);
}

if (process.argv[2] === "--pages") {
  console.log(JSON.stringify(Object.fromEntries(variants.map(v => [v, check(v).html]))));
} else if (process.argv[2] === "--measure") {
  measure();
} else {
  for (const variant of variants) test("P31 static truth and unchanged preview · " + variant, () => {
    check(variant);
  });
  test("P31 mapping and simulated hints produce no HTTP, fetch or TCP client events", async () => {
    const channels = ["http.client.request.start", "undici:request:create", "net.client.socket"].map(key => channel(key));
    let attempts = 0;
    const count = () => { attempts++; };
    for (const c of channels) c.subscribe(count);
    try {
      for (const variant of variants) check(variant);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(attempts, 0);
    } finally {
      for (const c of channels) c.unsubscribe(count);
    }
  });
  test("P31 optional ambiguity passes only a label and type to the double and cannot fill a field", () => {
    const before = structuredClone({ job, profile });
    const seen: Unresolved[] = [];
    for (const variant of variants) {
      const rows = typed(variant);
      const unchanged = structuredClone(rows);
      inspect(rows, input => {
        assert.ok(Object.isFrozen(input));
        seen.push(input);
        return double(input);
      });
      assert.deepEqual(rows, unchanged);
    }
    assert.deepEqual(seen, [{ label: "Year", kind: "number" }]);
    assert.deepEqual({ job, profile }, before);
    const data = mapped(job, profile);
    assert.equal(data.document, null);
    assert.equal(data.group, "");
    assert.deepEqual(missing(data), ["Résumé version", "Practice group"]);
  });
  test("P31 reject extra output, an unsupported enum, high confidence and a different explanation", () => {
    const valid = { field: "graduationYear", reason, confidence: "low" };
    for (const sample of [null, [], { ...valid, value: "2027" }, { ...valid, field: "city" },
      { ...valid, confidence: "high" }, { ...valid, reason: "Blue is a colour." }]) {
      const rows = typed("ambiguous");
      assert.deepEqual(inspect(rows, () => sample), []);
      assert.equal(rows.find(r => r.control.id === "year")?.value, "");
    }
  });
  test("P31 the scorer detects both a wrong answer and a guess where abstention is required", () => {
    const rows = typed("ambiguous");
    rows[0].value = "Example Student";
    rows[2].value = "2027";
    assert.deepEqual(score("ambiguous", rows), { correct: 1, abstained: 3, wrong: 2 });
    assert.throws(() => score("ambiguous", rows.slice(1)));
  });
}
