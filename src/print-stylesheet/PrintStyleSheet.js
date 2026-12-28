import { Fragmenter, HandlerList, PageResolver } from "@pagedjs/fragmentainers";
import { CssTransformer } from "@pagedjs/css-transformer";
import { collectAllPageData, resolvePageContextData } from "./utils/pageData.js";
import { buildPagedVariableDeclarations } from "./utils/buildPagedVariableRules.js";
import { buildPagedSelector } from "./utils/pagedSelector.js";
import { collectRules } from "./utils/collectRules.js";
import { testsPageSize } from "./utils/printMedia.js";
import { pageSizeMediaRules } from "./rules/atMedia.js";
import { fetchStylesheet, loadStylesheets } from "./utils/loadStylesheets.js";

const BODY_DEFAULTS = "@layer pagedjs-defaults { body { margin: 0; padding: 0; } }";
// Carries each variable rule's page-data index from the AST into the built
// sheet, where `#collectVariableStyles` reads and removes it.
const PAGE_INDEX_MARKER = "--paged-page-index";

/**
 * @typedef {string|{ css: string, cssBaseURL?: string }|{ href: string }|Record<string, string>} StylesheetEntry
 */

/**
 * Handler classes added to the registered ones, or a function that is given a
 * copy of the registered list and returns the list to use. The `handlers`
 * option of `Fragmenter` takes the same value; pass both the same one, so that
 * a handler's rules and hooks run together.
 *
 * @typedef {Array<typeof import("@pagedjs/fragmentainers").LayoutHandler>
 *   | ((list: HandlerList) => Iterable<typeof import("@pagedjs/fragmentainers").LayoutHandler>)} HandlersOption
 */

/**
 * A constructed stylesheet that rewrites authored print CSS for paged
 * components and preserves its extracted page descriptors.
 */
export class PrintStyleSheet extends CSSStyleSheet {
	#pageData = [];
	/** @type {Map<import("./utils/pageData.js").PageRule, CSSStyleDeclaration>} Page rule to its variable rule's style. */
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
	 * @param {HandlersOption} [options.handlers] - Handlers whose rules apply.
	 * @param {Array<Object>} [options.rules] - Extra transformer rules,
	 *   appended after the ones the handlers contribute.
	 * @returns {Promise<PrintStyleSheet>}
	 */
	static async fromText(cssText, baseURL, options) {
		const base = baseURL ?? document.baseURI;
		return PrintStyleSheet.fromEntries([{ css: cssText, cssBaseURL: base }], options);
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
	 * @param {HandlersOption} [options.handlers] - Handlers whose rules apply.
	 * @param {Array<Object>} [options.rules] - Extra transformer rules,
	 *   appended after the ones the handlers contribute.
	 * @returns {Promise<PrintStyleSheet>}
	 */
	static async fromDocument(options = {}) {
		const { handlers, rules, ...loadOptions } = options;
		const entries = await loadStylesheets(loadOptions);
		return PrintStyleSheet.fromEntries(entries, { handlers, rules });
	}

	/**
	 * Build a sheet from a list of stylesheets, concatenated in order.
	 * @param {StylesheetEntry[]} entries
	 *   URLs, `{ href }`, `{ css, cssBaseURL }` or `{ [url]: css }`.
	 *   `cssBaseURL` defaults to `document.baseURI`.
	 *   Entries that fail to fetch are warned about and skipped.
	 * @param {Object} [options]
	 * @param {HandlersOption} [options.handlers] - Handlers whose rules apply.
	 * @param {Array<Object>} [options.rules] - Extra transformer rules,
	 *   appended after the ones the handlers contribute.
	 * @returns {Promise<PrintStyleSheet>}
	 */
	static async fromEntries(entries, { handlers, rules = [] } = {}) {
		const sheet = new PrintStyleSheet();
		const resolved = await resolveEntries(entries);
		await sheet.#buildFromEntries(resolved, [
			...collectRules(HandlerList.resolve(Fragmenter.handlers, handlers)),
			...rules,
		]);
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
	 * Resolve page sizes, bleeds, margins, padding and borders against the
	 * publication root once its styles are adopted, with lengths in pixels, and
	 * rewrite the `--paged-*` variable rules to match.
	 * @param {CSSStyleDeclaration} rootStyle Computed publication root style.
	 * @returns {void}
	 */
	resolvePageContext(rootStyle) {
		const previous = this.#pageData;
		const kept = new Set(previous);
		for (const [rule, style] of this.#variableStyles) {
			if (!kept.has(rule)) {
				style.cssText = "";
				this.#variableStyles.delete(rule);
			}
		}
		this.#pageData = resolvePageContextData(previous, rootStyle);
		const next = new Map();
		for (let i = 0; i < this.#pageData.length; i++) {
			const rule = this.#pageData[i];
			const declarations = buildPagedVariableDeclarations(rule);
			let style = this.#variableStyles.get(previous[i]);
			if (style) {
				style.cssText = declarations.join(" ");
			} else if (declarations.length) {
				const pos = this.insertRule(`${buildPagedSelector(rule)} { ${declarations.join(" ")} }`, this.cssRules.length);
				style = this.cssRules[pos].style;
			}
			if (style) next.set(rule, style);
		}
		this.#variableStyles = next;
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
			// Chromium returns "unset" for any custom property of a rule with `all: unset`.
			const index = parseInt(rule.style?.getPropertyValue(PAGE_INDEX_MARKER), 10);
			if (index >= 0) {
				rule.style.removeProperty(PAGE_INDEX_MARKER);
				const pageRule = this.#pageData[index];
				if (pageRule) this.#variableStyles.set(pageRule, rule.style);
			}
			if (rule.cssRules) this.#collectVariableStyles(rule.cssRules);
		}
	}

	/**
	 * Decide the media queries that test the page's size against the default
	 * page. CSS Page 3 §7.1 has them assume the paper that would be used
	 * without any `@page`, which a preview doesn't know.
	 * @param {CssTransformer} transformer
	 * @param {import("css-tree").StyleSheet} ast Prepared stylesheet, changed in place.
	 * @returns {void}
	 */
	#decidePageSizeQueries(transformer, ast) {
		const generate = (node) => transformer.generate(node);
		let probe;
		const matchesFeature = (feature) => {
			probe ??= createPageProbe(defaultPageSize(ast, generate));
			return probe.matches(feature);
		};
		try {
			new CssTransformer({ rules: pageSizeMediaRules(matchesFeature, generate) }).apply(ast);
		} finally {
			probe?.remove();
		}
	}

	async #buildFromEntries(entries, rules) {
		const transformer = new CssTransformer({ rules });
		const combined = await transformer.prepare(entries);
		this.#decidePageSizeQueries(transformer, combined);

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
 * The size of an unnamed page without pseudo-classes, as the flow resolves it.
 * A `size` inside a query on the page's size is left out, since it depends on
 * the answer.
 *
 * @param {import("css-tree").StyleSheet} ast
 * @param {(node: import("css-tree").CssNode) => string} generate
 * @returns {{ width: number, height: number }} CSS pixels.
 */
function defaultPageSize(ast, generate) {
	const pages = collectAllPageData(ast, generate, undefined, (query) => testsPageSize(generate(query)));
	const resolver = new PageResolver(pages.filter(({ name, pseudo, nth }) => !name && !pseudo.length && !nth));
	return resolver.resolveSize(resolver.cascadeRules(resolver.pageRules).size);
}

/**
 * Insert a hidden container the size of the page, whose container queries
 * answer for the page's size.
 *
 * @param {{ width: number, height: number }} size
 * @returns {{ matches: (feature: string) => boolean|null, remove: () => void }}
 */
function createPageProbe({ width, height }) {
	const host = document.createElement("div");
	// `!important` against author rules such as `div { max-width: 100% }`.
	host.style.cssText = `all: initial !important; position: fixed !important; visibility: hidden !important; container-type: size !important; width: ${width}px !important; height: ${height}px !important;`;
	const target = document.createElement("span");
	const sheet = new CSSStyleSheet();
	const root = host.attachShadow({ mode: "closed" });
	root.adoptedStyleSheets = [sheet];
	root.append(target);
	document.documentElement.append(host);
	const viewportUnits = {
		w: width / 100,
		h: height / 100,
		i: width / 100,
		b: height / 100,
		min: Math.min(width, height) / 100,
		max: Math.max(width, height) / 100,
	};
	return {
		matches(feature) {
			// Media Queries 4 §1.3: `rem`/`rlh` use initial values (the probe's `em`/`lh`),
			// and viewport units refer to the page rather than the browser viewport.
			const query = feature
				.replace(/(\d)r(em|lh)(?![\w-])/gi, "$1$2")
				.replace(/(?<!\w)(\d+(?:\.\d+)?|\.\d+)[sld]?v(w|h|i|b|min|max)(?![\w-])/gi,
					(_, n, axis) => `${Number(n) * viewportUnits[axis.toLowerCase()]}px`);
			sheet.replaceSync(`@container ${query} { span { display: block } } @container not ${query} { span { display: inline-block } }`);
			const { display } = getComputedStyle(target);
			return display === "block" ? true : display === "inline-block" ? false : null;
		},
		remove: () => host.remove(),
	};
}

/**
 * Fetch the entries given as hrefs, so a caller can hand `fromEntries` the
 * same mix of links and inline styles a document holds.
 *
 * @param {StylesheetEntry[]} entries
 * @returns {Promise<Array<{ css: string, cssBaseURL: string }>>}
 */
async function resolveEntries(entries = []) {
	const sheets = [];
	for (const entry of entries) {
		if (!entry) continue;
		if (typeof entry === "string") {
			sheets.push(fetchStylesheet(entry));
		} else if (typeof entry.css === "string") {
			sheets.push({ css: entry.css, cssBaseURL: entry.cssBaseURL ?? document.baseURI });
		} else if (entry.href) {
			sheets.push(fetchStylesheet(entry.href));
		} else {
			for (const [url, css] of Object.entries(entry)) {
				const base = URL.parse(url, document.baseURI);
				if (base && typeof css === "string") sheets.push({ css, cssBaseURL: base.href });
			}
		}
	}
	return (await Promise.all(sheets)).filter(Boolean);
}
