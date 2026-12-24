import { randomUUID } from "node:crypto";
import { page, escape } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import { annual, annualKeys, bonuses, bonusKeys, breakdown, money, statuses, units,
  type Comparison, type Section, type Slot } from "./offers.ts";

const styles = `
  body { width:min(92%,53rem); overflow-wrap:anywhere }
  main { padding:1.6rem 0 }
  h2, legend, caption { font:normal 1.6rem Georgia,serif; margin:.55rem 0 }
  .pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1rem }
  article, fieldset { margin:0; min-width:0; background:#fffefa; border:1px solid #a3b8ae;
    padding:clamp(.75rem,2vw,1.2rem); border-radius:.65rem }
  article a { display:block; padding:.5rem 0; font-weight:650 }
  article p, fieldset p { margin:.35rem 0 }
  table { width:100%; table-layout:fixed; border-collapse:collapse; margin:1.5rem 0 }
  caption { text-align:left; margin-bottom:.8rem }
  th,td { text-align:left; padding:.7rem .45rem; border-bottom:1px solid #bdcec5;
    font-variant-numeric:tabular-nums; vertical-align:top }
  thead th { background:#165544; color:white }
  th:first-child { width:35% }
  .key { background:#e0ede4; font-weight:bold }
  .detail { display:block; margin-top:.3rem; font-size:.9em }
  .note { border-left:.28rem solid #165544; padding:.5rem 1rem; background:#edf3eb }
  ul { padding-left:1.2rem } li { margin:.4rem 0 }
  form { max-width:40rem }
  fieldset { margin-top:1.35rem; padding-top:.5rem }
  label { margin-top:1rem }
  input { color:inherit; font:inherit; width:100%; border-radius:.45rem; border:1px solid #49665c; padding:.7rem }
  .amount { display:grid; grid-template-columns:minmax(0,1fr) 12rem; gap:1rem; align-items:end }
  .error { font-weight:bold; color:#892b11 }
  [aria-invalid=true] { border:2px solid #892b11 }
  @media(max-width:38rem) {
    .pair,.amount { grid-template-columns:1fr; gap:.5rem }
    th,td { font-size:.9rem; padding:.6rem .22rem }
    th:first-child { width:32% }
  }`;

const name = (slot: Slot) => "Offer " + slot.toUpperCase();
const slots = ["a", "b"] as const;
const wording = (text: string) => escape(text.trim()) || "Unknown";

export function comparisonPage(pair: Comparison) {
  const values = { a: breakdown(pair.a), b: breakdown(pair.b) };
  const cells = (render: (s: Slot) => string) => slots.map(s => `<td>${render(s)}</td>`).join("");
  const table = (title: string, rows: string) => `<table><caption>${title}</caption>
    <thead><tr><th scope="col">Measure</th><th scope="col">Offer A</th><th scope="col">Offer B</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
  const row = (key: string, title: string, render: (s: Slot) => string, highlight = false) =>
    `<tr id="${key}"${highlight ? ' class="key"' : ""}><th scope="row">${title}</th>${cells(render)}</tr>`;
  const amount = (key: keyof typeof annual, title: string) => row(key, title, s => {
    const t = pair[s].terms;
    const original = t[`${key}Unit`] === "LPA" && t[key].trim() ? ` <span class="detail">Entered as ${escape(t[key].trim())} LPA</span>` : "";
    return money(values[s][key]) + original;
  }, key === "fixed");
  const bonus = (key: keyof typeof bonuses) => row(key, bonuses[key] + " bonus", s => {
    const b = values[s][key];
    if (b.amount === 0n) return money(b.amount);
    return `${money(b.amount)} <span class="detail">${b.status} · ${b.month ? "Month " + escape(b.month) : "Timing unknown"}
      · ${b.counted ? "Added in year one" : "No extra cash counted"}</span>`;
  });
  const { a, b } = values;
  const delta = (x: bigint | null, y: bigint | null, paise = false) =>
    x === null || y === null ? "Unknown" : money(y - x, paise);

  return page("Compare offers", `<a href="/account">Dashboard</a>
    <p>Private practice with two fictional offers. Use synthetic figures only. Leave missing amounts blank.
      A zero means the amount is known to be zero.</p>
    ${pair.revision ? `<p role="status">Saved comparison · Revision ${pair.revision}</p>`
      : '<p class="note">Start with the terms of each offer. Add optional monthly assumptions separately.</p>'}
    <div class="pair">${slots.map(s => `<article><small>${name(s)}</small>
      <h2>${wording(pair[s].terms.label)}</h2><p>Location · ${wording(pair[s].assumptions.location)}</p>
      <a href="/offers/${s}/terms">Edit ${name(s)} terms</a>
      <a href="/offers/${s}/assumptions">Edit ${name(s)} assumptions</a></article>`).join("")}</div>
    ${table("Annual cash and first-year guarantees", amount("ctc", "Stated CTC") + amount("fixed", "Recurring fixed cash") +
      row("firstYear", "Known first-year guaranteed cash", s => money(values[s].firstYear) +
        (values[s].fixed === null && values[s].firstYear !== null ? ' <span class="detail">Partial · fixed cash unknown</span>' : ""), true) +
      bonus("joining") + bonus("retention"))}
    <p>Year one starts at joining. The known subtotal includes a full year of recurring fixed cash plus only
      separate guaranteed bonuses due in months 1–12. Unknown components stay unresolved. Each bonus counts at most once.
      Stated cost to company (CTC) is a reference total and is never added.</p>
    ${table("Illustrative monthly cash", row("gross", "Recurring monthly gross", s => money(values[s].gross, true), true) +
      row("deductions", "Entered deductions", s => money(values[s].deductions)) +
      row("cash", "After deductions", s => money(values[s].cash, true), true) +
      row("location", "Location", s => wording(pair[s].assumptions.location)) +
      row("expenses", "Entered expenses", s => money(values[s].expenses)) +
      row("balance", "After deductions and expenses", s => money(values[s].balance, true)))}
    <p>Monthly gross = annual recurring fixed cash ÷ 12, rounded once to the nearest paisa, half up.
      Subtract only entered monthly deductions, then optional expenses. Blank inputs leave the corresponding result unknown.
      Location never sets a rate. This illustration estimates no taxes or withholding and provides no financial advice.</p>
    <p class="note" id="difference"><strong>Difference · Offer B minus Offer A</strong><br>
      Annual fixed cash · ${delta(a.fixed, b.fixed)}<br>Monthly gross · ${delta(a.gross, b.gross, true)}<br>
      Monthly balance · ${delta(a.balance, b.balance, true)}</p>
    ${table("Outside guaranteed cash", amount("variable", "Annual variable target · conditional") +
      amount("employer", "Annual employer contributions") +
      row("stock", "Stock grant · stated value", s => money(values[s].stock)) +
      row("vesting", "Vesting schedule", s => wording(pair[s].terms.vesting)))}
    <p>Stock is shown for the whole grant. Vesting does not turn it into guaranteed cash.
      No share prices, exchange rates or market data are used.</p>
    <h2>Terms to check</h2><div class="pair">${slots.map(s => `<article><h3>${name(s)}</h3>
      ${values[s].checks.length ? `<ul>${values[s].checks.map(c => `<li>${escape(c)}</li>`).join("")}</ul>`
        : "<p>No missing terms flagged. Verify the figures against the synthetic example.</p>"}</article>`).join("")}</div>`, styles);
}

export function editBasis(session: string, slot: Slot, section: Section, revision: number, request: string) {
  return digest([session, slot, section, revision, request]);
}

export function editPage(slot: Slot, section: Section, revision: number, session: string,
  fields: Record<string, string>, errors: Record<string, string> = {}) {
  const request = randomUUID();
  const basis = editBasis(session, slot, section, revision, request);
  let focus = true;
  function control(key: string, title: string, options?: Record<string, string>, max = 20, numeric = true) {
    const error = errors[key];
    const invalid = error ? ` aria-invalid="true" aria-describedby="${key}-error"${focus ? " autofocus" : ""}` : "";
    if (error) focus = false;
    const attr = `id="${key}" name="${key}"${invalid}`;
    const input = options ? `<select ${attr}>${Object.entries(options).map(([value, label]) =>
      `<option value="${value}"${fields[key] === value ? " selected" : ""}>${label}</option>`).join("")}</select>`
      : `<input ${attr} maxlength="${max}"${numeric ? ' inputmode="decimal"' : ""} value="${escape(fields[key])}">`;
    return `<div><label for="${key}">${title}</label>${input}${error ?
      `<p id="${key}-error" class="error">${escape(error)}</p>` : ""}</div>`;
  }
  const content = section === "terms" ? `
    ${control("label", "Fictional offer name", undefined, 60, false)}
    <fieldset><legend>Annual amounts</legend>
      <p>Use whole INR up to ₹99,99,99,999 or up to five decimal places in lakhs per annum (LPA).
        1 LPA = ₹1,00,000 a year. Choose the unit for each amount.</p>
      <p>Enter guaranteed recurring cash only in fixed cash. Exclude one-time amounts, employer costs and stock.</p>
      ${annualKeys.map(k => `<div class="amount">${control(k, annual[k])}${control(k + "Unit", annual[k] + " unit", units)}</div>`).join("")}
    </fieldset>
    <p>Enter each distinct bonus once in whole rupees. Choose guaranteed extra only for unconditional cash
      outside fixed pay. Month 1 is the joining month. Leave uncertain dates blank.</p>
    ${bonusKeys.map(k => `<fieldset><legend>${bonuses[k]} bonus</legend>
      ${control(k, bonuses[k] + " amount (INR)")}
      ${control(k + "Status", bonuses[k] + " guarantee", statuses)}
      ${control(k + "Month", bonuses[k] + " payment month (1–120)", undefined, 3)}</fieldset>`).join("")}
    <fieldset><legend>Stock</legend>${control("stock", "Stated grant value (INR)")}
      ${control("vesting", "Vesting schedule and conditions", undefined, 160, false)}</fieldset>`
    : `<p>These optional assumptions change the monthly illustration only. No deductions or local costs are assumed.</p>
      ${control("location", "Location", undefined, 80, false)}
      ${control("deductions", "Monthly deductions (whole INR)")}
      ${control("expenses", "Monthly expenses (whole INR)")}`;
  return page(`Edit ${name(slot)} ${section}`, `<a href="/offers">Cancel and return to comparison</a>
    <p>Use fictional details only. Leave unknowns blank and enter 0 for a known zero.</p>
    ${Object.keys(errors).length ? '<p role="alert">Correct the marked fields. No changes saved.</p>' : ""}
    <form method="post" action="/offers/${slot}/${section}" autocomplete="off">
      <input type="hidden" name="revision" value="${revision}">
      <input type="hidden" name="request" value="${request}">
      <input type="hidden" name="basis" value="${basis}">
      ${content}<button>Save ${name(slot)} ${section}</button></form>`, styles);
}
