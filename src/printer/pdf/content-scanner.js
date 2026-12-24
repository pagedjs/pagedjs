import { PdfNameToken } from "./content-stream.js";

/** @import { FontDecoder } from "./text-decoder.js" */
/** @import { Operand, Operation } from "./content-stream.js" */

/**
 * A point in page coordinates.
 *
 * @typedef {[number, number]} Point
 */

/**
 * @typedef {object} Text
 * @property {string} text
 * @property {Point[]} origins - Where each string starts.
 */

/**
 * Something a content stream paints: a path, an image, a shading, a form or a
 * whole text object.
 *
 * @typedef {object} Piece
 * @property {"graphic"|"form"|"text"} type
 * @property {number} start - Offset in the content stream.
 * @property {number} end
 * @property {boolean} marked - Whether a marked-content sequence covers any of
 *   it, other than the spans that Chromium puts inside a text object.
 * @property {boolean} tagged - Whether any of it is tagged content or an artifact.
 * @property {string} [name] - Resource name of a form or image.
 * @property {number[]} [matrix] - Transformation in effect for a form.
 * @property {Point} [origin] - Where a graphic, form or image starts.
 * @property {Text} [untagged] - Text in no tag and no artifact.
 * @property {Text} [content] - Text in tagged content.
 */

/**
 * @typedef {object} Resources
 * @property {function(string): (FontDecoder|null)} font - Looks up a font by name.
 * @property {function(string): {mcid: boolean, actualText: (string|null)}} properties - Looks
 *   up a property list by name.
 */

/** @type {number[]} */
export const IDENTITY = [1, 0, 0, 1, 0, 0];

const PATH = new Set(["m", "l", "c", "v", "y", "h", "re", "W", "W*"]);
const PAINT = new Set(["S", "s", "f", "F", "f*", "B", "B*", "b", "b*"]);
const SHOW = new Set(["Tj", "TJ", "'", "\""]);

/**
 * Find what a content stream paints and how it is marked.
 *
 * @param {Operation[]} operations
 * @param {number[]} matrix - From the stream's coordinates to the page's.
 * @param {Resources} resources
 * @returns {Array<Piece|null>} In painting order. Null stands for each operator
 *   that a marked-content sequence around the pieces beside it would cross.
 * @throws {SyntaxError} When the operators are not nested as ISO 32000-1 requires.
 */
export function scanContent(operations, matrix, resources) {
	const pieces = [];
	const sequences = [];
	const saved = [];
	let state = { matrix, font: null, leading: 0 };
	let path = null;
	let object = null;

	function paint(type, start, end, details) {
		if (object) throw new SyntaxError(`${type} inside a text object`);
		pieces.push({
			type, start, end, marked: sequences.length > 0, tagged: sequences.some(({ tagged }) => tagged), ...details,
		});
	}

	for (const { operator, operands, start, end } of operations) {
		if (PATH.has(operator)) {
			path ??= { start, origin: point(operands, state.matrix) };
			continue;
		}
		if (path !== null) {
			if (PAINT.has(operator)) paint("graphic", path.start, end, { origin: path.origin });
			else if (operator !== "n") throw new SyntaxError(`${operator} inside a path`);
			path = null;
			continue;
		}
		if (SHOW.has(operator)) {
			if (!object) throw new SyntaxError(`${operator} outside a text object`);
			object.show(operator, operands, state, sequences);
			continue;
		}
		switch (operator) {
			case "q":
				if (object) throw new SyntaxError("q inside a text object");
				saved.push({ ...state });
				pieces.push(null);
				break;
			case "Q":
				if (object || !saved.length) throw new SyntaxError("unexpected Q");
				state = saved.pop();
				pieces.push(null);
				break;
			case "cm":
				state.matrix = multiply(numbers(operands, 6), state.matrix);
				break;
			case "Tf":
				state.font = resources.font(name(operands[0]));
				break;
			case "TL":
				[state.leading] = numbers(operands, 1);
				break;
			case "sh":
			case "BI":
				paint("graphic", start, end, { origin: point([0, 0], state.matrix) });
				break;
			case "Do":
				paint("form", start, end, {
					name: name(operands[0]), matrix: state.matrix, origin: point([0, 0], state.matrix),
				});
				break;
			case "BMC":
			case "BDC":
				sequences.push(sequence(operands, resources, object));
				if (!object) pieces.push(null);
				break;
			case "EMC":
				if (!sequences.length) throw new SyntaxError("EMC without BMC");
				if (sequences.at(-1).object !== object) throw new SyntaxError("marked content crosses a text object");
				object?.close(sequences.at(-1));
				sequences.pop();
				if (!object) pieces.push(null);
				break;
			case "BT":
				if (object) throw new SyntaxError("nested text object");
				object = new TextObject(start);
				break;
			case "ET": {
				if (!object) throw new SyntaxError("ET without BT");
				if (sequences.at(-1)?.object === object) throw new SyntaxError("marked content crosses a text object");
				const { start: first, tagged, untagged, content } = object;
				object = null;
				paint("text", first, end, { untagged, content });
				pieces.at(-1).tagged ||= tagged;
				break;
			}
			default:
				object?.position(operator, operands, state);
		}
	}
	if (path !== null || object || saved.length || sequences.length) throw new SyntaxError("unfinished content");
	return pieces;
}

class TextObject {
	#line = IDENTITY;
	#matrix = IDENTITY;

	constructor(start) {
		this.start = start;
		this.tagged = false;
		this.untagged = { text: "", origins: [] };
		this.content = { text: "", origins: [] };
	}

	position(operator, operands, state) {
		if (operator === "Td" || operator === "TD") {
			const [x, y] = numbers(operands, 2);
			if (operator === "TD") state.leading = -y;
			this.#move(x, y);
		} else if (operator === "Tm") {
			this.#line = this.#matrix = numbers(operands, 6);
		} else if (operator === "T*") {
			this.#move(0, -state.leading);
		}
	}

	#move(x, y) {
		this.#line = this.#matrix = multiply([1, 0, 0, 1, x, y], this.#line);
	}

	show(operator, operands, state, sequences) {
		if (operator === "'" || operator === "\"") this.#move(0, -state.leading);
		const shown = operands.at(-1);
		const strings = (Array.isArray(shown) ? shown : [shown]).filter((item) => item instanceof Uint8Array);
		const decoded = strings.map((string) => state.font?.decode(string) ?? "\uFFFD".repeat(string.length)).join("");
		if (!decoded) return;

		const tagged = sequences.some((item) => item.tagged);
		this.tagged ||= tagged;
		const target = tagged ? this.content : this.untagged;
		// Glyph widths are not tracked, so strings that follow without a move share an origin.
		const [, , , , x, y] = multiply(this.#matrix, state.matrix);
		target.origins.push([x, y]);
		const replaced = sequences.find((item) => item.actualText !== null);
		if (!replaced) {
			target.text += decoded;
		} else if (!replaced.used) {
			replaced.used = true;
			target.text += replaced.actualText;
		}
	}

	// ISO 32000-1 §14.8.2.3.3: the strings in ReversedChars run backwards.
	close({ reversed, from, tagged }) {
		if (!reversed || tagged) return;
		const { text } = this.untagged;
		this.untagged.text = text.slice(0, from) + Array.from(text.slice(from)).reverse().join("");
	}
}

function sequence([tag, properties], resources, object) {
	if (properties !== undefined && !(properties instanceof PdfNameToken) && !(properties instanceof Map)) {
		throw new SyntaxError("expected a property list");
	}
	const { mcid, actualText } = properties instanceof PdfNameToken
		? resources.properties(properties.value)
		: { mcid: properties?.has("MCID") ?? false, actualText: textString(properties?.get("ActualText")) };
	return {
		object,
		tagged: mcid || name(tag) === "Artifact",
		actualText,
		reversed: name(tag) === "ReversedChars",
		from: object?.untagged.text.length,
		used: false,
	};
}

function textString(bytes) {
	if (!(bytes instanceof Uint8Array)) return null;
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
	return Buffer.from(bytes).toString("latin1");
}

function name(operand) {
	if (!(operand instanceof PdfNameToken)) throw new SyntaxError("expected a name");
	return operand.value;
}

function numbers(operands, count) {
	if (operands.length !== count || operands.some((operand) => typeof operand !== "number")) {
		throw new SyntaxError(`expected ${count} numbers`);
	}
	return operands;
}

function point([x, y], matrix) {
	return multiply([1, 0, 0, 1, x, y], matrix).slice(4);
}

/**
 * @param {number[]} first - Transformation applied first.
 * @param {number[]} second
 * @returns {number[]}
 */
export function multiply([a, b, c, d, e, f], [g, h, i, j, k, l]) {
	return [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l];
}
