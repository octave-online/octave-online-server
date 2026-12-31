"use strict";

const js = require("@eslint/js");
const stylistic = require("@stylistic/eslint-plugin");
const tsPlugin = require("@typescript-eslint/eslint-plugin");
const globals = require("globals");

const clientFiles = ["client/app/**/*.js"];

const typescriptFiles = [
	"front/**/*.ts",
	"test/integration-back/**/*.ts",
	"test/integration-front/**/*.ts",
	"test/support/**/*.ts",
];

module.exports = [
	{
		ignores: [
			"**/node_modules_1/",
			"**/vendor/",
			"**/dist/",
			"**/build/",
			"client/app/fonts/",
			"**/_old/",
			"**/front/",
			"**/front2/",
			"**/*.d.ts",
		],
	},
	{
		linterOptions: {
			reportUnusedDisableDirectives: "off",
		},
	},
	js.configs.recommended,
	{
		rules: {
			"indent": ["error", "tab", { SwitchCase: 1 }],
			"linebreak-style": ["error", "unix"],
			"quotes": ["error", "double"],
			"semi": ["error", "always"],

			// The rest keeps the set of rules that "eslint:recommended" had in ESLint 7
			"no-constant-condition": ["error", { checkLoops: "all" }],
			"no-extra-semi": "error",
			"no-mixed-spaces-and-tabs": "error",
			"no-inner-declarations": ["error", "functions", { blockScopedFunctions: "disallow" }],
			"no-unused-vars": ["error", { caughtErrors: "none" }],
			"no-constant-binary-expression": "off",
			"no-empty-static-block": "off",
			"no-loss-of-precision": "off",
			"no-nonoctal-decimal-escape": "off",
			"no-shadow-restricted-names": ["error", { reportGlobalThis: false }],
			"no-unassigned-vars": "off",
			"no-unsafe-optional-chaining": "off",
			"no-unused-private-class-members": "off",
			"no-useless-assignment": "off",
			"no-useless-backreference": "off",
			"preserve-caught-error": "off",
		},
	},
	{
		files: ["**/*.js"],
		ignores: clientFiles,
		languageOptions: {
			ecmaVersion: 2020,
			sourceType: "commonjs",
			globals: {
				...globals.node,
				fetch: "readonly",
			},
		},
	},
	{
		// The JavaScript here runs in the browser and is designed to be ES5 compatible
		files: clientFiles,
		languageOptions: {
			ecmaVersion: 5,
			sourceType: "script",
			globals: {
				...globals.browser,
				...globals.amd,
				Intl: "readonly",
			},
		},
		rules: {
			// Allow extra escapes in regular expressions
			"no-useless-escape": "off",
		},
	},
	...tsPlugin.configs["flat/recommended"].map((config) => ({ ...config, files: typescriptFiles })),
	{
		files: typescriptFiles,
		plugins: {
			"@stylistic": stylistic,
		},
		languageOptions: {
			ecmaVersion: 2020,
		},
		rules: {
			// Allow the explicit any type, since there is a lot of interfacing to non-TS libraries
			"@typescript-eslint/no-explicit-any": "off",

			// The rest keeps the set of rules that "recommended" had in typescript-eslint 2
			"@stylistic/member-delimiter-style": "error",
			"@stylistic/type-annotation-spacing": "error",
			"@typescript-eslint/adjacent-overload-signatures": "error",
			"@typescript-eslint/ban-ts-comment": ["error", { "ts-expect-error": false, "ts-nocheck": false }],
			"@typescript-eslint/consistent-type-assertions": "error",
			"@typescript-eslint/naming-convention": ["error", { selector: ["class", "interface"], format: ["PascalCase"], leadingUnderscore: "forbid" }],
			"@typescript-eslint/no-empty-function": "error",
			"@typescript-eslint/no-inferrable-types": "error",
			// Deprecated, but its successor, no-require-imports, is stricter
			"@typescript-eslint/no-var-requires": "error",
			"@typescript-eslint/no-require-imports": "off",
			"@typescript-eslint/no-unused-vars": ["warn", { caughtErrors: "none" }],
			"@typescript-eslint/no-use-before-define": "error",
			"@typescript-eslint/no-duplicate-enum-values": "off",
			"@typescript-eslint/no-extra-non-null-assertion": "off",
			"@typescript-eslint/no-non-null-asserted-optional-chain": "off",
			"@typescript-eslint/no-empty-object-type": ["error", { allowObjectTypes: "always" }],
			"@typescript-eslint/no-unnecessary-type-constraint": "off",
			"@typescript-eslint/no-unsafe-declaration-merging": "off",
			"@typescript-eslint/no-unsafe-function-type": "off",
			"@typescript-eslint/no-unused-expressions": "off",
			"@typescript-eslint/prefer-as-const": "off",
			"constructor-super": "error",
			"no-class-assign": "error",
			"no-func-assign": "error",
			"no-import-assign": "error",
			"no-obj-calls": "error",
			"no-setter-return": "error",
			"no-unsafe-negation": "error",
			"no-with": "error",
			"valid-typeof": "off",
		},
	},
];
