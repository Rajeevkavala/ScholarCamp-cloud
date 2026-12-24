const words = document.getElementById("words");
const feedback = document.getElementById("feedback");
const preview = document.getElementById("preview");
const mode = document.getElementById("mode");
const pinned = document.getElementById("job-url")?.textContent;
const initial = mode.textContent;
const copy = document.getElementById("copy");

function update() {
  const dirty = words.value !== words.defaultValue;
  document.getElementById("length").textContent = words.value.length + " / " + words.maxLength + " characters";
  if (preview instanceof HTMLTextAreaElement) {
    preview.value = words.value + (pinned ? "\n\n" + pinned : "");
  } else {
    preview.textContent = words.value;
  }
  mode.textContent = dirty ? "Manual wording · unverified" : initial;
  feedback.textContent = dirty ? "Unsaved edits. Copying does not save them." : "";
  for (const button of document.querySelectorAll("#history button")) button.disabled = dirty;
}

words.addEventListener("input", update);
window.addEventListener("pageshow", update);
copy.hidden = false;
copy.addEventListener("click", async () => {
  const output = preview instanceof HTMLTextAreaElement ? preview : words;
  try {
    await navigator.clipboard.writeText(output.value);
    feedback.textContent = "Preview copied. Nothing sent.";
  } catch {
    output.focus();
    output.select();
    feedback.textContent = "Text selected. Press Ctrl+C or Command+C to copy.";
  }
});
