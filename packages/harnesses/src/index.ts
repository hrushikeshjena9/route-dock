import type { GenerateDto } from "@routedock/contracts";
import { checkCompatibility, prepare } from "./check";
import * as coding from "./coding";
import * as frameworks from "./frameworks";
import type { HarnessAdapter, HarnessInput } from "./types";

export const HARNESSES: readonly HarnessAdapter[] = [
  coding.claudeCode, coding.codex, coding.opencode, coding.zed, coding.cline, coding.aider, coding.grokTui, coding.grokDesktop, coding.continueDev, coding.devinDesktop, coding.rooCode,
  frameworks.langchain, frameworks.llamaindex, frameworks.crewai, frameworks.vercelAi, frameworks.litellm, frameworks.agentFramework, frameworks.autogen,
];
export const harnessById = (id: string) => HARNESSES.find((h) => h.manifest.id === id);

/** A blocked combination gets its reasons and no configuration. */
export function generateSetup(adapter: HarnessAdapter, input: HarnessInput): GenerateDto {
  const compatibility = checkCompatibility(adapter, input);
  if (!compatibility.ok || !compatibility.format || !adapter.generate) return { compatibility, setup: null };
  return { compatibility, setup: adapter.generate(prepare(input, compatibility.format)) };
}
export { checkCompatibility };
export type { HarnessAdapter, HarnessInput, HarnessManifest } from "./types";
