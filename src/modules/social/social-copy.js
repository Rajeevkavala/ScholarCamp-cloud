const words = document.getElementById("words");
const feedback = document.getElementById("feedback");
const copy = document.getElementById("copy");

if (copy) {
  copy.hidden = false;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(words.value);
      feedback.textContent = "Reviewed text copied.";
    } catch {
      words.focus();
      words.select();
      feedback.textContent = "Text selected. Press Ctrl+C or Command+C to copy.";
    }
  });
}

document.getElementById("editor")?.addEventListener("input", () => {
  if (copy) copy.hidden = true;
  feedback.textContent = "This preview predates your edits. Review the draft again to update it.";
});
