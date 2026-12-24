/**
 * An operand: a number, boolean, null, `PdfNameToken`, string as bytes, array
 * or dictionary as a Map keyed by name.
 *
 * @typedef {(number|boolean|null|PdfNameToken|Uint8Array|Array|Map<string, *>)} Operand
 */

/**
 * @typedef {object} Operation
 * @property {string} operator - `BI` stands for a whole inline image, up to and including `EI`.
 * @property {Operand[]} operands
 * @property {number} start - Offset of the first byte of the first operand.
 * @property {number} end - Offset after the last byte of the operator.
 */

// ISO 32000-1 Annex A. The compatibility operators BX and EX are left out,
// because operators that nothing defines can follow them.
const OPERATORS = new Set(`
	b B b* B* BDC BMC BT c cm CS cs d d0 d1 Do DP EMC ET f F f* G g gs h i j J K k l
	m M MP n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw
	Tz v w W W* y ' "
`.trim().split(/\s+/));

const WHITESPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS = new Set(Array.from("()<>[]{}/%", (character) => character.charCodeAt(0)));
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const ESCAPES = { n: 10, r: 13, t: 9, b: 8, f: 12 };

const [LF, CR, PERCENT, OPEN_PAREN, CLOSE_PAREN, SLASH, LESS, GREATER, OPEN_BRACKET, CLOSE_BRACKET, BACKSLASH] =
	Array.from("\n\r%()/<>[]\\", (character) => character.charCodeAt(0));

/** A name, held apart from operators and strings. */
export class PdfNameToken {
	/**
	 * @param {string} value - Name without its slash.
	 */
	constructor(value) {
		this.value = value;
	}
}

/**
 * Split a content stream into operations. The parser accepts only syntax that
 * it understands in full, so a caller can rely on the offsets it returns.
 *
 * @param {Uint8Array} bytes - Decoded content stream.
 * @returns {Operation[]}
 * @throws {SyntaxError} When any part of the stream is malformed or unknown.
 */
export function parseContentStream(bytes) {
	const parser = new Parser(bytes);
	const operations = [];
	for (let operation = parser.next(); operation; operation = parser.next()) operations.push(operation);
	return operations;
}

class Parser {
	#bytes;
	#position;

	constructor(bytes, position = 0) {
		this.#bytes = bytes;
		this.#position = position;
	}

	/**
	 * @returns {Operation|null} Null at the end of the stream.
	 */
	next() {
		this.#skipSpace();
		const start = this.#position;
		const operands = [];
		while (this.#position < this.#bytes.length) {
			if (this.#atOperand()) {
				operands.push(this.#operand());
			} else {
				const word = this.#word();
				if (word === "true" || word === "false") operands.push(word === "true");
				else if (word === "null") operands.push(null);
				else if (word === "BI" && !operands.length) return this.#inlineImage(start);
				else if (OPERATORS.has(word)) return { operator: word, operands, start, end: this.#position };
				else this.#fail(`unknown operator ${word}`);
			}
			this.#skipSpace();
		}
		if (operands.length) this.#fail("operands without an operator");
		return null;
	}

	#fail(reason) {
		throw new SyntaxError(`${reason} at byte ${this.#position}`);
	}

	#skipSpace() {
		const bytes = this.#bytes;
		while (this.#position < bytes.length) {
			if (bytes[this.#position] === PERCENT) {
				while (this.#position < bytes.length && bytes[this.#position] !== LF && bytes[this.#position] !== CR) {
					this.#position++;
				}
			} else if (WHITESPACE.has(bytes[this.#position])) {
				this.#position++;
			} else {
				return;
			}
		}
	}

	#atOperand() {
		const byte = this.#bytes[this.#position];
		return DELIMITERS.has(byte) || (byte >= 0x30 && byte <= 0x39) || byte === 0x2b || byte === 0x2d || byte === 0x2e;
	}

	#operand() {
		const bytes = this.#bytes;
		switch (bytes[this.#position]) {
			case SLASH:
				this.#position++;
				return new PdfNameToken(this.#regular().replace(/#([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
			case OPEN_PAREN:
				return this.#literalString();
			case LESS:
				return bytes[this.#position + 1] === LESS ? this.#dictionary() : this.#hexString();
			case OPEN_BRACKET:
				return this.#array();
			default: {
				const word = this.#regular();
				if (!NUMBER.test(word)) this.#fail(`unexpected ${word || String.fromCharCode(bytes[this.#position])}`);
				return Number(word);
			}
		}
	}

	#value() {
		this.#skipSpace();
		if (this.#position >= this.#bytes.length) this.#fail("unexpected end");
		if (this.#atOperand()) return this.#operand();
		const word = this.#word();
		if (word === "null") return null;
		if (word !== "true" && word !== "false") this.#fail(`unexpected ${word}`);
		return word === "true";
	}

	#regular() {
		const start = this.#position;
		while (this.#position < this.#bytes.length && !WHITESPACE.has(this.#bytes[this.#position]) &&
			!DELIMITERS.has(this.#bytes[this.#position])) {
			this.#position++;
		}
		return String.fromCharCode(...this.#bytes.subarray(start, this.#position));
	}

	#word() {
		return this.#regular() || this.#fail("unexpected delimiter");
	}

	#array() {
		this.#position++;
		const items = [];
		for (;;) {
			this.#skipSpace();
			if (this.#bytes[this.#position] === CLOSE_BRACKET) {
				this.#position++;
				return items;
			}
			items.push(this.#value());
		}
	}

	#dictionary() {
		this.#position += 2;
		const entries = new Map();
		for (;;) {
			this.#skipSpace();
			if (this.#bytes[this.#position] === GREATER && this.#bytes[this.#position + 1] === GREATER) {
				this.#position += 2;
				return entries;
			}
			this.#entry(entries);
		}
	}

	#entry(entries) {
		const key = this.#value();
		if (!(key instanceof PdfNameToken)) this.#fail("dictionary key is not a name");
		entries.set(key.value, this.#value());
	}

	#hexString() {
		const start = ++this.#position;
		while (this.#position < this.#bytes.length && this.#bytes[this.#position] !== GREATER) this.#position++;
		if (this.#position >= this.#bytes.length) this.#fail("unterminated string");
		const digits = Array.from(this.#bytes.subarray(start, this.#position++))
			.filter((byte) => !WHITESPACE.has(byte))
			.map((byte) => String.fromCharCode(byte))
			.join("");
		if (/[^\da-f]/i.test(digits)) this.#fail("invalid hexadecimal string");
		// ISO 32000-1 §7.3.4.3: a missing last digit is zero.
		return Uint8Array.from(digits.match(/..?/g) ?? [], (pair) => parseInt(pair.padEnd(2, "0"), 16));
	}

	#literalString() {
		const bytes = this.#bytes;
		const string = [];
		let depth = 1;
		this.#position++;
		while (this.#position < bytes.length) {
			let byte = bytes[this.#position++];
			if (byte === BACKSLASH) {
				byte = this.#escape();
				if (byte !== undefined) string.push(byte);
				continue;
			}
			if (byte === OPEN_PAREN) depth++;
			if (byte === CLOSE_PAREN && --depth === 0) return Uint8Array.from(string);
			if (byte === CR) {
				// ISO 32000-1 §7.3.4.2: every end-of-line marker reads as a line feed.
				if (bytes[this.#position] === LF) this.#position++;
				byte = LF;
			}
			string.push(byte);
		}
		return this.#fail("unterminated string");
	}

	#escape() {
		const bytes = this.#bytes;
		const byte = bytes[this.#position++];
		if (byte === LF) return undefined;
		if (byte === CR) {
			if (bytes[this.#position] === LF) this.#position++;
			return undefined;
		}
		if (byte >= 0x30 && byte <= 0x37) {
			let code = byte - 0x30;
			for (let digits = 1; digits < 3 && bytes[this.#position] >= 0x30 && bytes[this.#position] <= 0x37; digits++) {
				code = code * 8 + bytes[this.#position++] - 0x30;
			}
			return code & 0xff;
		}
		return ESCAPES[String.fromCharCode(byte)] ?? byte;
	}

	#inlineImage(start) {
		const bytes = this.#bytes;
		const entries = new Map();
		for (this.#skipSpace(); this.#position < bytes.length && bytes[this.#position] === SLASH; this.#skipSpace()) {
			this.#entry(entries);
		}
		if (this.#word() !== "ID") this.#fail("inline image without data");
		if (!WHITESPACE.has(bytes[this.#position])) this.#fail("inline image data without a separator");

		// The data can contain EI, so its end is the first one that an operation follows.
		for (let end = this.#position + 1; end + 1 < bytes.length; end++) {
			if (bytes[end] !== 0x45 || bytes[end + 1] !== 0x49 || !WHITESPACE.has(bytes[end - 1])) continue;
			if (end + 2 < bytes.length && !WHITESPACE.has(bytes[end + 2])) continue;
			try {
				new Parser(bytes, end + 2).next();
			} catch {
				continue;
			}
			this.#position = end + 2;
			return { operator: "BI", operands: [entries], start, end: this.#position };
		}
		return this.#fail("inline image without an end");
	}
}
