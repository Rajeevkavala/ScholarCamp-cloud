// Native navigation works without this optional progress announcement.
const loading = document.querySelector("#loading");
document.addEventListener("submit", event => {
  loading.textContent = event.target.method === "get" ? "Finding jobs…" :
    event.target.getAttribute("action") === "/jobs/searches" ? "Saving search…" : "Updating saved jobs…";
  loading.hidden = false;
});
window.addEventListener("pageshow", () => {
  loading.hidden = true;
});
