import type { Row } from "./application.ts";

export const limits = {
  contact: 200, notes: 2000, interviewDate: 10, interviewTime: 5, offset: 6,
  due: 10, compensation: 400, offer: 1200, document: 48,
};
export type Fields = Record<keyof typeof limits, string>;
export type Reference = { key: string; label: string; href: string };
export type Details = Fields & { completed: string; reference: Reference | null };
export type Note = { edit: number; data: Details };
export type Update = {
  request: string; revision: number; edit: number; fields: Fields;
  action: "save" | "reschedule" | "complete"; reference: Reference | null;
};
export const empty: Details = {
  contact: "", notes: "", interviewDate: "", interviewTime: "", offset: "",
  due: "", completed: "", compensation: "", offer: "", document: "", reference: null,
};

export function calendarDay(value: string) {
  return /^[1-9]\d{3}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

export function interviewUTC({ interviewDate, interviewTime, offset }: Fields) {
  if (!interviewDate || !interviewTime || !offset) return "";
  return new Date(interviewDate + "T" + interviewTime + ":00" + offset).toISOString();
}

export function followUp(note: Pick<Details, "due" | "completed">, today: string) {
  if (!note.due) return "Unknown";
  if (note.completed) return "Completed";
  return note.due < today ? "Overdue" : note.due === today ? "Due today" : "Upcoming";
}

export function changeDetails(previous: Details, input: Update, now: string): Details | string {
  const { fields, action, reference } = input;
  for (const name of Object.keys(limits) as (keyof Fields)[]) {
    const value = fields[name];
    const multiline = name === "notes" || name === "offer" || name === "compensation";
    if (value.length > limits[name] || /\p{Cc}/u.test(multiline ? value.replace(/[\r\n\t]/g, "") : value)) {
      return "Check the field lengths and remove unsupported control characters.";
    }
  }
  const { interviewDate, interviewTime, offset, due } = fields;
  if ((interviewDate && !calendarDay(interviewDate)) || (due && !calendarDay(due))) {
    return "Use real calendar dates in YYYY-MM-DD format.";
  }
  if (interviewTime && (!interviewDate || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(interviewTime))) {
    return "Supply an interview date and a local time in 24-hour HH:MM format.";
  }
  if (offset && (!interviewTime || offset === "-00:00" || !/^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/.test(offset))) {
    return "Enter a time and a signed UTC offset such as +05:30 or +00:00. Leave the offset blank when unknown.";
  }
  if (fields.document !== (reference?.key ?? "")) return "Choose an available document.";
  let completed = previous.completed;
  if (action === "complete") {
    if (!due || due !== previous.due || completed) return "Complete an existing open follow-up without changing its date.";
    completed = now;
  } else if (action === "reschedule") {
    if (!previous.due || !due || (due === previous.due && !completed)) return "Choose a new follow-up date.";
    completed = "";
  } else if (previous.due !== due) {
    if (previous.due && due) return "Use Reschedule follow-up to move the existing date.";
    completed = "";
  }
  return { ...fields, completed, reference };
}

export type TrackerEntry = Pick<Row, "job" | "current" | "id" | "attempt"> & { details: Details };
