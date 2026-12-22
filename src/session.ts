import type { NextFunction, Request, Response } from "express";
import session, { type SessionOptions } from "express-session";

declare module "express-session" {
  interface SessionData {
    identity?: { owner: string; expiresAt: number };
  }
}

const cookieName = "scholarcamp.sid";
const lifetime = 30 * 60 * 1000;

// Allow only known protected destinations, never a caller-supplied host.
export function destination(value: unknown) {
  if (value === "/scholarships" || value === "/offers" || value === "/placement/track") return value;
  if (value === "/study" || value === "/placement" || value === "/interviews" || value === "/progress") return value;
  if (value === "/social/java" || value === "/social/analyst" || value === "/network") return value;
  if (value === "/account/assessed" || value === "/account/deadlines" || value === "/account/applications") return value;
  if (value === "/profile" || value === "/resumes" || value === "/resumes/editor" ||
    value === "/jobs" || value === "/jobs/discover" || value === "/jobs/applications") return value;
  return typeof value === "string" && /^\/account(?:\?record=[a-z0-9-]{1,40})?$/.test(value)
    ? value : "/account";
}

export function sessions(config: Required<Pick<SessionOptions, "secret" | "store">>, now: () => number) {
  const cookie = { httpOnly: true, sameSite: "strict", path: "/" } as const;
  const middleware = session({
    ...config, name: cookieName, resave: false, saveUninitialized: false,
    cookie: { ...cookie, maxAge: lifetime },
  });

  function start(req: Request, owner: string, done: NextFunction) {
    req.session.regenerate((error) => {
      if (error) return done(error);
      req.session.identity = { owner, expiresAt: now() + lifetime };
      req.session.save(done);
    });
  }

  function end(req: Request, res: Response, next: NextFunction) {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie(cookieName, cookie).redirect(303, "/");
    });
  }

  function requireOwner(req: Request, res: Response, next: NextFunction) {
    const identity = req.session?.identity;
    if (identity && identity.expiresAt > now()) {
      res.locals.owner = identity.owner;
      return next();
    }
    const reject = () => {
      res.clearCookie(cookieName, cookie);
      if (req.method === "POST") return res.sendStatus(401);
      res.redirect(303, "/sign-in?" + new URLSearchParams({ returnTo: destination(req.originalUrl) }));
    };
    if (!identity) return reject();
    req.session.destroy((error) => error ? next(error) : reject());
  }

  return { middleware, start, end, requireOwner };
}
