import { runtime } from "../config/runtime.ts";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import express from "express";
import { demoAccounts } from "./accounts.ts";
import { localProfiles } from "../modules/profile/profile-store.ts";
import { localSocial } from "../modules/social/social-store.ts";
import { localStudy } from "../modules/learning/study-store.ts";
import { localResumes } from "../modules/resumes/resume-store.ts";
import { localVersions } from "../modules/resumes/version-store.ts";
import { localJobs } from "../modules/jobs/job-store.ts";
import type { TipSelector } from "../modules/interviews/interview.ts";
import type { DraftAdapter } from "../integrations/drafting/drafting.ts";

const welcome = readFileSync(new URL("../assets/welcome.html", import.meta.url), "utf8");

export function createApp(env: NodeJS.ProcessEnv = process.env, now = Date.now, testDraft?: DraftAdapter,
  testInterview?: TipSelector) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.enable("strict routing");
  app.enable("case sensitive routing");
  const { demo, directory, voiceMock } = runtime(env);
  const home = demo
    ? welcome.replace("<!-- account-entry -->", '<a class="account" href="/account">Open demo account →</a>')
    : welcome;

  app.get("/", (_req, res) => res.send(home));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.all(["/", "/health"], (_req, res) => res.set("Allow", "GET, HEAD").status(405).end());
  if (demo) {
    app.use(demoAccounts(now, localProfiles(directory), localResumes(directory), localVersions(directory),
      localJobs(directory, now), localSocial(directory, now), localStudy(directory, now), testDraft, testInterview,
      voiceMock));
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
