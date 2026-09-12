import { LayoutHandler, pseudoFor } from "@pagedjs/fragmentainers/handlers.js";
import { cssString, splitTopLevel, unquote } from "../utils/css.js";
import {
	collectReferences,
	createWarner,
	elementSelector,
	sourceDeclarations,
	Stamps,
} from "./targets.js";

// Feature prefix: keeps occurrence IDs distinct from target-counter IDs in one build.
const SOURCE = /^--paged-generated-(text-\d+)-source$/;

const MODES = new Set(["content", "before", "after", "first-letter"]);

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
 * Target text (css-content-3 §2.6.3): `target-text(<target>, <mode>)`
 * reproduces the text of the element a link points at.
 *
 * Source-text modes resolve before measurement. Pseudo modes are captured
 * while their target's segment is live and stamped after the layout pass;
 * changed stamps invalidate the referencing elements.
 */
export class TargetText extends LayoutHandler {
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
	#warn = createWarner();

	resetRules() {
		this.#occurrences = [];
		this.#deferred = false;
	}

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

			if (DEFERRED.has(parsed.mode)) {
				this.#deferred = true;
				this.context.registerLayoutPass(PASSES);
			}
		}
	}

	/**
	 * Resolve references and source-text modes before segmentation moves nodes
	 * out of the source root.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - Full source content.
	 * @returns {void}
	 */
	prepareContent({ content }) {
		for (const occurrence of this.#occurrences) {
			// Null marks a deferred value that has not been read from a live target.
			occurrence.references = collectReferences(
				content,
				occurrence,
				this.#warn,
				"target-text",
			).map((reference) => ({ ...reference, value: null }));

			if (DEFERRED.has(occurrence.mode)) continue;
			for (const { element, target } of occurrence.references) {
				this.#write(element, occurrence.id, target ? ownText(target, occurrence.mode) : "");
			}
		}
	}

	/**
	 * Capture connected targets' pseudo content; later segments remain unresolved.
	 *
	 * @returns {void}
	 */
	afterMeasurement() {
		if (!this.#deferred) return;

		for (const occurrence of this.#occurrences) {
			if (!DEFERRED.has(occurrence.mode)) continue;
			for (const reference of occurrence.references) {
				if (reference.value !== null) continue;
				if (!reference.target?.isConnected) continue;
				reference.value = pseudoText(reference.target, occurrence.mode);
			}
		}
	}

	afterLayoutPass() {
		if (!this.#deferred) return null;

		const invalidate = [];

		for (const occurrence of this.#occurrences) {
			if (!DEFERRED.has(occurrence.mode)) continue;
			for (const { element, value } of occurrence.references) {
				if (this.#write(element, occurrence.id, value ?? "")) invalidate.push(element);
			}
		}

		return invalidate.length > 0 ? { invalidate } : null;
	}

	restoreContent() {
		this.#stamps.restore();
	}

	#write(element, id, value) {
		return this.#stamps.write(element, `--paged-generated-${id}`, cssString(value));
	}
}

/** Parse a `--paged-generated-<id>-source` value back into its parts. */
function parseTargetText(declared) {
	const call = /^target-text\((.*)\)$/is.exec(unquote(declared));
	if (!call) return null;

	const args = splitTopLevel(call[1], /,/);
	if (args.length === 0 || args.length > 2) return null;

	const mode = args[1] ? args[1].toLowerCase() : "content";
	if (!MODES.has(mode)) return null;

	return { target: args[0], mode };
}

function ownText(target, mode) {
	const text = target.textContent ?? "";
	if (mode !== "first-letter") return text;
	// First code point: CSS ::first-letter punctuation and typographic units are not modeled.
	return [...text.replace(/\s+/g, " ").trim()][0] ?? "";
}

/**
 * Read materialized pseudo text; the engine has suppressed the source's native pseudo.
 */
function pseudoText(target, mode) {
	return pseudoFor(target, mode)?.text ?? "";
}
