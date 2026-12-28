Object.assign(process.env, { ROUTEDOCK_WEB_PORT: "3199", ROUTEDOCK_SERVER_URL: "http://127.0.0.1:4199" });
await import("../scripts/start-web.mjs");
