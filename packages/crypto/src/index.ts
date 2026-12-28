import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/** The value printed in .env.example. The server refuses to start with it. */
export const EXAMPLE_MASTER_KEY = "replace-this-with-the-output-of-npm-run-setup";

export type KeyPurpose = "credential" | "reasoning-state" | "api-key-digest" | "session" | "lookup";

export interface Sealed { ciphertext: Uint8Array<ArrayBuffer>; nonce: Uint8Array<ArrayBuffer>; authTag: Uint8Array<ArrayBuffer>; keyVersion: string }

const bytes = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

function readRoot(value: string, name: string): Buffer {
  if (value === EXAMPLE_MASTER_KEY) throw new Error(`${name} still has the example value. Run "npm run setup" to create a real one.`);
  const buf = /^[0-9a-f]{64,}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (buf.length < 32) throw new Error(`${name} must be at least 32 random bytes, written as hex or base64.`);
  return buf;
}

/** Part of every stored secret since the first version, when the project had another name. Changing it would make saved keys unreadable. */
const LABEL = "modeldock";

class Root {
  readonly version: string;
  private cache = new Map<KeyPurpose, Buffer>();
  constructor(private readonly root: Buffer) {
    this.version = createHmac("sha256", root).update(`${LABEL}:key-version`).digest("hex").slice(0, 12);
  }
  derive(purpose: KeyPurpose): Buffer {
    let k = this.cache.get(purpose);
    if (!k) {
      k = Buffer.from(hkdfSync("sha256", this.root, Buffer.alloc(0), `${LABEL}:${purpose}:v1`, 32));
      this.cache.set(purpose, k);
    }
    return k;
  }
}

export class Vault {
  private readonly current: Root;
  private readonly roots: Root[];
  constructor(masterKey: string, previous?: string) {
    this.current = new Root(readRoot(masterKey, "ROUTEDOCK_MASTER_KEY"));
    this.roots = [this.current, ...(previous ? [new Root(readRoot(previous, "ROUTEDOCK_MASTER_KEY_PREVIOUS"))] : [])];
  }
  get keyVersion() { return this.current.version; }

  /** `context` is authenticated but not stored, so a record copied elsewhere cannot be opened. */
  seal(purpose: "credential" | "reasoning-state", plaintext: string, context: string): Sealed {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.current.derive(purpose), nonce);
    cipher.setAAD(Buffer.from(`${purpose}:v1:${context}`));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return { ciphertext: bytes(ciphertext), nonce: bytes(nonce), authTag: bytes(cipher.getAuthTag()), keyVersion: this.current.version };
  }
  open(purpose: "credential" | "reasoning-state", s: Omit<Sealed, "keyVersion"> & { keyVersion: string }, context: string): string {
    const root = this.roots.find((r) => r.version === s.keyVersion);
    if (!root) throw new Error("This record was encrypted with a master key that is not available.");
    if (s.authTag.length !== 16) throw new Error("Invalid authentication tag");
    const d = createDecipheriv("aes-256-gcm", root.derive(purpose), s.nonce, { authTagLength: 16 });
    d.setAAD(Buffer.from(`${purpose}:v1:${context}`));
    d.setAuthTag(s.authTag);
    return Buffer.concat([d.update(s.ciphertext), d.final()]).toString("utf8");
  }
  /** Digests under every available key, current one first, so keys survive a rotation. */
  apiKeyDigests(secret: string): string[] {
    return this.roots.map((r) => createHmac("sha256", r.derive("api-key-digest")).update(secret).digest("hex"));
  }
  /** Keyed hash for looking up a value without storing it. */
  lookupHash(value: string): string {
    return createHmac("sha256", this.current.derive("lookup")).update(value).digest("hex");
  }
  sessionSecret(): string { return this.current.derive("session").toString("base64url"); }
}

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function base62(buf: Uint8Array, length: number): string {
  let n = BigInt(`0x${Buffer.from(buf).toString("hex")}`);
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 62n)] + out; n /= 62n; }
  return out.padStart(length, "0");
}
function crc32(s: string): number {
  let c = 0xffffffff;
  for (const b of Buffer.from(s)) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
const checksum = (body: string) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(crc32(body));
  return base62(b, 6);
};

// Keys created before the project was renamed start with mdk_ and stay valid.
export const API_KEY_PATTERN = /(?:rdk|mdk)_[0-9A-Za-z]{43}_[0-9A-Za-z]{6}/;
export function createApiKey(): { secret: string; prefix: string } {
  const body = base62(randomBytes(32), 43);
  return { secret: `rdk_${body}_${checksum(body)}`, prefix: `rdk_${body.slice(0, 6)}` };
}
/** Rejects typos and other providers' keys before any database query. */
export function isWellFormedApiKey(s: string): boolean {
  const m = /^(?:rdk|mdk)_([0-9A-Za-z]{43})_([0-9A-Za-z]{6})$/.exec(s);
  return !!m && checksum(m[1] ?? "") === m[2];
}

export const createToken = () => randomBytes(32).toString("base64url");
export function safeEqual(a: string, b: string): boolean {
  const x = createHmac("sha256", "compare").update(a).digest(), y = createHmac("sha256", "compare").update(b).digest();
  return timingSafeEqual(x, y);
}
export const lastFour = (secret: string): string | null => (secret.length >= 12 ? secret.slice(-4) : null);

const SECRET_PATTERNS: RegExp[] = [
  new RegExp(API_KEY_PATTERN.source, "g"),
  /\bsk-[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic, DeepSeek, OpenRouter
  /\bAIza[0-9A-Za-z_-]{30,}/g, /\bAQ\.[0-9A-Za-z_-]{20,}/g, // Google
  /\bgsk_[0-9A-Za-z]{20,}/g, // Groq
  /\bxai-[0-9A-Za-z]{20,}/g,
  /\bcsk-[0-9A-Za-z]{20,}/g, // Cerebras
  /\bfw_[0-9A-Za-z]{16,}/g, // Fireworks
  /\btgp_v1_[0-9A-Za-z_-]{16,}/g, // Together
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
];
/** Removes anything that looks like a key. `exact` covers keys whose format is not recognised. */
export function redact(text: string, exact: (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of exact) if (s && s.length >= 6) out = out.replaceAll(s, "[redacted]");
  for (const p of SECRET_PATTERNS) out = out.replace(p, "[redacted]");
  return out;
}
