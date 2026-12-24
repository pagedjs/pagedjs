/**
 * A point in page coordinates.
 *
 * @typedef {[number, number]} Point
 */

/**
 * Something that a content stream paints, or a boundary that marked content
 * should not cross: a saved graphics state or another marked-content sequence.
 *
 * @typedef {object} Piece
 * @property {"boundary"|"graphic"|"object"|"text"} type - An object is an image or a form.
 * @property {number} start - Offset in the content stream.
 * @property {number} end
 * @property {Point} [origin] - Where the piece starts. A text object without text has none.
 * @property {boolean} tagged - Whether the piece is in a marked-content sequence.
 * @property {string} [shown] - The strings of a text object, as the font's hexadecimal codes.
 * @property {string} [name] - Resource name of an object.
 * @property {number[]} [matrix] - Transformation in effect for an object.
 */

const words = (list) => new Set(list.split(" "));

// ISO 32000-1 Annex A, as far as Chromium writes them.
const PATH = words("m l c v y h re W W*");
const PAINT = words("S f f* B B*");
const TEXT = words("Tf BMC BDC EMC");
const STATE = words("gs rg RG cs CS scn SCN");

// ISO 32000-1 §7.2 and §7.3: space, or a name, string, delimiter, number or operator.
const TOKEN = /\s+|\/[^\s()<>[\]{}/%]*|\([^\\()]*(?:\\[^][^\\()]*)*\)|<[\da-f]*>|<<|>>|[[\]]|[-+.\d]+|([a-z]+\*?)/iy;

/**
 * Find what a content stream paints. It reads only what Chromium writes.
 *
 * @param {string} content - Decoded content stream with a character for each byte.
 * @param {number[]} matrix - From the stream's coordinates to the page's.
 * @returns {Generator<Piece>} Pieces in painting order.
 * @throws {SyntaxError} At content that it does not know.
 */
export function* readPieces(content, matrix) {
	const saved = [];
	let sequences = 0;
	let path = null;
	let text = null;
	let line = null;
	for (const { operator, operands, start, end } of readOperations(content)) {
		const unexpected = () => new SyntaxError(`unexpected ${operator} at byte ${start}`);
		const piece = { type: "boundary", start, end, tagged: sequences > 0 };
		if (text) {
			if (operator === "ET") {
				yield { ...piece, ...text };
				text = null;
			} else if (operator === "Tm") {
				line = multiply(operands.map(Number), matrix);
			} else if (operator === "Td") {
				line = multiply([1, 0, 0, 1, ...operands.map(Number)], line);
			} else if (operator === "Tj") {
				text.origin ??= line.slice(4);
				text.shown += operands[0];
			} else if (!TEXT.has(operator) || operands.includes("/MCID")) {
				throw unexpected();
			}
		} else if (PATH.has(operator)) {
			path ??= { type: "graphic", start, origin: multiply([1, 0, 0, 1, ...operands.map(Number)], matrix).slice(4) };
		} else if (path) {
			if (PAINT.has(operator)) yield { ...piece, ...path };
			else if (operator !== "n") throw unexpected();
			path = null;
		} else if (operator === "BT") {
			text = { type: "text", start, shown: "" };
		} else if (operator === "Do") {
			yield { ...piece, type: "object", origin: matrix.slice(4), name: operands[0].slice(1), matrix };
		} else if (operator === "cm") {
			matrix = multiply(operands.map(Number), matrix);
		} else if (operator === "q") {
			saved.push(matrix);
			yield piece;
		} else if (operator === "Q" && saved.length) {
			matrix = saved.pop();
			yield piece;
		} else if (operator === "BMC" || operator === "BDC") {
			sequences++;
			yield piece;
		} else if (operator === "EMC" && sequences) {
			sequences--;
			yield piece;
		} else if (!STATE.has(operator)) {
			throw unexpected();
		}
	}
}

function* readOperations(content) {
	let operands = [];
	let start;
	for (let end = 0; end < content.length;) {
		TOKEN.lastIndex = end;
		const [token, operator] = TOKEN.exec(content) ?? [];
		if (!token) throw new SyntaxError(`unexpected content at byte ${end}`);
		if (token.trim()) start ??= end;
		end += token.length;
		if (operator) {
			yield { operator, operands, start, end };
			operands = [];
			start = undefined;
		} else if (token.trim()) {
			operands.push(token);
		}
	}
}

/**
 * @param {number[]} first - Transformation applied first.
 * @param {number[]} second
 * @returns {number[]}
 */
export function multiply([a, b, c, d, e, f], [g, h, i, j, k, l]) {
	return [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l];
}
