import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler, type Response } from "express";
import { resumePage } from "./resume-page.ts";
import { maxBytes, mediaTypes, type Format, type ResumeStore } from "./resume-store.ts";

const checker = fileURLToPath(new URL("./check_resume.py", import.meta.url));
const invalid = "Choose a valid, unencrypted PDF or DOCX that matches its file extension.";
const unavailable = "We couldn’t check or save the file. Please try again.";
const tooLarge = "This file is too large. Choose a file up to 4 MiB.";

function validate(format: Format, bytes: Buffer): Promise<"valid" | "invalid" | "unavailable"> {
  return new Promise(resolve => {
    const child = spawn("python3", ["-IB", checker, format], {
      stdio: ["pipe", "ignore", "ignore"], timeout: 5000, killSignal: "SIGKILL",
      env: { PATH: process.env.PATH },
    });
    child.on("error", () => resolve("unavailable"));
    child.on("close", code => resolve(code === 0 ? "valid" : code === 1 ? "invalid" : "unavailable"));
    // A validator that terminates early may close stdin before the write completes.
    child.stdin.on("error", () => resolve("unavailable"));
    child.stdin.end(bytes);
  });
}

async function singleFile(body: Buffer, contentType: string): Promise<File | undefined> {
  try {
    const data = await new Response(new Uint8Array(body), {
      headers: { "Content-Type": contentType },
    }).formData();
    const file = data.get("resume");
    if (file instanceof File && [...data.keys()].length === 1) return file;
  } catch {
    // A malformed multipart body is a rejected upload, never a server log.
  }
}

export function resumeRoutes(store: ResumeStore) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const receive = express.raw({ type: "multipart/form-data", limit: maxBytes + 16 * 1024, inflate: false });
  let inFlight = 0;

  function reject(res: Response, status: number, message: string) {
    res.status(status).send(resumePage(store.list(res.locals.owner), message));
  }

  router.get("/", (req, res) => {
    const rows = store.list(res.locals.owner);
    const saved = rows.some(row => row.id === req.query.saved);
    res.send(resumePage(rows, undefined, saved));
  });

  router.post("/", receive, async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return reject(res, 415, "Send a single file using the upload form.");
    if (inFlight >= 2) return reject(res, 503, "Two uploads are being checked. Try again shortly.");
    inFlight++;
    try {
      const file = await singleFile(req.body, req.get("content-type") ?? "");
      if (!file || !file.size) return reject(res, 400, "Choose one non-empty résumé file.");
      if (file.size > maxBytes) return reject(res, 413, tooLarge);
      const name = file.name.replaceAll("\\", "/").split("/").at(-1)!
        .replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
      const format = name.split(".").at(-1)?.toLowerCase();
      if (name.length > 180 || !name.includes(".") || (format !== "pdf" && format !== "docx")
          || (file.type && file.type !== "application/octet-stream" && file.type !== mediaTypes[format])) {
        return reject(res, 415, invalid);
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      const result = await validate(format, bytes);
      if (result === "invalid") return reject(res, 422, invalid);
      if (result === "unavailable") return reject(res, 503, unavailable);
      const id = store.save(res.locals.owner, name, format, bytes);
      res.redirect(303, "/resumes?saved=" + id);
    } finally {
      inFlight--;
    }
  });

  router.get("/:id", (req, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(req.params.id)) {
      return res.sendStatus(404);
    }
    const item = store.download(res.locals.owner, req.params.id);
    if (!item) return res.sendStatus(404);
    res.set({
      "Content-Disposition": `attachment; filename="resume-${req.params.id}.${item.format}"`,
      "Content-Type": mediaTypes[item.format],
      "X-Content-Type-Options": "nosniff",
    }).send(Buffer.from(item.bytes));
  });

  const onError: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent || error.status === 400) return next(error);
    if (req.method === "POST") {
      try {
        if (error.status === 413) return reject(res, 413, tooLarge);
        if (error.status === 415) return reject(res, 415, invalid);
        return reject(res, 503, unavailable);
      } catch {
        // The original error may be a storage outage that also prevents listing.
      }
    }
    res.status(503).send(resumePage(undefined, "Storage is unavailable. Please try again."));
  };
  router.use(onError);
  return router;
}
