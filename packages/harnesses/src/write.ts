import { stringify as tomlStringify } from "smol-toml";
import { stringify as yamlStringify } from "yaml";
import type { Platform } from "@routedock/contracts";
import type { GeneratedFile, ReadyInput, SetupStep } from "./types";

/** Display text can come from a provider's catalog, so control characters are removed before use. */
export const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim();

export const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
export const toYaml = (v: unknown) => yamlStringify(v, { lineWidth: 0 });
export const toToml = (v: Record<string, unknown>) => `${tomlStringify(v).trim()}\n`;
/** A JSON string is also a valid Python and TypeScript string literal. */
export const literal = (s: string) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
export const pyLiteral = (s: string) => {
  let out = "";
  for (const ch of JSON.stringify(s)) {
    const cp = ch.codePointAt(0) as number;
    out += cp < 0x7f ? ch : cp > 0xffff ? `\\U${cp.toString(16).padStart(8, "0")}` : `\\u${cp.toString(16).padStart(4, "0")}`;
  }
  return out;
};
export const pyBool = (b: boolean) => (b ? "True" : "False");

export const shellQuote = (s: string) => (/^[A-Za-z0-9_./:@%+=-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);
export const powershellQuote = (s: string) => (/^[A-Za-z0-9_./:-]+$/.test(s) ? s : `'${s.replace(/['‘’‚‛]/g, "$&$&")}'`);
export const quoteFor = (p: Platform) => (p === "windows" ? powershellQuote : shellQuote);

export function file(f: Pick<GeneratedFile, "path" | "language" | "content"> & Partial<GeneratedFile>): GeneratedFile {
  const mode = f.mode ?? "create";
  return {
    path: f.path, language: f.language, content: f.content, mode,
    // A file that must be merged is not offered as a download, because saving it would replace the user's settings.
    downloadable: f.downloadable ?? mode === "create",
    filename: f.filename ?? (f.path.split(/[\\/]/).at(-1) as string), commitWarning: f.commitWarning ?? false,
  };
}

/** Asks for the key instead of showing a command that contains it, so it stays out of shell history. */
export function setKeyStep(i: ReadyInput, variable = i.keyVariable): SetupStep {
  const whose = i.mode === "gateway" ? "your RouteDock API key" : i.model.providerId === "ollama" ? "any text, because Ollama ignores the key" : `your own ${i.model.providerName} API key`;
  return {
    title: `Set ${variable}`,
    body: `Run this in the terminal you will use, then paste ${whose} when asked. The key is not saved in your shell history. It lasts until you close the terminal; for permanent use, add it to your shell profile or a secret manager.`,
    command: i.platform === "windows" ? `$env:${variable} = Read-Host "Paste the key"` : `read -rs ${variable} && export ${variable}`,
  };
}
export const mergeStep = (path: string, what: string): SetupStep => ({
  title: `Add it to ${path}`,
  body: `Open the file, or create it if it does not exist. If it already has content, add ${what} to it. Do not replace the whole file. RouteDock never changes files on your computer.`,
});
export const everywhere = (path: string): Record<Platform, string> => ({ macos: path, linux: path, windows: path });
export const home = (path: string): Record<Platform, string> => ({ macos: `~/${path}`, linux: `~/${path}`, windows: `%USERPROFILE%\\${path.replaceAll("/", "\\")}` });
export const has = (i: { model: ReadyInput["model"] }, c: keyof ReadyInput["model"]["capabilities"]) => i.model.capabilities[c] === "supported";
export const context = (i: ReadyInput) => i.model.contextWindow;
export const envList = (i: ReadyInput, variable = i.keyVariable) => [{ name: variable, purpose: i.mode === "gateway" ? "Your RouteDock API key" : `Your own ${i.model.providerName} API key` }];
