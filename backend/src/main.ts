import { createApp } from "./app";
import { getServerPort } from "./config";
import { closePool } from "./db";

const port = getServerPort();
const app = createApp();

const server = app.listen(port, "0.0.0.0", () => {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: "crestpos-backend",
      level: "info",
      event: "server_started",
      port,
    })
  );
});

async function shutdown(signal: string) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: "crestpos-backend",
      level: "info",
      event: "server_stopping",
      signal,
    })
  );
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
