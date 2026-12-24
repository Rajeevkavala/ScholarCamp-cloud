import assert from "node:assert/strict";
import { chmodSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";

export function changeAccess(path, mode) {
  if (process.platform !== "win32") return chmodSync(path, mode);
  const change = mode & 0o077 ? ["/grant", "*S-1-1-0:R"] : ["/remove:g", "*S-1-1-0"];
  execFileSync("icacls.exe", [path, ...change], { windowsHide: true });
}

export function assertPrivate(path, mode) {
  if (process.platform !== "win32") return assert.equal(statSync(path).mode & 0o777, mode);
  const owner = execFileSync("whoami.exe").toString("latin1").trim().toLowerCase();
  const acl = execFileSync("icacls.exe", [path]).toString("latin1").split(/\r?\n\r?\n/)[0];
  assert.equal(statSync(path).isDirectory(), mode === 0o700);
  assert.equal(acl.toLowerCase().replace(":(i)", ":"), path.toLowerCase() + " " + owner + (mode === 0o700 ? ":(oi)(ci)(f)" : ":(f)"));
}
