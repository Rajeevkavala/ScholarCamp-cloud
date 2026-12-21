import type { Request, Response } from "express";
import { isDeepStrictEqual } from "node:util";
import { applyEdits, fields, validate } from "./profile.ts";
import { profilePage } from "./profile-page.ts";
import type { ProfileStore, Snapshot } from "./profile-store.ts";

const formKeys = new Set<string>([...fields, "revision", "intent", "noExperience"]);

export function profileHandlers(store: ProfileStore) {
  function current(owner: string): Snapshot {
    return store.latest(owner) ?? { revision: 0, raw: {}, confirmed: false };
  }
  function read(req: Request, res: Response) {
    if (Object.keys(req.query).length) return res.sendStatus(404);
    res.send(profilePage(current(res.locals.owner)));
  }
  function save(req: Request, res: Response) {
    if (Object.keys(req.query).length) return res.sendStatus(404);
    const input = req.body;
    if (!input || Object.entries(input).some(([key, value]) => !formKeys.has(key) || typeof value !== "string")
        || !["draft", "later", "confirm"].includes(input.intent)
        || (input.noExperience !== undefined && input.noExperience !== "yes")) {
      return res.sendStatus(400);
    }
    const owner = res.locals.owner;
    const previous = current(owner);
    const conflict = () => res.status(409).type("text").send("Your profile changed. Reload the profile before saving again.");
    if (input.revision !== String(previous.revision)) return conflict();
    const raw = applyEdits(previous.raw, input);
    const confirmed = input.intent === "confirm";
    const errors = validate(raw, confirmed);
    if (input.noExperience && raw.experience?.trim()) {
      errors.experience = "Clear your work experience before selecting no experience.";
    }
    if (Object.keys(errors).length) {
      return res.status(422).send(profilePage({ ...previous, raw }, errors));
    }
    const changed = !isDeepStrictEqual(raw, previous.raw) || (confirmed && !previous.confirmed);
    if (changed && !store.append(owner, previous.revision, raw, confirmed)) return conflict();
    res.redirect(303, input.intent === "later" ? "/account" : "/profile");
  }
  return { read, save };
}
