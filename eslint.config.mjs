import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", ".opencode/runtime/**", ".opencode/node_modules/**"] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
];
