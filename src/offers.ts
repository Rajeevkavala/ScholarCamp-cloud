// Persist the entered strings and units. All calculations use integer rupees or paise.
export const blankTerms = {
  label: "", ctc: "", ctcUnit: "INR", fixed: "", fixedUnit: "INR",
  variable: "", variableUnit: "INR", employer: "", employerUnit: "INR",
  joining: "", joiningStatus: "unknown", joiningMonth: "",
  retention: "", retentionStatus: "unknown", retentionMonth: "",
  stock: "", vesting: "",
};
export const blankAssumptions = { location: "", deductions: "", expenses: "" };
export const defaults = { terms: blankTerms, assumptions: blankAssumptions };
export type Offer = typeof defaults;
export type Section = keyof Offer;
export type Slot = "a" | "b";
export type Comparison = { revision: number; a: Offer; b: Offer };
export const statuses = {
  unknown: "Guarantee unknown", conditional: "Conditional",
  guaranteed: "Guaranteed extra", included: "Already in fixed cash",
};
export const annual = {
  ctc: "Stated annual CTC", fixed: "Annual recurring fixed cash",
  variable: "Annual conditional variable target", employer: "Annual employer contributions",
};
export const bonuses = { joining: "Joining", retention: "Retention" };
export const units = { INR: "INR per year", LPA: "LPA" };
export const annualKeys = Object.keys(annual) as (keyof typeof annual)[];
export const bonusKeys = Object.keys(bonuses) as (keyof typeof bonuses)[];

// null means unknown. undefined signals an invalid input, never a value to round.
export function rupees(raw: string, unit = "INR"): bigint | null | undefined {
  if (raw.length > 20 || /\p{Cc}/u.test(raw) || !Object.hasOwn(units, unit)) return undefined;
  const value = raw.trim();
  if (!value) return null;
  if (unit === "LPA") {
    const match = /^(\d{1,4})(?:\.(\d{1,5}))?$/.exec(value);
    if (!match) return undefined;
    return BigInt(match[1] + (match[2] ?? "").padEnd(5, "0"));
  }
  if (!/^₹? *(?:\d{1,9}|[1-9]\d?(?:,\d{2}){0,2},\d{3})$/.test(value)) return undefined;
  return BigInt(value.replace(/[₹ ,]/g, ""));
}

export function validate(section: Section, fields: Record<string, string>) {
  const errors: Record<string, string> = {};
  function amount(key: string, unit = "INR") {
    if (rupees(fields[key], unit) === undefined) errors[key] = unit === "LPA"
      ? "Use 0 to 9999.99999 LPA with up to five decimal places."
      : "Use whole rupees from 0 to 99,99,99,999. Use plain digits or Indian comma groups.";
  }
  function text(key: string, limit: number) {
    if (fields[key].length > limit || /\p{Cc}/u.test(fields[key])) {
      errors[key] = `Use one line of up to ${limit} characters.`;
    }
  }
  if (section === "terms") {
    text("label", 60);
    text("vesting", 160);
    amount("stock");
    for (const key of annualKeys) {
      const unit = key + "Unit";
      if (!Object.hasOwn(units, fields[unit])) errors[unit] = "Choose INR or LPA.";
      else amount(key, fields[unit]);
    }
    for (const key of bonusKeys) {
      amount(key);
      const status = key + "Status", month = key + "Month";
      if (!Object.hasOwn(statuses, fields[status])) errors[status] = "Choose a listed guarantee.";
      if (fields[month] && !/^(?:[1-9]|[1-9]\d|1[01]\d|120)$/.test(fields[month])) {
        errors[month] = "Use a whole month from 1 to 120, or leave timing blank.";
      }
    }
  } else {
    text("location", 80);
    amount("deductions");
    amount("expenses");
  }
  return errors;
}

function checked(raw: string, unit?: string) {
  const result = rupees(raw, unit);
  if (result === undefined) throw new Error("Invalid saved amount");
  return result;
}

export function breakdown({ terms: t, assumptions: a }: Offer) {
  const fixed = checked(t.fixed, t.fixedUnit);
  const ctc = checked(t.ctc, t.ctcUnit);
  const variable = checked(t.variable, t.variableUnit);
  const employer = checked(t.employer, t.employerUnit);
  const stock = checked(t.stock);
  const checks: string[] = [];
  if (ctc === null) checks.push("Confirm the stated annual CTC and its components.");
  if (fixed === null) checks.push("Confirm the annual recurring fixed cash before comparing monthly amounts.");
  if (ctc !== null && fixed !== null && ctc < fixed) checks.push("Check the units and period. CTC is below fixed cash.");
  if (variable === null) checks.push("Ask whether there is a variable target and what triggers payment.");
  else if (variable > 0n) checks.push("Check variable payout conditions. The target is excluded from guarantees.");
  if (employer === null) checks.push("Check which employer contributions are included in CTC.");
  if (stock === null) checks.push("Confirm whether the offer includes a stock grant and its stated value.");
  if (stock !== 0n && !t.vesting.trim()) checks.push("Confirm vesting dates, conditions and any cliff.");

  let firstYear = fixed;
  function bonus(key: keyof typeof bonuses) {
    const amount = checked(t[key]);
    const status = t[`${key}Status`] as keyof typeof statuses;
    const month = t[`${key}Month`];
    const counted = amount !== null && amount > 0n && status === "guaranteed" && !!month && Number(month) <= 12;
    if (counted) firstYear = (firstYear ?? 0n) + amount;
    const name = bonuses[key];
    if (amount === null) checks.push(`${name} bonus amount is unknown. Confirm the amount or enter zero for none.`);
    if (amount !== 0n && status === "unknown") checks.push(`${name} bonus guarantee is unknown. Verify the terms.`);
    if (amount !== 0n && status === "conditional") checks.push(`Check ${name.toLowerCase()} conditions and any repayment clause.`);
    if (amount !== 0n && !month) checks.push(`Check the ${name.toLowerCase()} bonus payment month.`);
    return { amount, status: statuses[status], month, counted };
  }
  const joining = bonus("joining"), retention = bonus("retention");
  // Round once to the nearest paisa, with exact half-paisa ties rounded up.
  const gross = fixed === null ? null : (fixed * 100n + 6n) / 12n;
  const deductions = checked(a.deductions), expenses = checked(a.expenses);
  const cash = gross === null || deductions === null ? null : gross - deductions * 100n;
  const balance = cash === null || expenses === null ? null : cash - expenses * 100n;
  if (cash !== null && cash < 0n) checks.push("Entered deductions exceed monthly fixed cash. Check their period.");
  return { ctc, fixed, firstYear, variable, employer, stock, joining, retention, checks,
    gross, deductions, cash, expenses, balance };
}

const indian = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export function money(amount: bigint | null, paise = false) {
  if (amount === null) return "Unknown";
  const absolute = amount < 0n ? -amount : amount;
  const whole = paise ? absolute / 100n : absolute;
  const fraction = paise && absolute % 100n ? "." + String(absolute % 100n).padStart(2, "0") : "";
  return (amount < 0n ? "−" : "") + "₹" + indian.format(whole) + fraction;
}
