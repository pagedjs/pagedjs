import { existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** @import { Page } from "./page.js" */

// RFC 2606 §2: no .invalid address exists.
const ORIGIN = "https://paged.invalid/";

const folders = { pagedjs: fileURLToPath(new URL("../", import.meta.url)) };
const imports = {};

// Node.js itself would choose the builds of Lit for servers.
addPackage("@pagedjs/css-transformer", "dist/index.js", import.meta.url);
addPackage("@pagedjs/fragmentainers", "src/index.js", import.meta.url);
addPackage("lit", "index.js", import.meta.url);
addPackage("lit-element", "index.js", join(folders.lit, "index.js"));
addPackage("lit-html", "lit-html.js", join(folders.lit, "index.js"));
addPackage("@lit/reactive-element", "reactive-element.js", join(folders.lit, "index.js"));

function addPackage(name, entry, parent) {
	const places = createRequire(parent).resolve.paths(name).map((folder) => join(folder, name));
	folders[name] = realpathSync(places.find(existsSync));
	imports[name] = `${ORIGIN}${name}/${entry}`;
	imports[`${name}/`] = new URL("./", imports[name]).href;
}

async function readModule(url) {
	const { pathname } = new URL(url);
	const name = Object.keys(folders).find((name) => pathname.startsWith(`/${name}/`));
	return readFile(join(folders[name], pathname.slice(name.length + 1)));
}

/**
 * Set `window.Paged` in the document to the exports of browser.js.
 *
 * @param {Page} page
 * @returns {Promise<void>}
 */
export async function loadPaged(page) {
	// Chrome refuses file: modules in a document from the web.
	await page.serveScripts(ORIGIN, readModule);
	// The document's own import map wins over a later one, except in a scope.
	const importMap = JSON.stringify({ scopes: { [ORIGIN]: imports } });
	await page.evaluate(async (text, url) => {
		document.head.append(Object.assign(document.createElement("script"), { type: "importmap", text }));
		window.Paged = await import(url);
	}, importMap, `${ORIGIN}pagedjs/printer/browser.js`);
}
