import { loadConfig } from "./config";
import { buildServer } from "./server";

try {
  const config = loadConfig(process.env);
  const server = await buildServer(config);
  await server.app.listen({ host: config.ROUTEDOCK_HOST, port: config.ROUTEDOCK_PORT });
  if (config.ROUTEDOCK_ROLE === "all" || config.ROUTEDOCK_ROLE === "api") await server.setup.announce();
  if (config.ROUTEDOCK_ROLE === "all" || config.ROUTEDOCK_ROLE === "worker") server.worker.start();
  let closing = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (closing) process.exit(1);
      closing = true;
      void server.close().then(() => process.exit(0));
    });
  }
} catch (e) {
  const message = e instanceof Error ? e.message : String(e);
  if (/Can't reach database server|ECONNREFUSED/.test(message)) console.error("RouteDock cannot reach its database, so it did not start.\n\nIf you use the database in this folder, start RouteDock with: routedock start\nOtherwise check that PostgreSQL is running and that DATABASE_URL in .env is correct.");
  else if (message.includes("does not exist") || message.includes("P2021")) console.error(`${message}\n\nThe database has no tables yet. Start RouteDock with: routedock start`);
  else console.error(message);
  process.exit(1);
}
