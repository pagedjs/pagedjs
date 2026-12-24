import { EventEmitter } from "node:events";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Chrome } from "./chrome.js";
// Built from pdf/postprocess.js, so that the package does not depend on @libpdf/core.
import { postprocess } from "../../dist/paged.pdf.js";

/** @import { Page } from "./page.js" */
/** @import { PageData } from "./browser.js" */

/**
 * @typedef {object} PrintResult
 * @property {Buffer} pdf - PDF bytes with the document's metadata, trim boxes, link descriptions and artifacts.
 * @property {Object<string, string>} metadata - Title, `lang` and named meta tags by lowercase name.
 * @property {string[]} headings - Text of each heading as it is in the bookmarks.
 * @property {PageData[]} pages - Geometry, links and artifacts of each sheet.
 */

export { MissingBrowserError } from "./chrome.js";

const SCRIPT_PATH = fileURLToPath(new URL("../../dist/paged.printer.js", import.meta.url));

/**
 * Render HTML to a tagged PDF in Chrome for Testing using Paged.js.
 *
 * Emits `loading` with the input URL, `rendered` with the number of pages and
 * `warning` with the text of each console warning, console error or uncaught
 * exception in the document, and of each problem found while finishing the PDF.
 */
export class PagedPrinter extends EventEmitter {
	#styles;
	#additionalScripts;
	#timeout;
	#pdfUA;
	#chrome;

	/**
	 * @param {object} [options]
	 * @param {string[]} [options.styles] - Stylesheet paths or URLs, added after the document's own.
	 * @param {string[]} [options.additionalScripts] - Script paths or URLs, run before rendering.
	 * @param {number} [options.timeout] - Milliseconds allowed from launching Chrome to the
	 *   finished PDF. Zero disables the limit.
	 * @param {boolean} [options.pdfUA] - Declare that the PDF conforms to PDF/UA-1, unless an
	 *   accessibility check fails. The checks find only some problems, so validate the PDF as well.
	 * @param {string} [options.chrome] - Chrome to use instead of the downloaded one: the path of an
	 *   executable, or `stable`, `beta`, `dev` or `canary` for an installed Google Chrome.
	 */
	constructor({ styles = [], additionalScripts = [], timeout = 0, pdfUA = false, chrome } = {}) {
		super();
		this.#styles = styles;
		this.#additionalScripts = additionalScripts;
		this.#timeout = timeout;
		this.#pdfUA = pdfUA;
		this.#chrome = chrome;
	}

	/**
	 * @param {string} input - Local HTML or XHTML path, or a URL.
	 * @returns {Promise<Buffer>} PDF bytes.
	 */
	async pdf(input) {
		return (await this.print(input)).pdf;
	}

	/**
	 * Print a document, keeping the data read from it.
	 *
	 * @param {string} input - Local HTML or XHTML path, or a URL.
	 * @returns {Promise<PrintResult>}
	 */
	async print(input) {
		const url = await inputURL(input);
		let timer;
		const deadline = new Promise((_, reject) => {
			if (!this.#timeout) return;
			timer = setTimeout(() => reject(new Error(`Printing timed out after ${this.#timeout} ms`)), this.#timeout);
		});
		const args = [];
		// Containers and some Linux distributions block the sandbox's user namespaces.
		if (process.platform === "linux") args.push("--no-sandbox");
		if (url.protocol === "file:") args.push("--allow-file-access-from-files");
		const launch = Chrome.launch({ chrome: this.#chrome, args });
		try {
			return await Promise.race([launch.then((chrome) => Promise.race([this.#print(chrome, url), chrome.failed])), deadline]);
		} finally {
			clearTimeout(timer);
			await launch.then((chrome) => chrome.close(), () => {});
		}
	}

	async #print(chrome, url) {
		const page = await chrome.newPage();
		page.on("warning", (message) => this.emit("warning", message));

		await page.addInitScript(disableAutoPreview);
		this.emit("loading", url.href);
		await page.goto(url.href);
		if (await page.evaluate(() => document.contentType === "application/xhtml+xml")) await reloadAsHTML(page);
		if (await page.evaluate(() => Boolean(customElements.get("paged-page")))) {
			throw new Error("The document already loads Paged.js. Remove its script to print it with paged.");
		}

		await page.addScript({ path: SCRIPT_PATH });
		for (const style of this.#styles) await page.addStyle(resource(style));
		for (const script of this.#additionalScripts) await page.addScript(resource(script));

		const data = await page.evaluate(() => window.Paged.render());
		// Reading the pages resolves their styles, which can request more images.
		await page.assetsSettled();
		this.emit("rendered", data.pages.length);

		const printed = await page.pdf();
		const pdf = await postprocess(printed, data, {
			pdfUA: this.#pdfUA,
			warn: (message) => this.emit("warning", message),
		});
		return { pdf, ...data };
	}
}

/**
 * Keep a Paged.js polyfill in the document from rendering a preview first, while
 * leaving the document's other `PagedConfig` settings in place.
 */
function disableAutoPreview() {
	let config = { auto: false };
	Object.defineProperty(window, "PagedConfig", {
		configurable: true,
		get: () => config,
		set: (value) => {
			config = Object.assign(value ?? {}, { auto: false });
		},
	});
}

/**
 * Load an XHTML document again through the HTML parser. The page components set
 * `innerHTML` to HTML templates, which an XML document rejects.
 *
 * @param {Page} page
 */
async function reloadAsHTML(page) {
	const html = await page.evaluate(serializeXHTML);
	if (!html) throw new Error("The document is not well-formed XHTML");
	await page.reloadAs(html);
}

async function serializeXHTML() {
	// The loaded document can already contain changes made by its scripts.
	const source = await new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		request.open("GET", location.href);
		request.responseType = "document";
		request.onload = () => resolve(request.responseXML);
		request.onerror = () => reject(new Error(`Failed to read ${location.href}`));
		request.send();
	});
	if (!source) return null;

	// HTML has no CDATA sections outside SVG and MathML.
	const walker = source.createTreeWalker(source, NodeFilter.SHOW_CDATA_SECTION);
	const sections = [];
	while (walker.nextNode()) sections.push(walker.currentNode);
	for (const section of sections) section.replaceWith(section.data);

	const html = document.implementation.createHTMLDocument("");
	html.documentElement.replaceWith(html.importNode(source.documentElement, true));
	for (const element of html.querySelectorAll("*")) {
		// The HTML parser gives xml:lang no meaning.
		const lang = element.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang");
		if (lang && !element.hasAttribute("lang")) element.setAttribute("lang", lang);
	}
	return `<!DOCTYPE html>${html.documentElement.outerHTML}`;
}

/**
 * @param {string} input
 * @returns {URL|null} Null for a path, including a Windows path with a drive letter.
 */
function parseURL(input) {
	return /^[a-z][a-z\d+.-]+:/i.test(input) && URL.canParse(input) ? new URL(input) : null;
}

async function inputURL(input) {
	const url = parseURL(input) ?? pathToFileURL(resolve(input));
	if (url.protocol === "file:") {
		const path = fileURLToPath(url);
		if (!/\.x?html$/i.test(path)) throw new Error("Input must be an HTML or XHTML file");
		await access(path);
	} else if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error(`Unsupported input URL scheme ${url.protocol}`);
	}
	return url;
}

function resource(input) {
	const url = parseURL(input);
	if (!url) return { path: resolve(input) };
	return url.protocol === "file:" ? { path: fileURLToPath(url) } : { url: url.href };
}
