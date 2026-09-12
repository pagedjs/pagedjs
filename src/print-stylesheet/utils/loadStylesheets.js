import { classifyPrintMedia } from "./printMedia.js";

const LINK_SELECTOR = "link[rel=\"stylesheet\"]";
const STYLE_SELECTOR = "style";
const FETCH_TIMEOUT_MS = 10000;
// A serialized media query: `[not|only] <type> [and <condition>]`, or a bare condition.
const MEDIA_QUERY_RE = /^(?:(not|only)\s+)?(?!(?:not|only|and)\b)([a-z][\w-]*)(?:\s+and\s+([\s\S]+))?$/i;
// A run of leading whitespace, comments and statement at-rules that may open a sheet.
const LEADING_STATEMENT_RE = /^(?:\s+|\/\*[\s\S]*?\*\/|@(charset|import|layer|namespace)\b(?:[^;{"']|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*;)/i;

/**
 * Collect publication styles in DOM order, retaining each node's URL base.
 *
 * @param {{root?: ParentNode, roots?: ParentNode[], fetchImpl?: typeof fetch, timeoutMs?: number, remove?: boolean}} [options]
 * @returns {Promise<Array<{css: string, cssBaseURL: string}>>}
 */
export async function loadStylesheets(options = {}) {
	if (typeof document === "undefined") return [];

	const {
		root = document,
		roots = [root],
		fetchImpl = globalThis.fetch,
		timeoutMs = FETCH_TIMEOUT_MS,
		remove = false,
	} = options;

	const styleNodes = new Map(roots.filter(Boolean).flatMap(collectOriginalStyleNodes));

	const loaded = await Promise.all([...styleNodes].map(async ([node, printMedia]) => {
		// Template contents: their inert owner document has an about:blank base.
		const cssBaseURL = node.baseURI === "about:blank" ? document.baseURI : node.baseURI;
		let entry = null;
		if (node.tagName === "LINK") {
			entry = await fetchStylesheet(node.getAttribute("href"), {
				fetchImpl,
				timeoutMs,
				baseURL: cssBaseURL,
			});
		} else if (node.tagName === "STYLE" && node.textContent) {
			entry = { css: node.textContent, cssBaseURL };
		}
		if (entry && printMedia) entry.css = wrapInMedia(entry.css, printMedia);
		return { node, entry };
	}));

	const entries = [];
	for (const { node, entry } of loaded) {
		if (!entry) continue;
		entries.push(entry);
		if (remove) node.remove();
	}
	return entries;
}

/**
 * Remove original `<style>` / `<link rel="stylesheet">` nodes from the DOM
 * without fetching anything — used when the caller supplies explicit
 * stylesheets and just needs to prevent the on-page originals from
 * double-applying.
 *
 * @param {ParentNode} [root=document] - Publication or document containing styles.
 * @returns {void}
 */
export function removeOriginalStyles(root = document) {
	if (typeof document === "undefined") return;
	for (const [node] of collectOriginalStyleNodes(root)) {
		node.remove();
	}
}

/**
 * Fetch a single stylesheet URL into a `{ css, cssBaseURL }` entry.
 * Returns `null` on invalid URLs, non-OK responses, or fetch errors,
 * with a console warning.
 *
 * @param {string} href - Absolute URL or URL relative to the supplied base.
 * @param {{fetchImpl?: typeof fetch, timeoutMs?: number, baseURL?: string}} [options]
 * @returns {Promise<{css: string, cssBaseURL: string}|null>}
 */
export async function fetchStylesheet(href, options = {}) {
	const {
		fetchImpl = globalThis.fetch,
		timeoutMs = FETCH_TIMEOUT_MS,
		baseURL = typeof document !== "undefined" ? document.baseURI : undefined,
	} = options;

	if (!href) return null;

	let cssURL;
	try {
		cssURL = new URL(href, baseURL).href;
	} catch (err) {
		console.warn(`Invalid stylesheet URL: ${href}`, err);
		return null;
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetchImpl(cssURL, {
			signal: controller.signal,
			headers: { Accept: "text/css,*/*;q=0.1" },
		});
		if (!res.ok) {
			console.warn(`Failed to fetch stylesheet ${cssURL}: HTTP ${res.status}`);
			return null;
		}
		return { css: await res.text(), cssBaseURL: cssURL };
	} catch (err) {
		console.warn(`Failed to fetch stylesheet ${cssURL}:`, err);
		return null;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Find the style nodes the print pipeline takes over, each with the media
 * its CSS still has to be gated by.
 *
 * @param {ParentNode} root
 * @returns {Array<[HTMLLinkElement|HTMLStyleElement, string]>}
 */
function collectOriginalStyleNodes(root) {
	const nodes = [...root.querySelectorAll(`${LINK_SELECTOR}, ${STYLE_SELECTOR}`)];
	return nodes.flatMap((node) => {
		if (node.dataset && node.dataset.pagedjsIgnore != null) return [];
		const media = printMediaFor(node.getAttribute("media"));
		// A sheet print can never match stays put, still styling the preview viewport.
		return media === null ? [] : [[node, media]];
	});
}

/**
 * Resolve a `media` attribute against print, as the `@media` rule is.
 *
 * @param {string|null} attribute - The node's `media` attribute.
 * @returns {string|null} `""` when print always matches, `null` when it never
 *   does, otherwise the query list that still has to be evaluated.
 */
function printMediaFor(attribute) {
	if (!attribute) return "";
	// The browser parses the list; an invalid query serializes as `not all`.
	const queries = [...new CSSStyleSheet({ media: attribute }).media];
	if (queries.length === 0) return "";

	const surviving = [];
	for (const text of queries) {
		const query = readMediaQuery(text);
		const disposition = classifyPrintMedia(query);
		if (disposition === "match") return "";
		if (disposition === "condition") surviving.push(query.condition);
		else if (disposition === "retain") surviving.push(text);
	}
	return surviving.length ? surviving.join(", ") : null;
}

/**
 * @param {string} text - One query as `MediaList` serializes it.
 * @returns {{modifier: string|null, mediaType: string|null, condition: string|null}}
 */
function readMediaQuery(text) {
	const match = MEDIA_QUERY_RE.exec(text);
	if (!match) return { modifier: null, mediaType: null, condition: text };
	const [, modifier = null, mediaType, condition = null] = match;
	return { modifier, mediaType, condition };
}

/**
 * Gate a sheet's rules behind a media query list, as `<link media>` does.
 *
 * Leading `@import`s move inside the block with the rest: the transformer
 * inlines an `@import` wherever it sits, nesting the import's own media
 * inside this one. `@namespace` has to stay at the top level to declare.
 *
 * @param {string} css
 * @param {string} media - A media query list.
 * @returns {string}
 */
function wrapInMedia(css, media) {
	const hoisted = [];
	const kept = [];
	let rest = css;
	for (let match; (match = LEADING_STATEMENT_RE.exec(rest)); rest = rest.slice(match[0].length)) {
		(match[1]?.toLowerCase() === "namespace" ? hoisted : kept).push(match[0]);
	}
	return `${hoisted.join("")}@media ${media} {${kept.join("")}${rest}\n}`;
}
