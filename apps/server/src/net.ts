import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import type { CatalogFetch } from "@routedock/providers";

export class BlockedAddressError extends Error {}

const always = new BlockList(); // Never reachable, whatever the settings say.
always.addSubnet("169.254.0.0", 16, "ipv4");
always.addAddress("100.100.100.200", "ipv4");
always.addSubnet("0.0.0.0", 8, "ipv4");
always.addSubnet("224.0.0.0", 3, "ipv4");
always.addSubnet("fe80::", 10, "ipv6");
always.addAddress("fd00:ec2::254", "ipv6");
always.addAddress("::", "ipv6");
always.addSubnet("ff00::", 8, "ipv6");

const internal = new BlockList(); // Reachable only when an administrator listed the host.
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["127.0.0.0", 8], ["100.64.0.0", 10], ["192.0.0.0", 24], ["198.18.0.0", 15]] as const) internal.addSubnet(net, bits, "ipv4");
internal.addAddress("::1", "ipv6");
internal.addSubnet("fc00::", 7, "ipv6");

function unmap(ip: string): string {
  const m = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(ip);
  if (!m) return ip;
  if (m[1]) return m[1];
  const a = parseInt(m[2] ?? "0", 16), b = parseInt(m[3] ?? "0", 16);
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}
export function classify(address: string): "always_blocked" | "private" | "public" {
  const ip = unmap(address);
  const family = isIP(ip) === 6 ? "ipv6" : "ipv4";
  if (always.check(ip, family)) return "always_blocked";
  return internal.check(ip, family) ? "private" : "public";
}

/** Resolves a user-supplied address once and returns the exact IP to connect to. */
export async function resolveUserUrl(raw: string, allowed: string[], lookup = dnsLookup): Promise<{ url: URL; address: string; family: 4 | 6 }> {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedAddressError("Only http and https addresses are allowed.");
  if (url.username || url.password) throw new BlockedAddressError("The address must not contain a user name or password.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  const listed = allowed.includes(`${host}:${port}`) || allowed.includes(host);
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  if (!found.length) throw new BlockedAddressError(`"${host}" could not be found.`);
  for (const f of found) {
    const kind = classify(f.address);
    if (kind === "always_blocked") throw new BlockedAddressError("This address is never allowed.");
    if (kind === "private" && !listed) {
      throw new BlockedAddressError(`"${host}:${port}" is a private address. An administrator can allow it by adding it to ROUTEDOCK_ALLOWED_PRIVATE_HOSTS.`);
    }
  }
  // Prefer IPv4: local servers such as Ollama often listen on 127.0.0.1 only.
  const pick = found.find((f) => f.family === 4) ?? (found[0] as { address: string; family: number });
  return { url, address: pick.address, family: pick.family === 6 ? 6 : 4 };
}

export type HttpResponse = Awaited<ReturnType<typeof undiciFetch>>;
export interface HttpRequest { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal; headersTimeoutMs?: number }

export class HttpClient {
  private readonly agent = new Agent({ headersTimeout: 600_000, bodyTimeout: 600_000, connect: { timeout: 10_000 } });
  constructor(private readonly allowedPrivate: string[]) {}

  /** For addresses fixed in code or set by the operator. */
  trusted(url: string, r: HttpRequest = {}): Promise<HttpResponse> { return this.send(url, r, this.agent); }

  /** For addresses typed by a user. The connection goes to the address that was checked. */
  async untrusted(url: string, r: HttpRequest = {}): Promise<HttpResponse> {
    const target = await resolveUserUrl(url, this.allowedPrivate);
    const agent = new Agent({
      headersTimeout: 600_000, bodyTimeout: 600_000,
      connect: {
        timeout: 10_000,
        lookup: (_host, options, cb) => {
          if ((options as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: target.address, family: target.family }]);
          else (cb as (e: null, a: string, f: number) => void)(null, target.address, target.family);
        },
      },
    });
    try {
      const res = await this.send(url, r, agent);
      void agent.close().catch(() => undefined); // Finishes once the response body has been read.
      return res;
    } catch (e) {
      void agent.destroy().catch(() => undefined);
      throw e;
    }
  }

  private send(url: string, r: HttpRequest, dispatcher: Agent): Promise<HttpResponse> {
    return undiciFetch(url, {
      method: r.method ?? "GET", headers: { "user-agent": "RouteDock", ...r.headers }, redirect: "manual", dispatcher,
      ...(r.body === undefined ? {} : { body: r.body as string }), ...(r.signal ? { signal: r.signal } : {}),
    });
  }
  /** Ends open requests too. Whoever calls this has already waited for the ones that matter. */
  close() { return this.agent.destroy(); }
}

export async function readLimited(res: HttpResponse, limit: number): Promise<string> {
  if (!res.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const c of res.body as AsyncIterable<Uint8Array>) {
    size += c.length;
    if (size > limit) { await res.body.cancel().catch(() => undefined); throw new Error("The response was too large"); }
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function catalogFetch(http: HttpClient, trusted: boolean, timeoutMs = 60_000): CatalogFetch {
  return async (url, init = {}) => {
    const res = await (trusted ? http.trusted(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }) : http.untrusted(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }));
    const text = await readLimited(res, 40 * 1024 * 1024);
    let json: unknown = null;
    try { json = JSON.parse(text); } catch { /* callers check the status and the shape */ }
    return { status: res.status, headers: res.headers as unknown as Headers, json };
  };
}
