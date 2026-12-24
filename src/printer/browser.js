import { PagedPreview } from "../index.js";
import { readHeadings } from "./headings.js";

export { Fragmenter, LayoutHandler, PageLayout, PagedPreview, PrintStyleSheet } from "../index.js";

// CSS defines 96 pixels and 72 points to the inch.
const POINTS_PER_PIXEL = 72 / 96;
const LINK_KEY = "data-paged-printer-link";
// SVG links can use xlink:href.
const LINKS = "a[*|href]";
const HIDDEN = "[aria-hidden='true'], img[alt='']";
const IMAGES = "img, svg image";
// Elements that paint text which is not in the DOM.
const OPAQUE = "input, textarea, select, object, embed, iframe, canvas, video";
// Chromium leaves some graphics out of the tags even when the document labels them.
const GRAPHICS = "canvas, svg, svg [role='img'], svg [role='image'], svg [role^='graphics-']";
const HEADINGS = ":is(h1, h2, h3, h4, h5, h6):not([role]), [role='heading']";
const UNLABELLED = "img:not([alt], [title], [role='none'], [role='presentation'])";
// Chromium drops the language of these when they have no role.
const FOREIGN = ":is(span, i, b, u, small, kbd, samp, var, q, cite, bdi)[lang]:not([role])";
const CSS_STRINGS = /"((?:[^"\\]|\\.)*)"/g;

/**
 * @typedef {object} Rect
 * @property {number} x - Left edge in points from the left of the sheet.
 * @property {number} y - Bottom edge in points from the bottom of the sheet.
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {object} Artifact
 * @property {string} text - Text of the artifact as far as the document gives it.
 * @property {boolean} complete - Whether `text` holds everything that paints.
 *   Counters, list markers and the values of form fields are among what it can miss.
 * @property {boolean} margin - Whether it is a margin box.
 * @property {Rect[]} rects
 */

/**
 * @typedef {object} PageData
 * @property {{width: number, height: number}} media - Sheet size in points, bleed included.
 * @property {Rect} trim - Finished page inside the bleed.
 * @property {Array<{href: string, text: string, rects: Rect[]}>} links - One
 *   entry for each link that paints on the page. A link split between pages has
 *   an entry on each of them carrying its whole text.
 * @property {Array<{text: string, rects: Rect[]}>} graphics - Canvases and
 *   inline SVG drawings that the document labels.
 * @property {string[]} images - Sources of the images that have no text alternative.
 * @property {Array<{level: number, text: string}>} headings
 * @property {Artifact[]} artifacts - Margin boxes with content and text that
 *   the document hides from assistive technology.
 */

/**
 * Render the publication and describe its pages in PDF coordinates.
 * `window.PagedConfig` can supply `before` and `after` callbacks and the
 * `settings` for `PagedPreview`.
 *
 * @returns {Promise<{metadata: Object<string, string>, headings: string[], pages: PageData[]}>}
 *   `metadata` holds the document's title, `lang` and named meta tags, keyed by
 *   lowercase name. `headings` comes from `readHeadings()`.
 */
export async function render() {
	const { before, after, settings } = window.PagedConfig ?? {};
	if (before) await before();

	const metadata = readMetadata();
	const linkTexts = markLinks();

	const body = document.createRange();
	body.selectNodeContents(document.body);
	const preview = new PagedPreview(settings);
	const flow = await preview.render(body.extractContents(), undefined, document.body);
	if (after) await after(flow);

	await loadImages();
	await document.fonts.ready;
	const imageTexts = await readImageTexts(preview.pages);
	setRoles();
	const pages = preview.pages.map((page) => readPage(page, linkTexts, imageTexts));
	return { metadata, headings: readHeadings(), pages };
}

function readMetadata() {
	const metadata = {};
	for (const tag of document.querySelectorAll("meta[name][content]")) {
		metadata[tag.getAttribute("name").toLowerCase()] = tag.getAttribute("content");
	}
	const title = document.title.trim();
	const lang = document.body.closest("[lang]")?.getAttribute("lang");
	if (title) metadata.title = title;
	if (lang) metadata.lang = lang;
	return metadata;
}

/** Set the roles that make Chromium write the tags that the document means. */
function setRoles() {
	for (const element of document.querySelectorAll(FOREIGN)) element.setAttribute("role", "mark");
	// Chromium tags a figure like an image, which needs a text alternative.
	for (const figure of document.querySelectorAll("figure:not([role], [aria-label], [aria-labelledby])")) {
		figure.setAttribute("role", "group");
	}
}

/**
 * Key each source link so that its fragments can be matched after layout, when
 * each one holds only part of the text.
 *
 * @returns {Map<string, string>} Whole link text by key.
 */
function markLinks() {
	const texts = new Map();
	for (const link of document.body.querySelectorAll(LINKS)) {
		const key = String(texts.size);
		link.setAttribute(LINK_KEY, key);
		texts.set(key, linkText(link));
	}
	return texts;
}

/**
 * The engine makes images with fixed dimensions lazy, and a lazy image outside
 * the viewport may not have loaded when Chromium prints.
 */
async function loadImages() {
	await Promise.all(Array.from(document.images, (image) => {
		image.loading = "eager";
		if (image.complete) return undefined;
		return new Promise((resolve) => {
			image.addEventListener("load", resolve, { once: true });
			image.addEventListener("error", resolve, { once: true });
		});
	}));
}

/**
 * Read the text that SVG images paint in margin boxes and hidden content.
 * Chromium prints it as text, unlike the text in other images. An image from
 * another origin cannot be read, so its text counts as unknown content.
 *
 * @param {HTMLElement[]} pages
 * @returns {Promise<Map<string, string>>} Text by image URL.
 */
async function readImageTexts(pages) {
	const { origin } = new URL(location.href);
	const urls = new Set();
	for (const page of pages) {
		for (const image of page.querySelectorAll(IMAGES)) {
			if (page.contentArea?.contains(image) && !image.closest(HIDDEN)) continue;
			const url = imageURL(image);
			if (url && (/^(data|blob):/.test(url) || new URL(url).origin === origin)) urls.add(url);
		}
	}
	return new Map(await Promise.all(Array.from(urls, async (url) => [url, await readImageText(url)])));
}

async function readImageText(url) {
	const source = await new Promise((resolve) => {
		const request = new XMLHttpRequest();
		request.open("GET", url);
		// The response is null unless it is an HTML or XML document.
		request.responseType = "document";
		request.onload = () => resolve(request.response);
		request.onerror = () => resolve(null);
		request.send();
	});
	const root = source?.documentElement;
	if (root?.localName !== "svg") return "";
	return Array.from(root.querySelectorAll("text, foreignObject"), ({ textContent }) => textContent).join(" ");
}

function imageURL(image) {
	if (image.localName === "image") return linkURL(image);
	return image.naturalWidth ? image.currentSrc : null;
}

/**
 * @param {HTMLElement} page - A `<paged-page>`.
 * @param {Map<string, string>} linkTexts - Text from `markLinks()`.
 * @param {Map<string, string>} imageTexts - Text from `readImageTexts()`.
 * @returns {PageData}
 */
function readPage(page, linkTexts, imageTexts) {
	const sheet = page.renderRoot.querySelector(".sheet");
	const media = sheet.getBoundingClientRect();

	// Resolved grid tracks give the used bleed lengths.
	const style = getComputedStyle(sheet);
	const rows = trackSizes(style.gridTemplateRows);
	const columns = trackSizes(style.gridTemplateColumns);
	const trim = new DOMRect(
		media.left + columns[0],
		media.top + rows[0],
		media.width - columns[0] - columns.at(-1),
		media.height - rows[0] - rows.at(-1),
	);

	const links = [];
	for (const link of page.querySelectorAll(LINKS)) {
		const href = linkURL(link);
		// Chromium annotates atomic inlines, such as images, apart from the link's lines.
		const rects = paintedRects([link, ...link.querySelectorAll("*")], media);
		if (!href || !rects.length) continue;
		const text = linkTexts.get(link.getAttribute(LINK_KEY)) || linkText(link) || href;
		links.push({ href, text, rects });
	}

	return {
		media: { width: media.width * POINTS_PER_PIXEL, height: media.height * POINTS_PER_PIXEL },
		trim: toPoints(trim, media),
		links,
		graphics: readGraphics(page, media),
		images: readable(page, UNLABELLED, media).filter((image) => !labelText(image))
			.map((image) => image.getAttribute("src") ?? image.currentSrc),
		headings: readable(page, HEADINGS, media).map((heading) => ({
			level: Number(heading.getAttribute("aria-level") ?? heading.localName[1]) || 2,
			text: collapse(contentText(heading)),
		})),
		artifacts: [...marginArtifacts(page, media, imageTexts), ...hiddenArtifacts(page, media, imageTexts)],
	};
}

/**
 * @param {HTMLElement} page - A `<paged-page>`.
 * @param {string} selector
 * @param {DOMRect} media - Sheet that clips the elements.
 * @returns {Element[]} Matching elements that paint and that assistive technology can read.
 */
function readable(page, selector, media) {
	return Array.from(page.contentArea?.querySelectorAll(selector) ?? []).filter((element) =>
		!element.closest(HIDDEN) && paintedRects([element], media).length);
}

function readGraphics(page, media) {
	const labelled = new Map();
	for (const element of page.contentArea?.querySelectorAll(GRAPHICS) ?? []) {
		const text = graphicLabel(element);
		if (!text || element.closest("[aria-hidden='true']")) continue;
		// WAI-ARIA: the children of an image are presentational.
		if (element.parentElement.closest("[role='img'], [role='image']")) continue;
		if ([...labelled.keys()].some((outer) => outer.contains(element))) continue;
		const rects = paintedRects([element], media);
		if (rects.length) labelled.set(element, { text, rects });
	}
	return [...labelled.values()];
}

function graphicLabel(element) {
	const title = Array.from(element.children).find((child) => child.matches("svg title"));
	return labelText(element) || collapse(title?.textContent ?? "");
}

function* marginArtifacts(page, media, imageTexts) {
	const boxes = page.marginBoxes ?? page.marginsArea?.marginBoxes ?? {};
	for (const box of Object.values(boxes)) {
		if (!box) continue;
		const { content } = getComputedStyle(box, "::before");
		const generated = isGenerated(content);
		const slotted = box.slottedNodes.filter((node) =>
			node.nodeType === Node.ELEMENT_NODE || node.textContent.trim());
		if (!generated && !slotted.length) continue;
		const text = [
			...(generated ? cssStrings(content) : []),
			...slotted.map((node) => paintedText(node, imageTexts)),
		].join(" ");
		const complete = (!generated || isOnlyStrings(content)) && !slotted.some((node) =>
			node.nodeType === Node.ELEMENT_NODE && [node, ...node.querySelectorAll("*")].some(paintsUnknownText));
		const rects = paintedRects([box], media);
		if (rects.length) yield { text: collapse(text), complete, margin: true, rects };
	}
}

function* hiddenArtifacts(page, media, imageTexts) {
	const unknown = [];
	for (const element of page.contentArea?.querySelectorAll(HIDDEN) ?? []) {
		if (element.parentElement.closest(HIDDEN)) continue;
		const elements = [element, ...element.querySelectorAll("*")];
		const text = collapse(paintedText(element, imageTexts));
		const rects = text ? paintedRects(elements, media) : [];
		if (rects.length) yield { text, complete: true, margin: false, rects };
		for (const part of elements.filter(paintsUnknownText)) {
			// A list marker is outside its item, in the padding of the list.
			const boxes = isListItem(part) && part !== element ? [part, part.parentElement] : [part];
			unknown.push({ text: "", complete: false, margin: false, rects: paintedRects(boxes, media) });
		}
	}
	if (!unknown.length) return;

	// Only its position identifies unknown text, which is not enough where
	// content for readers paints unknown text too.
	const exposed = Array.from(page.contentArea.querySelectorAll("*")).filter((element) =>
		!element.closest(HIDDEN) && (element.matches("[inert], [inert] *") || paintsUnknownText(element)));
	const taken = paintedRects(exposed, media);
	for (const artifact of unknown) {
		const { rects } = artifact;
		if (rects.length && !rects.some((rect) => taken.some((other) => overlaps(rect, other)))) yield artifact;
	}
}

/**
 * @param {Node} node
 * @param {Map<string, string>} imageTexts - Text from `readImageTexts()`.
 * @returns {string} Text that the node paints, except where `paintsUnknownText()` holds.
 */
function paintedText(node, imageTexts) {
	if (node.nodeType !== Node.ELEMENT_NODE) return node instanceof Text ? node.data : "";
	if (node.matches("script, style")) return "";
	if (node.matches(IMAGES)) return imageTexts.get(imageURL(node)) ?? "";
	return [
		...generatedStrings(node, "::before"),
		...Array.from(node.childNodes, (child) => paintedText(child, imageTexts)),
		...generatedStrings(node, "::after"),
	].join("");
}

function generatedStrings(element, pseudo) {
	const { content } = getComputedStyle(element, pseudo);
	return isGenerated(content) ? cssStrings(content) : [];
}

/**
 * @param {Element} element
 * @returns {boolean} Whether the element itself can paint text that is not in the document.
 */
function paintsUnknownText(element) {
	return element.matches(OPAQUE) || Boolean(element.shadowRoot) || isListItem(element) ||
		["::before", "::after"].some((pseudo) => {
			const { content } = getComputedStyle(element, pseudo);
			return isGenerated(content) && !isOnlyStrings(content);
		});
}

function isListItem(element) {
	return getComputedStyle(element).display === "list-item";
}

function isOnlyStrings(content) {
	return !content.replace(CSS_STRINGS, "").trim();
}

function overlaps(a, b) {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function isGenerated(content) {
	return content !== "none" && content !== "normal";
}

/**
 * @param {Iterable<Element>} elements
 * @param {DOMRect} media - Sheet that clips the rectangles.
 * @returns {Rect[]} Distinct visible rectangles.
 */
function paintedRects(elements, media) {
	const rects = new Map();
	for (const element of elements) {
		if (getComputedStyle(element).visibility !== "visible") continue;
		for (const client of element.getClientRects()) {
			const left = Math.max(client.left, media.left);
			const top = Math.max(client.top, media.top);
			const width = Math.min(client.right, media.right) - left;
			const height = Math.min(client.bottom, media.bottom) - top;
			if (width <= 0 || height <= 0) continue;
			const rect = toPoints(new DOMRect(left, top, width, height), media);
			rects.set(Object.values(rect).join(), rect);
		}
	}
	return [...rects.values()];
}

function toPoints(rect, media) {
	return {
		x: (rect.left - media.left) * POINTS_PER_PIXEL,
		y: (media.bottom - rect.bottom) * POINTS_PER_PIXEL,
		width: rect.width * POINTS_PER_PIXEL,
		height: rect.height * POINTS_PER_PIXEL,
	};
}

function linkURL(link) {
	const href = link.getAttribute("href") ?? link.getAttributeNS("http://www.w3.org/1999/xlink", "href");
	return URL.canParse(href, link.baseURI) ? new URL(href, link.baseURI).href : null;
}

function linkText(link) {
	const candidates = [labelText(link), contentText(link), link.getAttribute("title")];
	return candidates.map((text) => collapse(text ?? "")).find(Boolean) ?? "";
}

/**
 * @param {Element} element
 * @returns {string} The name that ARIA attributes give the element, or an empty string.
 */
function labelText(element) {
	const root = element.getRootNode();
	const ids = element.getAttribute("aria-labelledby")?.split(/\s+/).filter(Boolean) ?? [];
	const labels = ids.map((id) => root.getElementById(id)).filter(Boolean)
		// A hidden element can still be a label.
		.map((label) => label.getAttribute("aria-label") || collapse(contentText(label)) || label.textContent);
	return collapse(labels.join(" ")) || collapse(element.getAttribute("aria-label") ?? "");
}

/**
 * Read an element's text with the alternatives of the images in it. `innerText`
 * leaves those out, has no value on SVG elements and is empty on a page that
 * `content-visibility` skips.
 *
 * @param {Element} element
 * @returns {string} Text with its whitespace as it is in the document.
 */
function contentText(element) {
	if (element.matches("svg title")) return ` ${element.textContent} `;
	if (element.matches("script, style, svg desc, svg metadata")) return "";
	const { display, visibility } = getComputedStyle(element);
	if (display === "none") return "";
	if (element.matches("br")) return " ";
	if (element.matches("img")) return ` ${labelText(element) || element.alt} `;
	const text = Array.from(element.childNodes, (node) => {
		if (node.nodeType === Node.ELEMENT_NODE) {
			return node.matches("[aria-hidden='true']") ? "" : labelText(node) || contentText(node);
		}
		return node instanceof Text && visibility === "visible" ? node.data : "";
	}).join("");
	return display === "inline" || display === "contents" ? text : ` ${text} `;
}

function trackSizes(grid) {
	return grid.replace(/\[[^\]]*\]/g, "").trim().split(/\s+/).map(parseFloat);
}

function cssStrings(content) {
	return Array.from(content.matchAll(CSS_STRINGS), ([, text]) => text.replace(/\\(.)/g, "$1"));
}

function collapse(text) {
	return text.replace(/\s+/g, " ").trim();
}
