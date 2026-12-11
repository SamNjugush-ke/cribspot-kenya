// ESLint flat config (W1-3, T-004): typescript-eslint "recommended".
// Rules the existing code already violates are downgraded to "warn" so the
// baseline is green; their warning counts are recorded in CLAUDE.md ยง8.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "uploads/**", "coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts", "test/**/*.ts", "vitest.config.ts", "prisma.config.ts", "prisma/**/*.ts"],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: "module",
    },
    rules: {
      // Baseline downgrades (existing code violates these; counts in CLAUDE.md ง8).
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": "warn",
      "no-empty": "warn",
      "no-useless-escape": "warn",
      "@typescript-eslint/no-unused-expressions": "warn",
      "@typescript-eslint/no-namespace": "warn",
    },
  }
);
