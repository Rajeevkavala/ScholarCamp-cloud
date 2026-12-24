// @ts-check
import { createVoiceReview, mockVoice } from "./voice-session.js";

/** @template {HTMLElement} T @param {string} id @param {new () => T} kind */
function control(id, kind) {
  const element = document.getElementById(id);
  if (!(element instanceof kind)) throw new Error("Missing local demo control");
  return element;
}

function mount() {
  const answer = control("answer", HTMLTextAreaElement);
  const panel = control("voice", HTMLElement);
  const open = control("voice-open", HTMLButtonElement);
  const body = control("voice-body", HTMLElement);
  const status = control("voice-status", HTMLElement);
  const setup = control("voice-setup", HTMLElement);
  const consent = control("voice-consent", HTMLInputElement);
  const start = control("voice-start", HTMLButtonElement);
  const stop = control("voice-stop", HTMLButtonElement);
  const discard = control("voice-discard", HTMLButtonElement);
  const review = control("voice-review", HTMLElement);
  const text = control("voice-text", HTMLTextAreaElement);
  const checked = control("voice-checked", HTMLInputElement);
  const append = control("voice-append", HTMLButtonElement);
  const messages = {
    idle: "",
    starting: "Starting the local simulation.",
    active: "Simulation running. Stop to review the sample or discard to continue typing.",
    processing: "Simulation stopped. Preparing the sample text.",
    review: "Check the sample and edit it before adding it to your answer.",
    fallback: "Simulation unavailable or timed out. Your answer is unchanged. Continue typing or try again.",
  };

  const session = createVoiceReview(mockVoice, answer.maxLength, (phase, sample) => {
    const focused = body.contains(document.activeElement);
    consent.checked = checked.checked = false;
    start.disabled = append.disabled = true;
    text.value = sample ?? "";
    setup.hidden = phase !== "idle" && phase !== "fallback";
    stop.hidden = phase !== "active";
    review.hidden = phase !== "review";
    status.textContent = messages[phase];
    if (focused) {
      if (phase === "active") stop.focus();
      else if (phase === "review") text.focus();
      else if (phase === "fallback") consent.focus();
      else if (phase !== "idle") discard.focus();
    }
  });

  function close() {
    session.discard();
    body.hidden = true;
    open.hidden = false;
  }

  open.addEventListener("click", () => {
    body.hidden = false;
    open.hidden = true;
    status.textContent = "";
    consent.focus();
  });
  consent.addEventListener("change", () => { start.disabled = !consent.checked; });
  start.addEventListener("click", () => session.start(consent.checked));
  stop.addEventListener("click", () => session.stop());
  discard.addEventListener("click", () => {
    close();
    status.textContent = "Simulation discarded. Your text is unchanged.";
    open.focus();
  });
  text.addEventListener("input", () => {
    checked.checked = false;
    append.disabled = true;
    status.textContent = messages.review;
  });
  checked.addEventListener("change", () => { append.disabled = !checked.checked; });
  append.addEventListener("click", () => {
    const combined = session.confirm(answer.value, text.value, checked.checked);
    if (combined === undefined) {
      status.textContent = `Check the wording. Use non-empty plain text and keep the combined answer within ${answer.maxLength} characters.`;
      text.focus();
      return;
    }
    answer.value = combined;
    close();
    status.textContent = "Reviewed text added. Nothing saved yet. Check your answer before saving.";
    answer.focus();
    answer.setSelectionRange(combined.length, combined.length);
  });
  answer.form?.addEventListener("submit", close);
  window.addEventListener("pagehide", close);
  window.addEventListener("pageshow", event => { if (event.persisted) close(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); });
  close();
  panel.hidden = false;
}

// Without a secure, direct local context leave the ordinary text form alone.
if (window.isSecureContext && window.top === window &&
    (location.hostname === "127.0.0.1" || location.hostname === "localhost")) mount();
