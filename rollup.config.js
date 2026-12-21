import { nodeResolve } from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import json from "@rollup/plugin-json";
import terser from "@rollup/plugin-terser";
import license from "rollup-plugin-license";
import { createRequire } from "node:module";

const pkg = createRequire(import.meta.url)("./package.json");

const plugins = [
	nodeResolve({
		extensions: [".cjs", ".mjs", ".js"],
	}),
	commonjs({
		include: "node_modules/**",
	}),
	json(),
	license({
		banner:
			"@license Paged.js v<%= pkg.version %> | MIT | https://github.com/pagedjs/pagedjs",
	}),
];

export default [
	// browser-friendly UMD build
	{
		input: pkg.main,
		output: {
			name: "Paged",
			file: pkg.browser,
			format: "umd",
		},
		plugins: plugins,
	},

	{
		input: pkg.main,
		output: {
			name: "PagedModule",
			file: "./dist/paged.esm.js",
			format: "es",
		},
		plugins: plugins,
	},

	{
		input: "./src/polyfill/polyfill.js",
		output: {
			name: "PagedPolyfill",
			file: "./dist/paged.polyfill.js",
			format: "umd",
		},
		plugins: plugins,
	},

	// minified
	{
		input: pkg.main,
		output: {
			name: "PagedModule",
			file: "./dist/paged.min.js",
			format: "umd",
		},
		plugins: [plugins, terser()],
	},
	{
		input: "./src/polyfill/polyfill.js",
		output: {
			name: "PagedPolyfill",
			file: "./dist/paged.polyfill.min.js",
			format: "umd",
		},
		plugins: [plugins, terser()],
	},
];
