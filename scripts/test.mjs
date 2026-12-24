import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { requirePrivate } from "../src/core/database/windows-access.ts";

const mode = process.argv[2];
const python = process.platform === "win32" ? "python.exe" : "python3";
const temp = mkdtempSync(join(tmpdir(), "sc-"));
const env = { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp, PYTHONUTF8: "1", SCHOLARCAMP_FEED_CHECK: "synthetic" };
delete env.SCHOLARCAMP_VOICE_MOCK;
delete env.SCHOLARCAMP_DEMO_DATA_DIR;

function run(file, ...args) {
  const result = spawnSync(file, args, { env, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(args.join(" ") + " failed");
}

try {
  if (process.platform === "win32") requirePrivate(temp, true);
  if (["all", "unit", "integration"].includes(mode)) {
    const dirs = mode === "all" ? ["unit", "integration"] : [mode];
    const files = dirs.flatMap(dir => readdirSync("tests/" + dir)
      .filter(f => /\.test\.(mjs|ts)$/.test(f)).map(f => "tests/" + dir + "/" + f));
    // Bound concurrent test files on Windows. Multi-process races inside
    // individual tests still run concurrently against the same database.
    const limit = process.platform === "win32" ? ["--test-concurrency=4"] : [];
    run(process.execPath, "--test", ...limit, ...files);
  } else if (mode === "verify" || mode === "build") {
    run(python, "-B", "scripts/verify_mvp.py", ...(mode === "build" ? ["--build"] : []));
  } else if (mode === "browser" || mode === "accessibility") {
    const names = mode === "accessibility" ? ["accessibility"] :
      ["mvp", "assisted", "form_evaluation", "next_action", "accounts", "dashboard", "application",
       "study", "placement", "export", "progress", "lever", "offers", "scholarship", "voice"];
    for (const name of names) {
      console.log("Running", name);
      run(python, "-B", "tests/browser/" + name + "_browser.py");
    }
  } else throw new Error("Unknown check");
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
