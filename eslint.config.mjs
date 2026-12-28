import js from "@eslint/js";
import tseslint from "typescript-eslint";

const only = (dir, allowed) => ({
  files: [`${dir}/**/*.{ts,tsx}`], ignores: ["**/test/**"],
  rules: { "no-restricted-imports": ["error", { patterns: [{ regex: `^@routedock/(?!(${allowed.join("|") || "$^"})$)`, message: `Allowed here: ${allowed.join(", ") || "no workspace package"}. See docs/ARCHITECTURE.md.` }] }] },
});
export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/dist/**", "**/.next/**", "packages/db/src/generated/**", "**/next-env.d.ts", "test-results/**", "playwright-report/**", ".data/**"] },
  js.configs.recommended, ...tseslint.configs.recommended,
  { rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }], "no-undef": "off", "@typescript-eslint/consistent-type-imports": "error" } },
  { files: ["**/test/**", "e2e/**"], rules: { "@typescript-eslint/no-explicit-any": "off", "@typescript-eslint/no-non-null-assertion": "off" } },
  only("packages/contracts", []), only("packages/core", ["contracts"]), only("packages/providers", ["core", "contracts"]), only("packages/harnesses", ["contracts"]), only("apps/web", ["contracts"]),
  { files: ["apps/web/**/*.{ts,tsx}"], rules: { "no-restricted-syntax": ["error", { selector: "Literal[value=/(gpt-\\d|claude-(opus|sonnet|haiku|fable)|gemini-\\d|deepseek-(v|r|flash)|llama-\\d|grok-\\d)/i]", message: "Model names come from the catalog API, never from the interface's code." }] } },
);
