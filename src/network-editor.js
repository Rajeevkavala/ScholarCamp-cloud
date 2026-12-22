const words = document.getElementById("words");
const feedback = document.getElementById("feedback");
const preview = document.getElementById("preview");
const mode = document.getElementById("mode");
const initial = mode.textContent;
const copy = document.getElementById("copy");

function update() {
  const dirty = words.value !== words.defaultValue;
  document.getElementById("length").textContent = words.value.length + " / " + words.maxLength + " characters";
  preview.textContent = words.value;
  mode.textContent = dirty ? "Manual wording · unverified" : initial;
  feedback.textContent = dirty ? "Unsaved edits. Copying does not save them." : "";
  for (const button of document.querySelectorAll("#history button")) button.disabled = dirty;
}

words.addEventListener("input", update);
window.addEventListener("pageshow", update);
copy.hidden = false;
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(words.value);
    feedback.textContent = "Preview copied. Nothing sent.";
  } catch {
    words.focus();
    words.select();
    feedback.textContent = "Text selected. Press Ctrl+C or Command+C to copy.";
  }
});
