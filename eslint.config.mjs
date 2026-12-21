import js from "@eslint/js";
import tseslint from "typescript-eslint";

const coreRestrictedPaths = [
  {
    name: "react",
    message: "Pure core boundary violation: packages/core and converters-local must never import React."
  },
  {
    name: "react-dom",
    message: "Pure core boundary violation: packages/core and converters-local must never import react-dom."
  },
  {
    name: "cytoscape",
    message: "Pure core boundary violation: graph rendering belongs in packages/ui-workbench."
  },
  {
    name: "zustand",
    message: "Pure core boundary violation: UI state belongs in apps/* or packages/ui-workbench."
  },
  {
    name: "@denotia/ui-workbench",
    message: "Pure core boundary violation: core packages cannot depend on ui-workbench."
  }
];

const coreRestrictedPatterns = [
  {
    group: ["**/ui-workbench/**", "**/apps/**"],
    message: "Pure core boundary violation: core packages cannot import from UI packages or apps."
  }
];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/playwright-report/**",
      "**/test-results/**",
      "**/.tmp-scale-fixture/**",
      "**/compiled-validators.*",
      "scripts/*.mjs"
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { "argsIgnorePattern": "^_", "varsIgnorePattern": "^_" }
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { "prefer": "type-imports" }
      ]
    }
  },
  {
    files: ["packages/core/**/*.ts", "packages/converters-local/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: coreRestrictedPaths,
          patterns: coreRestrictedPatterns
        }
      ],
      "no-restricted-globals": [
        "error",
        {
          "name": "window",
          "message": "packages/core must run identically in Node, CLI, and Web Workers without DOM globals."
        },
        {
          "name": "document",
          "message": "packages/core must run identically in Node, CLI, and Web Workers without DOM globals."
        }
      ]
    }
  },
  {
    files: ["packages/core/src/*.ts", "packages/converters-local/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: coreRestrictedPaths,
          patterns: [
            ...coreRestrictedPatterns,
            {
              group: ["node:*"],
              message: "Browser/Worker portability rule: non-CLI core modules must not import Node-only built-ins (node:*)."
            }
          ]
        }
      ]
    }
  },
  {
    files: ["packages/ui-workbench/**/*.tsx", "apps/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          "selector": "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          "message": "Security violation (spec/03-architecture.md): never render untrusted YAML/ontology strings with dangerouslySetInnerHTML."
        }
      ]
    }
  }
);
