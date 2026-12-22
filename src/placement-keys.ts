// Server-side answer key. Only the owner’s saved attempt unlocks a solution.
// No solution, answer-dependent form value or hint goes into a fresh prompt.
import type { Question } from "./placement.ts";

type Key = { answer: string; explanation: string };
const keys = new Map<string, Key>([
  ["stack-1", { answer: "63", explanation: "A stack removes the last item pushed. The pops remove 34 and 29, leaving 17. The final push adds 46, so the sum is 17 + 46 = 63." }],
  ["kit-1", { answer: "695", explanation: "The reduction is 750 × 12 / 100 = 90 rupees. Apply it before packing. The total is 750 − 90 + 35 = 695 rupees." }],
  ["crates-1", { answer: "RJKF", explanation: "Treat J and K as one ordered pair. R must precede the pair and F must follow it. All four positions are then fixed." }],
  ["couriers-1", { answer: "carries", explanation: "Each is the singular subject. The plural noun couriers is inside a prepositional phrase. For third-person singular carry, change the final y to ies." }],
  ["closure-1", { answer: "ABCDE", explanation: "Begin with A and C. A gives B. With B and C present, add D. D gives E. No dependency introduces F, so the closure stops there." }],
  ["quantum-1", { answer: "8", explanation: "X runs from 0 to 2, Y from 2 to 4 and Z from 4 to 5. X runs again until 7. Y needs only one more millisecond and finishes at 8." }],
  ["frame-1", { answer: "6000", explanation: "Serialization time equals bits divided by bits per second. The frame has 12,000 bits. Dividing by 2,000,000 gives 0.006 seconds, or 6,000 microseconds." }],
  ["dispatch-1", { answer: "overriding", explanation: "Overriding replaces the inherited implementation for the same instance method signature. A call dispatched to that subclass uses its implementation." }],
  ["counts-1", { answer: "7", explanation: "COUNT(score) counts all four non-NULL values, including zero. COUNT(DISTINCT score) counts three values, 9, 4 and 0. Their sum is 7." }],
  ["shift-1", { answer: "180", explanation: "Moving the bits left two places gives 10110100. Its set bits contribute 128 + 32 + 16 + 4 = 180." }],
]);

export function keyFor(question: Question) {
  const key = keys.get(question.id);
  if (!key) throw new Error("Missing question key");
  return key;
}
