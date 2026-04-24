import http from "node:http";
import { routeRequest } from "./routes/index.js";

const PORT = Number(process.env.PORT ?? 3000);

const server = http.createServer((req, res) => {
  Promise.resolve(routeRequest(req, res)).catch(() => {
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" });
    }
    res.end(JSON.stringify({ error: "internal_server_error" }));
  });
});

if (process.env.NODE_ENV !== "test") {
  server.listen(PORT, () => {
    // Keep startup log terse for CI/heartbeat command output.
    console.log(`asialink-remittance-backend listening on :${PORT}`);
  });
}

export { server };
