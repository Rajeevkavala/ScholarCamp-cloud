import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

if (process.env.NODE_ENV === "production" || process.env.VERCEL !== undefined) {
  throw new Error("Demo accounts require a private local development machine.");
}
const env = { ...process.env, NODE_ENV: "development", SCHOLARCAMP_DEMO_ACCOUNTS: "1" };
env.SCHOLARCAMP_DEMO_DATA_DIR ||= process.platform === "win32"
  ? join(process.env.LOCALAPPDATA || homedir(), "ScholarCamp", "demo")
  : join(homedir(), ".local", "share", "scholarcamp-demo");
delete env.SCHOLARCAMP_VOICE_MOCK;
const server = spawn(process.execPath, ["src/app/server.ts"], { env, stdio: "inherit" });
server.on("exit", code => { process.exitCode = code ?? 1; });
