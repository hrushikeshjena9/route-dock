import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length", "accept-encoding", "expect", "te", "trailer", "proxy-authorization", "proxy-authenticate"]);

/** Passes /api to the server at run time, so one built image works in every installation. */
async function forward(req: NextRequest) {
  const base = process.env["ROUTEDOCK_SERVER_URL"] ?? "http://127.0.0.1:4100";
  const headers = new Headers([...req.headers].filter(([k]) => !HOP.has(k)));
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  try {
    const res = await fetch(`${base}${req.nextUrl.pathname}${req.nextUrl.search}`, {
      method: req.method, headers, redirect: "manual", signal: req.signal, cache: "no-store", ...(hasBody && req.body ? { body: req.body, duplex: "half" } : {}),
    } as RequestInit);
    const out = new Headers([...res.headers].filter(([k]) => !HOP.has(k) && k !== "content-encoding" && k !== "set-cookie"));
    for (const c of res.headers.getSetCookie()) out.append("set-cookie", c);
    return new Response(res.body, { status: res.status, headers: out });
  } catch {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    return Response.json({ error: { code: "server_unreachable", message: "The RouteDock server is not answering. Check that it is running." } }, { status: 502 });
  }
}
export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
