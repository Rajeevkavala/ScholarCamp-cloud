// Stable IDs identify these original prompts. A material change to a prompt
// or grading rule needs a new ID so past attempts keep their meaning.
export const source = "ScholarCamp · Original P27 exercise · Written by Codex for this local demo";
export const topics = {
  dsa: "DSA", aptitude: "Aptitude", reasoning: "Reasoning", verbal: "Verbal", dbms: "DBMS",
  os: "OS", networks: "Networks", oop: "OOP", sql: "SQL", cs: "CS fundamentals",
};
export const difficulties = { basic: "Foundation", intermediate: "Intermediate" };
export const views = {
  all: "All questions", bookmarks: "Bookmarks", mistakes: "Mistakes", revision: "All reviews", due: "Due now",
};

export type Question = {
  id: string; topic: keyof typeof topics; difficulty: keyof typeof difficulties;
  title: string; prompt: string; format: "number" | "letters";
};

export const questions: Question[] = [
  { id: "stack-1", topic: "dsa", difficulty: "basic", title: "Trace a stack", format: "number",
    prompt: "Start with an empty stack. Push 17, push 34, pop once, push 29, pop once and push 46. What is the sum of the values still on the stack?" },
  { id: "kit-1", topic: "aptitude", difficulty: "basic", title: "Price a workshop kit", format: "number",
    prompt: "A kit costs 750 rupees. Reduce the price by 12 percent, then add a fixed packing charge of 35 rupees. What is the final price in whole rupees?" },
  { id: "crates-1", topic: "reasoning", difficulty: "basic", title: "Order the crates", format: "letters",
    prompt: "Four crates F, J, K and R fill a row. J is immediately left of K. R is left of J and F is right of K. Enter the four labels from left to right without spaces." },
  { id: "couriers-1", topic: "verbal", difficulty: "basic", title: "Choose the verb form", format: "letters",
    prompt: "Each of the two couriers ___ a sealed folder. Fill the blank with the one-word simple present form of carry in standard English." },
  { id: "closure-1", topic: "dbms", difficulty: "intermediate", title: "Find an attribute closure", format: "letters",
    prompt: "A relation has attributes A, B, C, D, E and F. Its only given dependencies are A → B, BC → D and D → E. Find the closure of AC. Include the starting attributes and enter all letters in alphabetical order without spaces." },
  { id: "quantum-1", topic: "os", difficulty: "intermediate", title: "Follow a round-robin queue", format: "number",
    prompt: "At time zero, X, Y and Z are ready in that order on one CPU. They need 5, 3 and 1 ms respectively. The quantum is 2 ms. Unfinished processes go to the tail. There are no other arrivals, pauses or overheads. At what elapsed time in ms does Y finish?" },
  { id: "frame-1", topic: "networks", difficulty: "intermediate", title: "Time a frame", format: "number",
    prompt: "A complete frame is 1,500 bytes of 8 bits each. A link sends 2,000,000 bits per second. How many microseconds does it take to put just these bits onto the link? Ignore propagation and queueing." },
  { id: "dispatch-1", topic: "oop", difficulty: "basic", title: "Name the method relationship", format: "letters",
    prompt: "In Java a subclass supplies its own body for a public instance method inherited from its superclass, keeping the same signature and return type. What is the one-word Java term for this action, ending in ing?" },
  { id: "counts-1", topic: "sql", difficulty: "intermediate", title: "Count known scores", format: "number",
    prompt: "The six rows of Scores have score values 9, NULL, 9, 4, NULL and 0. What single integer does SELECT COUNT(score) + COUNT(DISTINCT score) FROM Scores return?" },
  { id: "shift-1", topic: "cs", difficulty: "basic", title: "Shift an unsigned byte", format: "number",
    prompt: "An unsigned 8-bit register holds 00101101 in binary. Shift it left by two places, filling with zeros and keeping only the lowest eight bits. What decimal value remains?" },
];

export function responseFor(question: Question, raw: string) {
  if (raw.length > 32) return;
  const text = raw.trim();
  if (question.format === "number") return /^\d{1,8}$/.test(text) ? String(Number(text)) : undefined;
  return /^[a-zA-Z]{1,20}$/.test(text) ? text.toLowerCase() : undefined;
}

const india = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});

export function indiaDay(time: number) {
  const parts = india.formatToParts(time);
  return ["year", "month", "day"].map(type => parts.find(p => p.type === type)!.value).join("-");
}

// A plain calendar label, never a conversion of a planner slot.
export function nextDate(day: string) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
