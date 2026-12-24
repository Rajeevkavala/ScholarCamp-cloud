import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { maxBytes, type Format } from "../modules/resumes/resume-store.ts";

const checker = fileURLToPath(new URL("./check_resume.py", import.meta.url));
export const textLimit = 64 * 1024;
type Outcome = { result: "ok"; text: string } | { result: "invalid" | "encrypted" | "limit" | "unavailable" };
let active = 0;

// Upload validation and explicit extraction share one process-wide worker budget.
export async function inspectResume(format: Format, bytes: Uint8Array, mode: "validate" | "extract"): Promise<Outcome> {
  if (bytes.byteLength > maxBytes) return { result: "limit" };
  if (active >= 2) return { result: "unavailable" };
  active++;
  try {
    return await new Promise<Outcome>(resolve => {
      const child = spawn(process.platform === "win32" ? "python.exe" : "python3", ["-IB", checker, format, mode], {
        cwd: process.platform === "win32" ? process.env.SystemRoot : "/", windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 5000, killSignal: "SIGKILL",
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      });
      const chunks: Buffer[] = [];
      let size = 0;
      let failed = false;
      child.on("error", () => { failed = true; });
      child.stdin.on("error", () => { failed = true; });
      child.stdout.on("error", () => { failed = true; });
      child.stdout.on("data", (data: Buffer) => {
        size += data.length;
        if (size > textLimit) child.kill("SIGKILL");
        else chunks.push(data);
      });
      child.on("close", code => {
        if (size > textLimit || code === 4) return resolve({ result: "limit" });
        if (failed) return resolve({ result: "unavailable" });
        if (code === 3) return resolve({ result: "encrypted" });
        if (code === 1) return resolve({ result: "invalid" });
        if (code !== 0) return resolve({ result: "unavailable" });
        resolve({ result: "ok", text: Buffer.concat(chunks).toString("utf8") });
      });
      child.stdin.end(bytes);
    });
  } finally {
    active--;
  }
}
