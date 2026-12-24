import { page } from "../../shared/account-pages.ts";

export function signInPage(target: string, message?: string) {
  return page("Sign in to ScholarCamp", `
    <p>Choose a sample student to open their dashboard. Registration, external sign-in and email recovery are disabled.</p>
    ${message ? `<p role="alert" tabindex="-1" autofocus>${message}</p>` : ""}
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
