import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const welcome = readFileSync(new URL("./welcome.html", import.meta.url), "utf8");

export default function handleRequest(request: IncomingMessage, response: ServerResponse) {
  const path = request.url?.split("?", 1)[0];

  if (path !== "/" && path !== "/health") {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  } else if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end();
  } else if (path === "/health") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ status: "ok" }));
  } else {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(welcome);
  }
}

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
