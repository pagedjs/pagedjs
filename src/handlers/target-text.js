import { pseudoFor } from "@pagedjs/fragmentainers/handlers.js";
import { Handler } from "./handler.js";
import { cssString, splitTopLevel, unquote } from "../utils/css.js";
import {
	collectReferences,
	ComposedValues,
	createWarner,
	elementSelector,
	matchOccurrences,
	sourceDeclarations,
	Stamps,
} from "./targets.js";

// Feature prefix: keeps occurrence IDs distinct from target-counter IDs in one build.
const SOURCE = /^--paged-generated-(text-\d+)-source$/;

const KEYWORDS = new Set(["content", "before", "after", "first-letter"]);

/**
 * Pseudo content is available only while the target's measurement segment is live.
 */
const DEFERRED = new Set(["before", "after"]);

/**
 * Maximum deferred retries after pass 0. The flow uses the largest requested
 * budget and stops when no handler reports changes.
 */
const PASSES = 3;

const targetTextRules = (allocate) => [
	{
		type: "function",
		match: ({ name, declaration }) =>
			declaration.property === "content" && name.toLowerCase() === "target-text",
		transform: ({ value }) => {
			const id = allocate();
			// Preserve tokens for matchRule; quoting protects typed attr() inside
			// the unsupported function from browser validation.
			return {
				value: `var(--paged-generated-${id}, "")`,
				declarations: [
					{ property: `--paged-generated-${id}-source`, value: cssString(value) },
				],
			};
		},
	},
];

/**
 * Target text (css-content-3 §2.6.3): `target-text(<target>, <keyword>)`
 * reproduces the text of the element a link points at.
 *
 * Source-text keywords resolve before measurement. Pseudo keywords are stamped
 * empty before measurement, captured while their target's segment is live
 * and stamped with that text after the layout pass; changed stamps
 * invalidate the referencing elements. A page composed before the passes ran
 * shows the settled pseudo text through its fragment container.
 */
export class TargetText extends Handler {
	/**
	 * A fresh allocator per access gives each stylesheet build its own
	 * occurrence IDs and mutable allocation state.
	 *
	 * @returns {Array<{ type: string, match: Function, transform: Function }>}
	 */
	static get rules() {
		let next = 0;
		return targetTextRules(() => `text-${next++}`);
	}

	#occurrences = [];
	#deferred = false;
	#stamps = new Stamps();
	#live = new ComposedValues();
	#warn = createWarner();

	matchRule({ rule }) {
		for (const { id, declared } of sourceDeclarations(rule, SOURCE)) {
			const parsed = parseTargetText(declared);
			if (!parsed) {
				this.#warn(`target-text: cannot read ${declared}`);
				continue;
			}

			this.#occurrences.push({
				id,
				selector: elementSelector(rule.selectorText),
				references: [],
				...parsed,
			});

			if (DEFERRED.has(parsed.keyword)) {
				this.#deferred = true;
				this.context.registerLayoutPass(PASSES);
			}
		}
	}

	/**
	 * Resolve references and source-text keywords before segmentation moves nodes
	 * out of the source root.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - Full source content.
	 * @returns {void}
	 */
	prepareContent({ content }) {
		this.#live.clear();
		if (this.#occurrences.length === 0) return;

		matchOccurrences(content, this.#occurrences);
		for (const occurrence of this.#occurrences) {
			// Null marks a deferred value that has not been read from a live target.
			occurrence.references = collectReferences(
				content,
				occurrence,
				this.#warn,
				"target-text",
			).map((reference, index) => ({ ...reference, key: `${occurrence.id}-${index}`, value: null }));

			for (const { element, target, key } of occurrence.references) {
				if (DEFERRED.has(occurrence.keyword)) {
					// Provisional stamp: a page composed before the passes needs a
					// property to read the settled value from.
					this.#write(element, occurrence.id, this.#live.stamp(key, cssString("")));
					continue;
				}
				this.#write(element, occurrence.id, cssString(target ? ownText(target, occurrence.keyword) : ""));
			}
		}
	}

	/**
	 * Capture connected targets' pseudo content; later segments remain unresolved.
	 *
	 * @returns {void}
	 */
	afterMeasure() {
		if (!this.#deferred) return;

		for (const occurrence of this.#occurrences) {
			if (!DEFERRED.has(occurrence.keyword)) continue;
			for (const reference of occurrence.references) {
				if (reference.value !== null) continue;
				if (!reference.target?.isConnected) continue;
				reference.value = pseudoText(reference.target, occurrence.keyword);
			}
		}
	}

	afterLayoutPass() {
		if (!this.#deferred) return null;

		const invalidate = [];

		for (const occurrence of this.#occurrences) {
			if (!DEFERRED.has(occurrence.keyword)) continue;
			for (const { element, key, value } of occurrence.references) {
				const live = this.#live.stamp(key, cssString(value ?? ""));
				if (this.#write(element, occurrence.id, live)) invalidate.push(element);
			}
		}

		return invalidate.length > 0 ? { invalidate } : null;
	}

	/**
	 * Record the pseudo text each reference in a composed fragment container
	 * was cloned with.
	 *
	 * @param {{ element: Element }} input - The fragment container.
	 * @returns {void}
	 */
	afterRender({ element }) {
		this.#live.compose(element);
	}

	/**
	 * Give the fragment containers composed before the passes the pseudo text
	 * the passes settled on.
	 *
	 * @returns {void}
	 */
	afterFlow() {
		this.#live.settle();
	}

	restoreContent() {
		this.#stamps.restore();
	}

	/**
	 * Release the fragment containers recorded for correction.
	 *
	 * @returns {void}
	 */
	destroy() {
		this.#live.clear();
	}

	#write(element, id, value) {
		return this.#stamps.write(element, `--paged-generated-${id}`, value);
	}
}

/** Parse a `--paged-generated-<id>-source` value back into its parts. */
function parseTargetText(declared) {
	const call = /^target-text\((.*)\)$/is.exec(unquote(declared));
	if (!call) return null;

	const args = splitTopLevel(call[1], /,/);
	if (args.length === 0 || args.length > 2) return null;

	const keyword = args[1] ? args[1].toLowerCase() : "content";
	if (!KEYWORDS.has(keyword)) return null;

	return { target: args[0], keyword };
}

function ownText(target, keyword) {
	const text = target.textContent ?? "";
	if (keyword !== "first-letter") return text;
	// First code point: CSS ::first-letter punctuation and typographic units are not modeled.
	return [...text.replace(/\s+/g, " ").trim()][0] ?? "";
}

/**
 * Read materialized pseudo text; the engine has suppressed the source's native pseudo.
 */
function pseudoText(target, keyword) {
	return pseudoFor(target, keyword)?.text ?? "";
}
