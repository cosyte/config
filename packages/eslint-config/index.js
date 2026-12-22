import eslint from "@eslint/js";
import jsdoc from "eslint-plugin-jsdoc";
import prettierConfig from "eslint-config-prettier";
import tseslint from "typescript-eslint";

/** What `jsdoc/require-example` says when a doc comment has no `@example`. */
const MISSING_EXAMPLE = "Missing JSDoc @example declaration.";

/**
 * `jsdoc/require-example` with one more sentence on that message: a tag counts only where it starts
 * its own line, so an `@internal` written after other text on a line exempts nothing, and the
 * plugin's own message gives no hint of it. What the rule reports, where, and its fix are the
 * plugin's.
 *
 * The rule is replaced on the plugin object itself rather than on a copy: ESLint refuses a config
 * that registers two different objects as `jsdoc`, so a copy would break a consumer that also
 * registers the plugin in its own config object.
 */
const requireExample = jsdoc.rules["require-example"];
jsdoc.rules["require-example"] = {
  ...requireExample,
  create(context) {
    const report = (descriptor) =>
      context.report(
        descriptor.message === MISSING_EXAMPLE
          ? {
              ...descriptor,
              message:
                `${MISSING_EXAMPLE} An @internal tag exempts an export only when the tag starts ` +
                "its own line in the doc comment.",
            }
          : descriptor,
      );
    return requireExample.create(Object.create(context, { report: { value: report } }));
  },
};

/**
 * Shared ESLint flat config for `@cosyte/*` packages.
 *
 * ESLint 10 + unified `typescript-eslint` (`recommendedTypeChecked`), hardened with the cosyte
 * guardrails: no `any`, no unjustified casts, JSDoc + `@example` on public exports, no `console.*`
 * in library code. Tests and build scripts relax the JSDoc/console rules.
 *
 * The type-safety guardrails (no `any`, no unjustified casts, exhaustiveness, strict imports) apply
 * to **every** consumer. The documentation-surface guardrails, the JSDoc + `@example` gate and
 * `no-console`, are *library* defaults: a published `@cosyte/*` package owes its callers documented,
 * `console`-free public exports, and so does a product that publishes a typed entry point (the
 * `pathways` engine runs the library defaults). An application with no published API surface to
 * document, which legitimately logs, opts out with `{ library: false }`. Everything else
 * (strictness, type-checking, Prettier interop) is identical.
 *
 * @param {string} tsconfigRootDir - The consumer's package root; pass `import.meta.dirname`.
 * @param {{ ignores?: string[], files?: string[], library?: boolean }} [opts] - Optional extra
 *   `ignores`; a `files` override for which globs the type-checked rules apply to (defaults to
 *   src/test/scripts/configs); and `library` (default `true`): set `false` for an application to
 *   drop the JSDoc/`@example` gate and `no-console`, keeping every type-safety rule.
 * @returns {import("typescript-eslint").ConfigArray} The flat config array.
 * @example
 * // eslint.config.js: a published @cosyte/* library (the default)
 * import cosyte from "@cosyte/eslint-config";
 * export default cosyte(import.meta.dirname);
 * @example
 * // eslint.config.js: an application (no public API to document, may log)
 * import cosyte from "@cosyte/eslint-config";
 * export default cosyte(import.meta.dirname, { library: false });
 */
export default function cosyteConfig(tsconfigRootDir, opts = {}) {
  const files = opts.files ?? ["src/**/*.ts", "test/**/*.ts", "scripts/**/*.ts", "*.config.ts"];
  const library = opts.library ?? true;

  return tseslint.config(
    {
      ignores: [
        "dist/**",
        "coverage/**",
        "node_modules/**",
        "*.config.js",
        ...(opts.ignores ?? []),
      ],
    },
    {
      files,
      extends: [eslint.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
      languageOptions: {
        parserOptions: {
          projectService: true,
          tsconfigRootDir,
        },
      },
      plugins: { jsdoc },
      rules: {
        // --- No any, no unjustified casts ---
        "@typescript-eslint/no-explicit-any": "error",
        "@typescript-eslint/consistent-type-assertions": [
          "error",
          { assertionStyle: "as", objectLiteralTypeAssertions: "never" },
        ],
        "@typescript-eslint/no-non-null-assertion": "error",

        // --- Strictness ---
        "@typescript-eslint/no-unused-vars": [
          "error",
          { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
        ],
        "@typescript-eslint/consistent-type-imports": [
          "error",
          { prefer: "type-imports", fixStyle: "inline-type-imports" },
        ],
        "@typescript-eslint/switch-exhaustiveness-check": "error",

        // --- General safety ---
        eqeqeq: ["error", "always"],
        "no-var": "error",
        "prefer-const": "error",

        // Byte-protocol parsers legitimately match control characters in regexes
        // (HL7/MLLP/X12 delimiters: VT \x0b, FS \x1c, CR \x0d, …). This rule is noise here.
        "no-control-regex": "off",
      },
      settings: {
        jsdoc: { mode: "typescript" },
      },
    },

    // --- Library-only documentation-surface gates ---
    // A published @cosyte/* package owes its callers documented, console-free public exports.
    // Applications opt out with `{ library: false }` (they have no published API and may log).
    ...(library
      ? [
          {
            files,
            rules: {
              // --- No console in library code ---
              "no-console": "error",

              // --- JSDoc + @example on public exports ---
              "jsdoc/require-jsdoc": [
                "error",
                {
                  publicOnly: true,
                  require: {
                    ArrowFunctionExpression: true,
                    ClassDeclaration: true,
                    ClassExpression: true,
                    FunctionDeclaration: true,
                    FunctionExpression: true,
                    MethodDefinition: true,
                  },
                  contexts: [
                    "ExportNamedDeclaration > VariableDeclaration",
                    "ExportNamedDeclaration > TSTypeAliasDeclaration",
                    "ExportNamedDeclaration > TSInterfaceDeclaration",
                    "ExportNamedDeclaration > TSEnumDeclaration",
                  ],
                },
              ],
              "jsdoc/require-example": [
                "error",
                {
                  // Only contexts that can report: `ExportNamedDeclaration > VariableDeclaration`
                  // never did (the rule finds no doc comment on a declaration whose comment sits
                  // before `export`). An exported constant that holds an arrow function or a
                  // function expression is a function, so it is selected on the export itself,
                  // where its comment sits; a constant holding a value owes no `@example`.
                  // test/eslint-example-contexts.test.ts holds every context here to reporting on
                  // its own.
                  contexts: [
                    "ExportNamedDeclaration > FunctionDeclaration",
                    "ExportNamedDeclaration > ClassDeclaration",
                    "ExportNamedDeclaration[declaration.declarations.0.init.type=/^(?:Arrow)?FunctionExpression$/]",
                  ],
                  exemptedBy: ["internal", "private"],
                },
              ],
              "jsdoc/check-tag-names": [
                "error",
                {
                  definedTags: [
                    "internal",
                    "remarks",
                    "packageDocumentation",
                    "module",
                    "typeParam",
                  ],
                },
              ],
            },
          },

          // Tests + build scripts don't need JSDoc/@example.
          {
            files: ["test/**/*.ts", "scripts/**/*.ts"],
            rules: {
              "jsdoc/require-jsdoc": "off",
              "jsdoc/require-example": "off",
            },
          },

          // Build scripts may log.
          {
            files: ["scripts/**/*.ts"],
            rules: {
              "no-console": "off",
            },
          },
        ]
      : []),

    // eslint-config-prettier MUST be last: turns off formatting-conflicting rules.
    prettierConfig,
  );
}
