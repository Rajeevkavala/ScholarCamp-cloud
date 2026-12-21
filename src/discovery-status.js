// Native navigation works without this optional progress announcement.
const loading = document.querySelector("#loading");
document.addEventListener("submit", event => {
  loading.textContent = event.target.method === "get" ? "Finding jobs…" : "Updating saved jobs…";
  loading.hidden = false;
});
window.addEventListener("pageshow", () => {
  loading.hidden = true;
});
