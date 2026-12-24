import type { RequestHandler } from "express";

export const localRequest: RequestHandler = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const host = req.headers.host;
  const port = req.socket.localPort;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return res.sendStatus(403);
  }
  if (req.method === "POST") {
    if (req.headers.origin !== `http://${host}`) return res.sendStatus(403);
    if (req.path !== "/resumes" && !req.is("application/x-www-form-urlencoded")) return res.sendStatus(415);
  }
  next();
};
