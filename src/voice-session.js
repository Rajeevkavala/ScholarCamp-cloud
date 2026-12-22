// @ts-check
// The adapter has no audio or interview data channel. Only the synthetic
// exercise below is wired into the opt-in demo.
/** @typedef {{ stop(): void }} MockTrack */
/**
 * @typedef {{
 *   mode: string,
 *   acquire(signal: AbortSignal): Promise<MockTrack[]>,
 *   transcript(signal: AbortSignal): Promise<string>
 * }} VoiceFixture
 * @typedef {"idle"|"starting"|"active"|"processing"|"review"|"fallback"} Phase
 * @typedef {{ controller: AbortController, tracks: MockTrack[], timer?: ReturnType<typeof setTimeout> }} Run
 */

/** @type {VoiceFixture} */
export const mockVoice = {
  mode: "synthetic-local",
  async acquire() {
    return [1, 2].map(() => ({
      stopped: false,
      stop() { this.stopped = true; },
    }));
  },
  async transcript() {
    return "In this practice example, I would compare two approaches and test an edge case.";
  },
};

/** @param {MockTrack[]} tracks */
function release(tracks) {
  let clean = true;
  for (const track of new Set(tracks)) {
    try {
      track.stop();
    } catch {
      // One failing mock must not prevent the others from being stopped.
      clean = false;
    }
  }
  return clean;
}

/** @param {unknown} value @param {number} limit */
function valid(value, limit) {
  return typeof value === "string" && !!value.trim() && value.length <= limit &&
    !/\p{Cc}/u.test(value.replace(/[\t\n]/g, ""));
}

/**
 * @param {VoiceFixture | undefined} adapter
 * @param {number} limit
 * @param {(phase: Phase, text?: string) => void} render
 */
export function createVoiceReview(adapter, limit, render) {
  /** @type {Phase} */
  let phase = "idle";
  /** @type {Run | undefined} */
  let current;

  /** @param {Phase} next @param {string} [text] */
  function show(next, text) {
    phase = next;
    render(next, text);
  }

  /** @param {Phase} next @param {string} [text] */
  function end(next, text) {
    const run = current;
    current = undefined;
    if (run) {
      clearTimeout(run.timer);
      run.controller.abort();
      release(run.tracks);
    }
    show(next, text);
  }

  /** @param {boolean} consent */
  async function start(consent) {
    if (consent !== true || (phase !== "idle" && phase !== "fallback")) return;
    if (typeof AbortController !== "function" || adapter?.mode !== "synthetic-local" ||
        typeof adapter.acquire !== "function" || typeof adapter.transcript !== "function") {
      return end("fallback");
    }
    /** @type {Run} */
    const run = { controller: new AbortController(), tracks: [] };
    current = run;
    run.timer = setTimeout(() => {
      if (current === run) end("fallback");
    }, 30000);
    show("starting");
    try {
      const tracks = await adapter.acquire(run.controller.signal);
      // A cancelled acquisition can resolve even after a new run starts.
      if (current !== run) {
        release(tracks);
        return;
      }
      if (!Array.isArray(tracks) || !tracks.length) return end("fallback");
      run.tracks = tracks;
      if (!tracks.every(track => typeof track?.stop === "function")) return end("fallback");
      show("active");
    } catch {
      if (current === run) end("fallback");
    }
  }

  async function stop() {
    const run = current;
    if (!run || phase !== "active") return;
    const tracks = run.tracks;
    run.tracks = [];
    if (!release(tracks) || adapter?.mode !== "synthetic-local") return end("fallback");
    show("processing");
    try {
      const text = await adapter.transcript(run.controller.signal);
      if (current !== run) return;
      if (!valid(text, limit)) return end("fallback");
      end("review", text);
    } catch {
      if (current === run) end("fallback");
    }
  }

  // Return plain text only to the explicit review action. Saving is entirely
  // separate and stays with the existing interview form.
  /** @param {string} draft @param {string} text @param {boolean} reviewed */
  function confirm(draft, text, reviewed) {
    if (phase !== "review" || reviewed !== true || !valid(text, limit)) return;
    const combined = draft ? draft + "\n" + text : text;
    if (!valid(combined, limit)) return;
    end("idle");
    return combined;
  }

  return { start, stop, confirm, discard: () => end("idle") };
}
