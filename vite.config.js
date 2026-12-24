import { defineConfig } from "vite";
import { dirname, resolve } from "path";
import { readdirSync, readFileSync } from "fs";
import { fileURLToPath } from "url";

const pkg = JSON.parse(readFileSync("./package.json", "utf-8"));
const banner = `/*! @license Paged.js v${pkg.version} | MIT | https://github.com/pagedjs/pagedjs */`;

function bannerPlugin() {
	return {
		name: "banner",
		enforce: "post",
		generateBundle(options, bundle) {
			for (const chunk of Object.values(bundle)) {
				if (chunk.type === "chunk") {
					chunk.code = banner + "\n" + chunk.code;
				}
			}
		},
	};
}

function transformerNoticesPlugin() {
	return {
		name: "transformer-notices",
		generateBundle() {
			const entry = fileURLToPath(import.meta.resolve("@pagedjs/css-transformer"));
			this.emitFile({
				type: "asset",
				fileName: "THIRD-PARTY-NOTICES.txt",
				source: readFileSync(resolve(dirname(entry), "THIRD-PARTY-NOTICES.txt"), "utf8"),
			});
		},
	};
}

// Packages published without a license file. The PDF.js file is the plain text of Apache-2.0.
const LICENSES = {
	"@puppeteer/browsers": "node_modules/pdfjs-dist/LICENSE",
};

/** Collect the license of every package in a bundle. */
function licensesPlugin(fileName) {
	return {
		name: "licenses",
		generateBundle(options, bundle) {
			const roots = new Set();
			for (const id of Object.values(bundle).flatMap((chunk) => Object.keys(chunk.modules ?? {}))) {
				const root = id.match(/^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
				if (root) roots.add(root);
			}
			const notices = [...roots].sort().map((root) => {
				const { name, version } = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
				const file = readdirSync(root).find((file) => /^licen[sc]e/i.test(file));
				const path = file ? resolve(root, file) : LICENSES[name];
				if (!path) throw new Error(`${name} has no license file`);
				return `${name} ${version}\n\n${readFileSync(path, "utf8").trim()}\n`;
			});
			this.emitFile({ type: "asset", fileName, source: notices.join(`\n${"-".repeat(72)}\n\n`) });
		},
	};
}

// Script-tag bundles by build mode
const scripts = {
	polyfill: { entry: "src/polyfill.js", name: "PagedPolyfill", fileName: "paged.polyfill.js", sourcemap: true },
	// Injected into the document by src/printer/PagedPrinter.js
	printer: { entry: "src/printer/browser.js", name: "Paged", fileName: "paged.printer.js", sourcemap: false },
};

// Node.js modules by build mode, with the parts of their libraries that src/printer uses
const modules = {
	pdf: { entry: "src/printer/pdf/postprocess.js", external: [/^@google-cloud\//] },
	// The proxy-agent peer is optional. The downloader looks for it when it runs.
	chrome: { entry: "src/printer/puppeteer.js", external: ["proxy-agent"] },
};

export default defineConfig(({ mode }) => {
	const script = scripts[mode];
	if (script) {
		return {
			build: {
				lib: {
					entry: resolve(__dirname, script.entry),
					name: script.name,
					formats: ["iife"],
					fileName: () => script.fileName,
				},
				target: "esnext",
				sourcemap: script.sourcemap,
				minify: true,
				emptyOutDir: false,
			},
			plugins: [bannerPlugin(), transformerNoticesPlugin()],
		};
	}

	const module = modules[mode];
	if (module) {
		return {
			build: {
				ssr: module.entry,
				target: "node22",
				minify: true,
				emptyOutDir: false,
				rollupOptions: {
					external: module.external,
					output: { entryFileNames: `paged.${mode}.js`, inlineDynamicImports: true },
				},
			},
			ssr: { noExternal: true },
			plugins: [bannerPlugin(), licensesPlugin(`THIRD-PARTY-NOTICES.${mode}.txt`)],
		};
	}

	return {
		build: {
			lib: {
				entry: resolve(__dirname, "src/index.js"),
				formats: ["es"],
				fileName: () => "paged.js",
			},
			target: "esnext",
			sourcemap: true,
			minify: false,
		},
		plugins: [bannerPlugin()],
		server: {
			port: 9090,
			cors: true,
			headers: {
				"Service-Worker-Allowed": "/",
			},
		},
	};
});
