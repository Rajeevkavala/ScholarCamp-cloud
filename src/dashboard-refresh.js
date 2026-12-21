// A dashboard restored from browser history or a background tab can belong
// to a previous session. Hide the old document and recheck the server first.
function conceal() {
  document.documentElement.hidden = true;
}

window.addEventListener("pagehide", event => {
  if (event.persisted) conceal();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) conceal();
  else if (document.documentElement.hidden) location.reload();
});
