export function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

// Callers supply trusted markup and must escape any editable values.
export function page(title: string, content: string, styles = "") {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · ScholarCamp</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: auto; width: min(88%, 36rem); font: 1rem/1.6 system-ui, sans-serif; background: #fbf9f2; color: #163d34; }
    header { padding: 1.5rem 0; border-bottom: 1px solid #cfd8cb; }
    a, button.secondary { color: inherit; text-decoration: underline; text-underline-offset: .25em; }
    :focus-visible { outline: 3px solid #a53d11; outline-offset: 4px; }
    main { padding: clamp(2rem, 8vh, 5rem) 0; }
    small { color: #9a421c; text-transform: uppercase; font-weight: 700; letter-spacing: .1em; }
    h1 { margin: .25em 0; font: 400 clamp(2rem, 8vw, 3rem)/1.15 Georgia, serif; }
    label { display: block; font-weight: 650; margin: 1.5rem 0 .4rem; }
    select, button { width: 100%; font: inherit; padding: .75rem 1rem; border-radius: .5rem; }
    select { border: 1px solid #49665c; background: white; color: inherit; }
    button { margin-top: 1rem; border: 0; background: #165544; color: white; font-weight: 650; cursor: pointer; }
    button:hover { background: #103f33; }
    button.secondary { background: transparent; }
    [role=alert] { border-left: .2rem solid #a53d11; padding-left: .75rem; }
    ${styles}
  </style>
</head>
<body>
  <header><a href="/">← ScholarCamp home</a></header>
  <main>
    <small>Local demo · Synthetic accounts</small>
    <h1>${title}</h1>
    ${content}
  </main>
</body>
</html>`;
}

export function signInPage(target: string, message?: string) {
  return page("Sign in to ScholarCamp", `
    <p>Choose a sample student to view their demo profile and welcome note. Registration, external sign-in and email recovery are disabled.</p>
    ${message ? `<p role="alert">${message}</p>` : ""}
    <form method="post" action="/sign-in">
      <input type="hidden" name="returnTo" value="${target}">
      <label for="account">Demo account</label>
      <select id="account" name="account" required>
        <option value="">Choose a student</option>
        <option value="student-a">Student A</option>
        <option value="student-b">Student B</option>
      </select>
      <button>Sign in</button>
      <button class="secondary" formaction="/recover" formnovalidate>Account recovery</button>
    </form>`);
}

export function accountPage(student: { label: string; record: string; read: boolean }) {
  return page(`Welcome, ${student.label}`, `
    <p><a href="/profile">Open or resume your profile</a></p>
    <p><a href="/resumes">Upload or download a résumé</a></p>
    <p><a href="/jobs">Import a job</a></p>
    <p><a href="/jobs/discover">Find opportunities</a></p>
    <p><a href="/jobs/applications">Application tracker</a></p>
    <h2>Your welcome note</h2>
    <p>Try changing this note’s status, then reload the page. The note resets on restart. Saved profiles stay on this computer.</p>
    <p>Status <strong>${student.read ? "Read" : "Unread"}</strong></p>
    <form method="post" action="/account?record=${student.record}">
      <button name="status" value="${student.read ? "unread" : "read"}">Mark as ${student.read ? "unread" : "read"}</button>
    </form>
    <form method="post" action="/sign-out"><button class="secondary">Sign out</button></form>`);
}
