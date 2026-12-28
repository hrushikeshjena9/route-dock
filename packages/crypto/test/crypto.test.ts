import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createApiKey, EXAMPLE_MASTER_KEY, isWellFormedApiKey, lastFour, redact, safeEqual, Vault } from "../src";

const key = () => randomBytes(32).toString("base64");
const flip = (u: Uint8Array) => { const c = new Uint8Array(u); c[0] = (c[0] ?? 0) ^ 1; return c; };

describe("vault", () => {
  const vault = new Vault(key());
  const sealed = vault.seal("credential", "sk-secret-value", "row1:openai");
  it("opens what it sealed", () => expect(vault.open("credential", sealed, "row1:openai")).toBe("sk-secret-value"));
  it("never contains the plain text", () => expect(Buffer.from(sealed.ciphertext).toString("latin1")).not.toContain("secret"));
  it.each(["ciphertext", "nonce", "authTag"] as const)("refuses a changed %s", (f) => expect(() => vault.open("credential", { ...sealed, [f]: flip(sealed[f]) }, "row1:openai")).toThrow());
  it("refuses a shortened tag", () => expect(() => vault.open("credential", { ...sealed, authTag: sealed.authTag.slice(0, 4) }, "row1:openai")).toThrow());
  it("refuses a value moved to another row, provider or purpose", () => {
    expect(() => vault.open("credential", sealed, "row2:openai")).toThrow();
    expect(() => vault.open("credential", sealed, "row1:groq")).toThrow();
    expect(() => vault.open("reasoning-state", sealed, "row1:openai")).toThrow();
  });
  it("uses a new nonce each time", () => expect(vault.seal("credential", "x", "c").nonce).not.toEqual(vault.seal("credential", "x", "c").nonce));
  it("reads old records during rotation, and only then", () => {
    const a = key(), b = key();
    const old = new Vault(a).seal("credential", "v", "c");
    expect(new Vault(b, a).open("credential", old, "c")).toBe("v");
    expect(() => new Vault(b).open("credential", old, "c")).toThrow(/not available/);
    expect(new Vault(b, a).apiKeyDigests("k")[1]).toBe(new Vault(a).apiKeyDigests("k")[0]);
  });
  it("refuses the example key and short keys", () => {
    expect(() => new Vault(EXAMPLE_MASTER_KEY)).toThrow(/example/);
    expect(() => new Vault("c2hvcnQ=")).toThrow(/32/);
  });
});

describe("API keys", () => {
  it("are well formed, unique and fail on any typo", () => {
    const { secret, prefix } = createApiKey();
    expect(secret).toMatch(/^rdk_[0-9A-Za-z]{43}_[0-9A-Za-z]{6}$/);
    expect(secret.startsWith(prefix)).toBe(true);
    expect(isWellFormedApiKey(secret.replace(/^rdk_/, "mdk_"))).toBe(true); // Created before the rename
    expect(isWellFormedApiKey(secret)).toBe(true);
    const other = secret[10] === "a" ? "b" : "a";
    expect(isWellFormedApiKey(secret.slice(0, 10) + other + secret.slice(11))).toBe(false);
    expect(isWellFormedApiKey("sk-something")).toBe(false);
    expect(new Set(Array.from({ length: 200 }, () => createApiKey().secret)).size).toBe(200);
  });
});

describe("redaction", () => {
  it.each(["sk-ant-api03-abcdefghijklmnop", "sk-proj-abcdefghijklmnopqrst", "AIzaSyA1234567890abcdefghijklmnopqrstu", "gsk_abcdefghijklmnopqrstuvwxyz", "Bearer abcdefghijklmnop", createApiKey().secret])("removes %s", (s) => {
    expect(redact(`bad key: ${s}!`)).not.toContain(s.replace("Bearer ", ""));
  });
  it("removes the exact credential, whatever its format", () => expect(redact("key odd-format-key is wrong", ["odd-format-key"])).toBe("key [redacted] is wrong"));
  it("shows the last four characters only of long keys", () => { expect(lastFour("short")).toBeNull(); expect(lastFour("sk-1234567890abcd")).toBe("abcd"); });
  it("compares safely", () => { expect(safeEqual("a", "a")).toBe(true); expect(safeEqual("a", "bb")).toBe(false); });
});
