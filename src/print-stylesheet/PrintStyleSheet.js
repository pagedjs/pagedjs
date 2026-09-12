import { Fragmenter } from "@pagedjs/fragmentainers";
import { CssTransformer } from "@pagedjs/css-transformer";
import { collectAllPageData, resolvePageContextData } from "./utils/pageData.js";
import { buildPagedVariableDeclarations } from "./utils/buildPagedVariableRules.js";
import { buildPagedSelector } from "./utils/pagedSelector.js";
import { collectRules } from "./utils/collectRules.js";
import { fetchStylesheet, loadStylesheets } from "./utils/loadStylesheets.js";

const BODY_DEFAULTS = "@layer pagedjs-defaults { body { margin: 0; padding: 0; } }";
// Carries each variable rule's page-data index from the AST into the built
// sheet, where `#collectVariableStyles` reads and removes it.
const PAGE_INDEX_MARKER = "--paged-page-index";

/**
 * A constructed stylesheet that rewrites authored print CSS for paged
 * components and preserves its extracted page descriptors.
 */
export class PrintStyleSheet extends CSSStyleSheet {
	#pageData = [];
	/** @type {Map<number, CSSStyleDeclaration>} Page-data index to its variable rule's style. */
	#variableStyles = new Map();
	/** Layouts using the sheet: `adopt()` calls without their `release()`. */
	#users = 0;
	/** Whether `adopt()` put the sheet on the document. */
	#adopted = false;

	/**
	 * Build a sheet from CSS text.
	 * @param {string} cssText
	 * @param {string} [baseURL] - What relative `url()` and `@import` resolve
	 *   against; defaults to the document's base URI.
	 * @param {Object} [options]
	 * @param {Array<Object>} [options.rules] - Extra transformer rules,
	 *   appended after the ones the handler catalog contributes.
	 * @returns {Promise<PrintStyleSheet>}
	 */
	static async fromText(cssText, baseURL, { rules = [] } = {}) {
		const base = baseURL ?? document.baseURI;
		return PrintStyleSheet.fromEntries([{ css: cssText, cssBaseURL: base }], {
			rules,
		});
	}

	/**
	 * Build a sheet from the `<link rel="stylesheet">` and `<style>` elements
	 * of a document or publication, in DOM order.
	 * @param {Object} [options]
	 * @param {ParentNode} [options.root=document] - Where to collect styles.
	 * @param {ParentNode[]} [options.roots=[root]] - Several roots, collected in order.
	 * @param {boolean} [options.remove=false] - Remove each collected element.
	 * @param {typeof fetch} [options.fetchImpl=fetch] - Fetches linked sheets.
	 * @param {number} [options.timeoutMs=10000] - Per-link fetch timeout.
	 * @param {Array<Object>} [options.rules] - Extra transformer rules,
	 *   appended after the ones the handler catalog contributes.
	 * @returns {Promise<PrintStyleSheet>}
	 */
	static async fromDocument(options = {}) {
		const { rules = [], ...loadOptions } = options;
		const entries = await loadStylesheets(loadOptions);
		return PrintStyleSheet.fromEntries(entries, { rules });
	}

	/**
	 * Build a sheet from a list of stylesheets, concatenated in order.
	 * @param {Array<string|{ css?: string, href?: string, cssBaseURL?: string }>} entries
	 *   Each entry is either an href to fetch — a bare string, or an object
	 *   with `href` — or CSS text as `{ css, cssBaseURL }`. `cssBaseURL` is
	 *   what relative `url()` and `@import` resolve against, defaulting to
	 *   the document's base URI; a fetched href brings its own.
	 *   Entries that fail to fetch are warned about and skipped.
	 * @param {Object} [options]
	 * @param {Array<Object>} [options.rules] - Extra transformer rules,
	 *   appended after the ones the handler catalog contributes.
	 * @returns {Promise<PrintStyleSheet>}
	 */
	static async fromEntries(entries, { rules = [] } = {}) {
		const sheet = new PrintStyleSheet();
		await sheet.#buildFromEntries(await resolveEntries(entries), rules);
		return sheet;
	}

	/**
	 * The `@page` rules extracted from the sheet, in source order.
	 * @returns {import("./utils/pageData.js").PageRule[]}
	 */
	get pageData() {
		return this.#pageData;
	}

	/**
	 * Serialize the sheet as its page data.
	 * @returns {import("./utils/pageData.js").PageRule[]}
	 */
	toJSON() {
		return this.pageData;
	}

	/**
	 * Apply the sheet to the document until a matching `release()`. The sheet
	 * is adopted once, however many users share it.
	 * @returns {void}
	 */
	adopt() {
		this.#users++;
		if (document.adoptedStyleSheets.includes(this)) return;
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, this];
		this.#adopted = true;
	}

	/**
	 * End one use of the sheet. The last one takes it off the document, unless
	 * the sheet was already adopted before the first `adopt()`.
	 * @returns {void}
	 */
	release() {
		this.#users--;
		if (this.#users > 0 || !this.#adopted) return;
		this.#adopted = false;
		document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== this);
	}

	/**
	 * Resolve `inherit`, `initial` and `unset` page margins, padding and
	 * borders against the publication root once its styles are adopted, and
	 * rewrite the `--paged-*` variable rules to match.
	 * @param {CSSStyleDeclaration} rootStyle Computed publication root style.
	 * @returns {void}
	 */
	resolvePageContext(rootStyle) {
		this.#pageData = resolvePageContextData(this.#pageData, rootStyle);
		for (const [index, style] of this.#variableStyles) {
			style.cssText = buildPagedVariableDeclarations(this.#pageData[index]).join(" ");
		}
	}

	/**
	 * Insert each page's variable rule into the AST right after its `@page`
	 * rule, so the transforms carry it through the same layer, conditions and
	 * source order. Appending them at the end of the sheet would let a page in
	 * an early layer or a false condition win over every other page.
	 * @param {CssTransformer} transformer
	 * @param {Array<{ pages: Object[], item: Object, list: Object }>} sites
	 *   From `collectAllPageData`'s `onPage`.
	 * @returns {Promise<void>}
	 */
	async #insertVariableRules(transformer, sites) {
		const placed = [];
		const rules = [];
		for (const { pages, item, list } of sites) {
			for (const page of pages) {
				const declarations = buildPagedVariableDeclarations(page);
				if (!declarations.length) continue;
				const index = this.#pageData.indexOf(page);
				rules.push(`${buildPagedSelector(page)} { ${PAGE_INDEX_MARKER}: ${index}; ${declarations.join(" ")} }`);
				placed.push({ before: item.next, list });
			}
		}
		if (!rules.length) return;
		const parsed = (await transformer.prepare(rules.join("\n"))).children.toArray();
		parsed.forEach((rule, index) => placed[index].list.insertData(rule, placed[index].before));
	}

	/**
	 * Find the variable rules in the built sheet by their marker, which is
	 * then removed.
	 * @param {CSSRuleList} rules
	 * @returns {void}
	 */
	#collectVariableStyles(rules) {
		for (const rule of rules) {
			const index = rule.style?.getPropertyValue(PAGE_INDEX_MARKER);
			if (index) {
				rule.style.removeProperty(PAGE_INDEX_MARKER);
				this.#variableStyles.set(Number(index), rule.style);
			}
			if (rule.cssRules) this.#collectVariableStyles(rule.cssRules);
		}
	}

	async #buildFromEntries(entries, extraRules) {
		const transformer = new CssTransformer({
			rules: [...collectRules(Fragmenter.handlers), ...extraRules],
		});
		const combined = await transformer.prepare(entries);

		const sites = [];
		this.#pageData = collectAllPageData(combined, (node) => transformer.generate(node), (site) => sites.push(site));
		await this.#insertVariableRules(transformer, sites);

		transformer.apply(combined);

		await this.replace(transformer.generate(combined));
		let defaultsIndex = 0;
		// CSS Namespaces §3: @namespace must precede every rule but @charset and @import.
		while (this.cssRules[defaultsIndex] instanceof CSSNamespaceRule) defaultsIndex++;
		// First layer: authored layers and unlayered declarations override defaults.
		this.insertRule(BODY_DEFAULTS, defaultsIndex);
		this.insertRule("@layer fragmentainers-ua, pagedjs-defaults;", defaultsIndex);

		this.#collectVariableStyles(this.cssRules);
	}
}

/**
 * Fetch the entries given as hrefs, so a caller can hand `fromEntries` the
 * same mix of links and inline styles a document holds.
 *
 * @param {Array<string|Object>} entries
 * @returns {Promise<Array<{ css: string, cssBaseURL: string }>>}
 */
async function resolveEntries(entries = []) {
	const resolved = await Promise.all(entries.map(resolveEntry));
	return resolved.filter(Boolean);
}

/**
 * @param {string|{ css?: string, href?: string, cssBaseURL?: string }} entry
 * @returns {Promise<{ css: string, cssBaseURL: string }|null>|{ css: string, cssBaseURL: string }|null}
 */
function resolveEntry(entry) {
	if (!entry) return null;
	if (typeof entry === "string") return fetchStylesheet(entry);
	if (typeof entry.css === "string") {
		return { css: entry.css, cssBaseURL: entry.cssBaseURL ?? document.baseURI };
	}
	return entry.href ? fetchStylesheet(entry.href) : null;
}
