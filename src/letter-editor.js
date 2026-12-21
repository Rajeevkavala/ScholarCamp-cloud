const element = id => document.getElementById(id);
const words = element("words");
const feedback = element("feedback");
const copy = element("copy");

copy.hidden = false;
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(words.value);
    feedback.textContent = "Letter copied to the clipboard.";
  } catch {
    words.focus();
    words.select();
    feedback.textContent = "Text selected. Use Copy or press Ctrl+C or Command+C.";
  }
});

const form = element("editor");
if (form) {
  const details = element("regenerate");
  const confirmButton = element("confirm");
  const preview = element("preview");
  const proposed = preview.querySelector("p");
  const mode = element("mode");
  let template = mode.textContent === "Local template" ? words.value : null;
  details.hidden = false;

  function changed() {
    feedback.textContent = "";
    preview.hidden = true;
    mode.textContent = words.value === template ? "Local template" : "Manual text · Unverified";
  }
  words.addEventListener("input", changed);
  confirmButton.addEventListener("click", async () => {
    confirmButton.disabled = true;
    preview.hidden = true;
    feedback.textContent = "Preparing a local preview…";
    try {
      // The unsaved letter stays in its original textarea throughout this request.
      const response = await fetch(form.getAttribute("action"), {
        method: "POST", mode: "same-origin", redirect: "error", signal: AbortSignal.timeout(5000),
        body: new URLSearchParams({ action: "generate", basis: form.elements.basis.value }),
      });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (typeof result.text !== "string" || !result.text || result.text.length > words.maxLength) throw new Error();
      template = result.text;
      proposed.textContent = template;
      preview.hidden = false;
      feedback.textContent = "Preview ready. Your text is unchanged.";
      preview.querySelector("h3").focus();
    } catch {
      feedback.textContent = "Preview unavailable. Your text is unchanged. Retry or copy it before reopening.";
      feedback.focus();
    } finally {
      confirmButton.disabled = false;
    }
  });

  function finish(replace) {
    if (replace) words.value = template;
    changed();
    details.open = false;
    words.focus();
    feedback.textContent = replace ? "Local template in editor. Changes are unsaved." : "Your wording was kept.";
  }
  element("keep").addEventListener("click", () => finish(false));
  element("replace").addEventListener("click", () => finish(true));
}
