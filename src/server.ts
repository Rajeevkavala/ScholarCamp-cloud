import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import express from "express";
import { demoAccounts } from "./accounts.ts";
import { localProfiles } from "./profile-store.ts";
import { localSocial } from "./social-store.ts";
import { localStudy } from "./study-store.ts";
import { localResumes } from "./resume-store.ts";
import { localVersions } from "./version-store.ts";
import { localJobs } from "./job-store.ts";
import type { TipSelector } from "./interview.ts";
import type { DraftAdapter } from "./drafting.ts";

const welcome = readFileSync(new URL("./welcome.html", import.meta.url), "utf8");

export function createApp(env: NodeJS.ProcessEnv = process.env, now = Date.now, testDraft?: DraftAdapter,
  testInterview?: TipSelector) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.enable("strict routing");
  app.enable("case sensitive routing");
  const demo = env.NODE_ENV === "development" && env.SCHOLARCAMP_DEMO_ACCOUNTS === "1";
  const home = demo
    ? welcome.replace("<!-- account-entry -->", '<a class="account" href="/account">Open demo account →</a>')
    : welcome;

  app.get("/", (_req, res) => res.send(home));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.all(["/", "/health"], (_req, res) => res.set("Allow", "GET, HEAD").status(405).end());
  if (demo) {
    const directory = env.SCHOLARCAMP_DEMO_DATA_DIR;
    app.use(demoAccounts(now, localProfiles(directory), localResumes(directory), localVersions(directory),
      localJobs(directory, now), localSocial(directory, now), localStudy(directory, now), testDraft, testInterview,
      env.SCHOLARCAMP_VOICE_MOCK === "1" && env.VERCEL === undefined));
  }
  app.use((_req, res) => res.status(404).type("text").send("Not found"));
  return app;
}

const handleRequest = createApp();
export default handleRequest;

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createServer(handleRequest);
  server.listen(port, "127.0.0.1", () => {
    const address = server.address();
    if (address && typeof address !== "string") {
      console.log(`ScholarCamp is listening at http://127.0.0.1:${address.port}`);
    }
  });
}
