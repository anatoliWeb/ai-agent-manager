import js from "@eslint/js";
import globals from "globals";

export default [
  {
    ignores: [
      "node_modules/**",
      ".opencode/runtime/**",
      ".opencode/node_modules/**",
      "scripts/ai/web/public/vendor/**",
    ],
  },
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
  {
    files: ["scripts/ai/web/public/**/*.js"],
    languageOptions: {
      globals: { ...globals.browser, Chart: "readonly" },
    },
  },
];
