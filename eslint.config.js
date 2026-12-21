import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/",
      "**/dist/",
      "schema/src/generated.ts",
      "fixtures/",
      ".worktrees/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
