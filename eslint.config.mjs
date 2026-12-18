import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const vitals = nextVitals.map((config) => {
  if (!config.rules?.["react-hooks/set-state-in-effect"]) return config;
  return {
    ...config,
    rules: {
      ...config.rules,
      "react-hooks/set-state-in-effect": "warn",
    },
  };
});

const typescript = nextTs.map((config) => {
  if (!config.rules?.["@typescript-eslint/no-explicit-any"]) return config;
  return {
    ...config,
    rules: {
      ...config.rules,
      "@typescript-eslint/no-explicit-any": "warn",
    },
  };
});

const eslintConfig = defineConfig([
  ...vitals,
  ...typescript,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "scripts/**",
    "release/**",
    "docs/**",
    "public/monaco/**",
    "crates/**",
    "desktop/server/**",
    "desktop/node_modules/**",
  ]),
  {
    files: ["desktop/**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
]);

export default eslintConfig;
