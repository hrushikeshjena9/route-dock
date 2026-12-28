import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { RateLimiter } from "../../src/gateway/limits";
import { UsageObserver } from "../../src/gateway/observe";
import { classify, HttpClient, resolveUserUrl } from "../../src/net";

const dns = (...ips: string[]) => (async () => ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))) as never;

describe("addresses typed by users", () => {
  it.each(["http://169.254.169.254/latest", "http://[fd00:ec2::254]/", "http://[::ffff:169.254.169.254]/", "http://[::ffff:a9fe:a9fe]/", "http://0.0.0.0/", "http://100.100.100.200/"])("%s is always blocked, even when listed", async (u) => {
    await expect(resolveUserUrl(u, [new URL(u).hostname.replace(/^\[|\]$/g, "")])).rejects.toThrow(/never allowed/);
  });
  it.each(["http://127.0.0.1:11434", "http://10.1.2.3", "http://192.168.1.1", "http://[::1]:11434", "http://172.20.0.1", "http://100.64.0.1", "http://2130706433", "http://0x7f.1"])("%s needs an administrator", async (u) => {
    await expect(resolveUserUrl(u, [])).rejects.toThrow(/ROUTEDOCK_ALLOWED_PRIVATE_HOSTS/);
  });
  it("a public name that resolves to a private or metadata address is blocked", async () => {
    await expect(resolveUserUrl("http://evil.example", [], dns("93.184.215.14", "10.0.0.1"))).rejects.toThrow(/private/);
    await expect(resolveUserUrl("http://evil.example", ["evil.example"], dns("169.254.169.254"))).rejects.toThrow(/never/);
  });
  it("returns the checked address, so a second lookup cannot change it", async () => {
    expect(await resolveUserUrl("https://good.example/x", [], dns("93.184.215.14"))).toMatchObject({ address: "93.184.215.14", family: 4 });
  });
  it("allows a listed host and port only", async () => {
    await expect(resolveUserUrl("http://localhost:11434", ["localhost:11434"], dns("::1", "127.0.0.1"))).resolves.toMatchObject({ address: "127.0.0.1" });
    await expect(resolveUserUrl("http://localhost:5432", ["localhost:11434"], dns("127.0.0.1"))).rejects.toThrow(/private/);
  });
  it.each(["file:///etc/passwd", "ftp://a.b", "http://user:pw@a.b"])("refuses %s", async (u) => { await expect(resolveUserUrl(u, [], dns("1.1.1.1"))).rejects.toThrow(); });
  it("classifies public addresses", () => { expect(classify("1.1.1.1")).toBe("public"); expect(classify("2606:4700::1111")).toBe("public"); });
});

describe("configuration", () => {
  it("names every missing variable and never prints a value", () => {
    expect(() => loadConfig({ DATABASE_URL: "mysql://user:hunter2@x" })).toThrow(/DATABASE_URL[^]*ROUTEDOCK_MASTER_KEY: is not set/);
    try { loadConfig({ DATABASE_URL: "mysql://user:hunter2@x" }); } catch (e) { expect((e as Error).message).not.toContain("hunter2"); }
  });
  it("refuses a gateway address that ends in /v1", () => {
    expect(() => loadConfig({ DATABASE_URL: "postgresql://x", ROUTEDOCK_MASTER_KEY: "k", ROUTEDOCK_PUBLIC_URL: "http://a.b", ROUTEDOCK_GATEWAY_URL: "http://a.b/v1/" })).toThrow(/v1/);
  });
});

it("rate limits by sliding minute", () => {
  const l = new RateLimiter();
  expect([l.take("k", 2, 0), l.take("k", 2, 1000), l.take("k", 2, 30_000)]).toEqual([0, 0, 30]);
  expect(l.take("other", 2, 30_000)).toBe(0);
  expect(l.take("k", 2, 60_001)).toBe(0);
});

it("reads usage from pass-through bytes cut anywhere", () => {
  const text = `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 5, cache_read_input_tokens: 10, cache_creation_input_tokens: 1, output_tokens: 1 } } })}\n\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { text: "🌍" } })}\n\ndata: {"type":"message_delta","usage":{"output_tokens":9}}\n\ndata: {"type":"message_stop"}\n\n`;
  const o = new UsageObserver("anthropic", true);
  for (const b of Buffer.from(text)) o.push(Uint8Array.of(b));
  expect(o.usage).toMatchObject({ inputTokens: 16, outputTokens: 9, cachedInputTokens: 10, cacheWriteTokens: 1 });
  expect(o.complete).toBe(true);
});

describe("closing", () => {
  it("does not wait for an answer that never ends", async () => {
    const server = createServer((_req, res) => { res.write("x"); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const client = new HttpClient([]);
    const res = await client.trusted(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    const reading = res.text().then(() => "ended", () => "cut off");
    const t = performance.now();
    await client.close();
    expect(performance.now() - t).toBeLessThan(1000);
    expect(await reading).toBe("cut off");
    server.closeAllConnections();
    server.close();
  });
});
