import { escape, page } from "../../shared/account-pages.ts";
import { maxBytes, type Resume } from "./resume-store.ts";

const styles = `
  form { background: #fffefa; border-radius: .75rem; padding: 1.25rem; border: 1px solid #cfd8cb; }
  label { margin: 0; }
  input { display: block; width: 100%; font: inherit; margin: 1rem 0; }
  input::file-selector-button { padding: .65rem; border-radius: .4rem; border: 1px solid #165544; color: #165544; background: #e1f0e8; font: inherit; }
  h2 { margin: 2rem 0 .5rem; font: 1.7rem Georgia, serif; }
  ul { padding: 0; list-style: none; }
  li { padding: 1rem 0; border-top: 1px solid #cfd8cb; overflow-wrap: anywhere; }
  li a { display: inline-block; padding: .65rem 0; font-weight: 650; }
  li span { display: block; color: #405b52; }
  [role=status] { font-weight: 650; }
  button:disabled { opacity: .7; }
`;

export function resumePage(rows: Resume[] | undefined, error?: string, saved = false) {
  return page("Your résumés", `
    <p><a href="/account">← Back to account</a></p>
    <p>Use synthetic files only. Anyone using this demo can choose either student.</p>
    ${error ? `<p role="alert" tabindex="-1" autofocus>${error}</p>` : ""}
    <form method="post" action="/resumes" enctype="multipart/form-data">
      <label for="resume">Choose a résumé</label>
      <span id="limits">One PDF or DOCX, up to ${maxBytes / 1024 / 1024} MiB.</span>
      <input type="file" id="resume" name="resume" accept=".pdf,.docx" aria-describedby="limits" required>
      <button>${error ? "Retry upload" : "Upload résumé"}</button>
      <div role="status">${saved ? "Original saved. Parsing is pending." : ""}</div>
    </form>
    <p><a href="/resumes/manual/review">Enter text manually</a> if a file is unavailable or unsupported.</p>
    <p><a href="/resumes/facts">View confirmed résumé facts</a></p>
    <p><a href="/resumes/editor">Edit résumé and view versions</a></p>
    <h2>Saved originals</h2>
    <p>Choose a file to review. Text extraction runs locally when you request it.</p>
    ${!rows ? '<p>List unavailable. <a href="/resumes">Reload your list</a></p>'
      : rows.length ? `<ul>${rows.map(row => `<li>
      <strong><bdi>${escape(row.name)}</bdi></strong>
      <span>${row.format.toUpperCase()} · ${row.size} bytes · <time datetime="${row.created}">${row.created.slice(0, 10)}</time></span>
      <span>${row.status === "pending" ? "Parsing pending" : row.status === "confirmed" ? "Review complete"
        : row.status === "ready" ? "Ready for review" : "Manual entry or retry needed"}</span>
      <a href="/resumes/${row.id}/review">Review <bdi>${escape(row.name)}</bdi></a><br>
      <a href="/resumes/${row.id}">Download <bdi>${escape(row.name)}</bdi></a>
    </li>`).join("")}</ul>` : "<p>No résumés saved yet.</p>"}
    <script>
      const form = document.querySelector("form");
      form.addEventListener("submit", () => {
        form.querySelector("button").disabled = true;
        form.querySelector("[role=status]").textContent = "Checking your file…";
      });
      window.addEventListener("pageshow", event => {
        if (event.persisted) location.reload();
      });
    </script>`, styles);
}
