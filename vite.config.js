import { defineConfig } from "vite";
import { dirname, resolve } from "path";
import { readFileSync } from "fs";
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

export default defineConfig(({ mode }) => {
	if (mode === "polyfill") {
		return {
			build: {
				lib: {
					entry: resolve(__dirname, "src/polyfill.js"),
					name: "PagedPolyfill",
					formats: ["iife"],
					fileName: () => "paged.polyfill.js",
				},
				target: "esnext",
				sourcemap: true,
				minify: true,
				emptyOutDir: false,
			},
			plugins: [bannerPlugin(), transformerNoticesPlugin()],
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
