import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDF } from "@libpdf/core";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PagedPrinter } from "../../src/printer/PagedPrinter.js";

/** @import { RequestListener } from "node:http" */
/** @import { TestContext } from "node:test" */

const CLI = fileURLToPath(new URL("../../src/printer/cli/cli.js", import.meta.url));
const TYPES = {
	".html": "text/html",
	".xhtml": "application/xhtml+xml",
	".css": "text/css",
	".js": "text/javascript",
	".svg": "image/svg+xml",
};

/**
 * Run the command to completion.
 *
 * @param {string[]} args
 * @param {string} [cwd]
 * @param {object} [options]
 * @param {boolean} [options.closeOutput] - Whether to close stdout before the command writes to it.
 * @param {Object<string, string>} [options.env] - Added to the environment.
 * @returns {Promise<{code: number, stdout: Buffer, stderr: string}>}
 */
export function run(args, cwd, { closeOutput = false, env = {} } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ...env } });
		if (closeOutput) child.stdout.destroy();
		const stdout = [];
		const stderr = [];
		child.stdout.on("data", (chunk) => stdout.push(chunk));
		child.stderr.on("data", (chunk) => stderr.push(chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			resolve({ code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString() });
		});
	});
}

/**
 * Write files to a temporary directory that lasts for one test.
 *
 * @param {TestContext} t
 * @param {Object<string, string>} files - Contents by filename.
 * @returns {Promise<string>} Directory path.
 */
export async function workspace(t, files) {
	const directory = await mkdtemp(join(tmpdir(), "paged-printer-"));
	t.after(() => rm(directory, { recursive: true, force: true }));
	for (const [name, contents] of Object.entries(files)) {
		await writeFile(join(directory, name), contents);
	}
	return directory;
}

/**
 * Print a document with `PagedPrinter`.
 *
 * @param {TestContext} t
 * @param {string} html
 * @param {object} [options] - Options for `PagedPrinter`.
 * @param {Object<string, string>} [options.scripts] - Additional scripts by filename.
 * @returns {Promise<{pdf: Buffer, warnings: string[]}>}
 */
export async function print(t, html, { scripts = {}, ...options } = {}) {
	const directory = await workspace(t, { "book.html": html, ...scripts });
	const printer = new PagedPrinter({
		additionalScripts: Object.keys(scripts).map((name) => join(directory, name)), ...options,
	});
	const warnings = [];
	printer.on("warning", (message) => warnings.push(message));
	return { pdf: await printer.pdf(join(directory, "book.html")), warnings };
}

/**
 * Serve files over HTTP for one test. A function value handles its own response.
 *
 * @param {TestContext} t
 * @param {Object<string, (string|RequestListener)>} files - By filename.
 * @returns {Promise<string>} Base URL with a trailing slash.
 */
export async function serve(t, files) {
	const server = createServer((request, response) => {
		const file = files[request.url.slice(1)];
		if (typeof file === "function") {
			file(request, response);
			return;
		}
		if (file === undefined) response.statusCode = 404;
		response.setHeader("Content-Type", TYPES[extname(request.url)] ?? "text/plain");
		response.end(file ?? "Not found");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	return `http://127.0.0.1:${server.address().port}/`;
}

/**
 * Read the parts of a PDF that the tests compare.
 *
 * @param {Buffer} bytes
 * @returns {Promise<{info: object, xmp: Map<string, string>, tagged: boolean, outline: string[], pages: Array<{width: number, height: number, text: string, links: object[]}>}>}
 */
export async function readPDF(bytes) {
	const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
	const pdf = await task.promise;
	const pages = [];
	for (let number = 1; number <= pdf.numPages; number++) {
		const page = await pdf.getPage(number);
		const [, , width, height] = page.view;
		const { items } = await page.getTextContent();
		pages.push({
			width,
			height,
			text: items.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim(),
			links: await page.getAnnotations(),
		});
	}
	const { info, metadata } = await pdf.getMetadata();
	const outline = (await pdf.getOutline() ?? []).map(({ title }) => title);
	const tagged = Boolean((await pdf.getMarkInfo())?.get("Marked"));
	await task.destroy();
	return { info, xmp: metadata, tagged, outline, pages };
}

/**
 * Recover the PDF that Chromium wrote from the file that was saved over it.
 *
 * @param {Buffer} bytes - Incrementally saved PDF.
 * @returns {Buffer}
 */
export function chromiumPDF(bytes) {
	const marker = "%%EOF\n";
	return bytes.subarray(0, bytes.indexOf(marker) + marker.length);
}

/**
 * Read what assistive technology and navigation take from a PDF.
 *
 * @param {Buffer} bytes
 * @returns {Promise<{pages: Array<{view: number[], tree: object, text: object[], links: object[]}>, outline: object[], markInfo: Map<string, boolean>}>}
 *   `tree` holds the page's tags in reading order with the text of each, and
 *   `text` holds the page's strings in painting order, with a null `id` for each
 *   string outside the tags.
 */
export async function readStructure(bytes) {
	const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
	const pdf = await task.promise;
	const target = async (dest) => {
		const explicit = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
		if (!explicit) return null;
		const [page, ...position] = explicit;
		return [await pdf.getPageIndex(page), ...position];
	};
	const outlineTargets = async (items) => Promise.all((items ?? []).map(async (item) => ({
		title: item.title,
		dest: await target(item.dest),
		items: await outlineTargets(item.items),
	})));

	const pages = [];
	for (let number = 1; number <= pdf.numPages; number++) {
		const page = await pdf.getPage(number);
		const { items } = await page.getTextContent({ includeMarkedContent: true });
		const text = taggedText(items);
		const annotations = await page.getAnnotations();
		pages.push({
			view: page.view,
			text,
			tree: joinText(await page.getStructTree(), text),
			links: await Promise.all(annotations.map(async ({ id, rect, url, dest }) => ({
				id, rect, url, dest: dest && await target(dest),
			}))),
		});
	}
	const outline = await outlineTargets(await pdf.getOutline());
	const markInfo = await pdf.getMarkInfo();
	await task.destroy();
	return { pages, outline, markInfo };
}

function taggedText(items) {
	const open = [];
	const text = [];
	for (const item of items) {
		if (item.type === "beginMarkedContent" || item.type === "beginMarkedContentProps") {
			open.push({ id: item.id, artifact: item.tag === "Artifact" });
		} else if (item.type === "endMarkedContent") {
			open.pop();
		} else if (item.str) {
			text.push({
				str: item.str,
				id: open.findLast(({ id }) => id)?.id ?? null,
				artifact: open.some(({ artifact }) => artifact),
			});
		}
	}
	return text;
}

function joinText(node, text) {
	if (!node) return null;
	if (node.type === "content") return text.filter(({ id }) => id === node.id).map(({ str }) => str).join("");
	if (!node.children) return node;
	return { ...node, children: node.children.map((child) => joinText(child, text)) };
}

/**
 * Render every page.
 *
 * @param {Buffer} bytes
 * @returns {Promise<string[]>} A hash of each page's pixels.
 */
export async function renderPDF(bytes) {
	const hashes = [];
	for await (const { data } of renderPages(bytes)) {
		hashes.push(createHash("sha256").update(data).digest("hex"));
	}
	return hashes;
}

/**
 * @param {Buffer} bytes
 * @param {number} [scale] - Pixels per point.
 * @returns {AsyncGenerator<{width: number, height: number, data: Uint8ClampedArray}>} RGBA pixels of each page.
 */
export async function* renderPages(bytes, scale = 2) {
	const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
	const pdf = await task.promise;
	for (let number = 1; number <= pdf.numPages; number++) {
		const page = await pdf.getPage(number);
		const viewport = page.getViewport({ scale });
		const { canvas, context } = pdf.canvasFactory.create(viewport.width, viewport.height);
		await page.render({ canvas, canvasContext: context, viewport }).promise;
		yield context.getImageData(0, 0, canvas.width, canvas.height);
	}
	await task.destroy();
}

/**
 * Read an XMP packet and the page boxes that PDF.js does not expose.
 *
 * @param {Buffer} bytes
 * @returns {Promise<{xmp: string, trimBoxes: Array<{x: number, y: number, width: number, height: number}>}>}
 */
export async function readObjects(bytes) {
	const pdf = await PDF.load(new Uint8Array(bytes));
	const metadata = pdf.getObject(pdf.getCatalog().getRef("Metadata"));
	return {
		xmp: new TextDecoder().decode(metadata.getDecodedData()),
		trimBoxes: pdf.getPages().map((page) => page.getTrimBox()),
	};
}

/**
 * Leave out the LBody tags, which Chromium does not write.
 *
 * @param {object|string} node - Part of a tree from `readStructure()`.
 * @returns {object|string}
 */
export function withoutListBodies(node) {
	if (!node?.children) return node;
	const children = node.children.map(withoutListBodies);
	return { ...node, children: children.flatMap((child) => child?.role === "LBody" ? child.children : [child]) };
}
