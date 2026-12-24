import { PdfStream } from "@libpdf/core";

/** @import { PdfDict, PdfObject, PdfRef } from "@libpdf/core" */

const REPLACEMENT = "\uFFFD";

/**
 * Read the Unicode text of strings shown in a font through the font's
 * ToUnicode CMap, ISO 32000-1 §9.10.3.
 */
export class FontDecoder {
	#characters = new Map();
	#codeLength;

	/**
	 * @param {PdfDict} font
	 * @param {function(PdfRef): (PdfObject|null)} resolve - Looks up an indirect object.
	 */
	constructor(font, resolve) {
		this.#codeLength = font.getName("Subtype", resolve)?.value === "Type0" ? 2 : 1;
		const cmap = font.get("ToUnicode", resolve);
		if (cmap instanceof PdfStream) this.#read(Buffer.from(cmap.getDecodedData()).toString("latin1"));
	}

	#read(cmap) {
		const [, first] = cmap.match(/begincodespacerange\s*<([\da-f]+)>/i) ?? [];
		if (first) this.#codeLength = first.length / 2;
		for (const [, body] of cmap.matchAll(/beginbfchar(.*?)endbfchar/gs)) {
			for (const [, code, text] of body.matchAll(/<([\da-f]+)>\s*<([\da-f\s]*)>/gi)) {
				this.#characters.set(parseInt(code, 16), decodeUTF16(text));
			}
		}
		for (const [, body] of cmap.matchAll(/beginbfrange(.*?)endbfrange/gs)) {
			for (const [, low, high, text, list] of body.matchAll(/<([\da-f]+)>\s*<([\da-f]+)>\s*(?:<([\da-f\s]*)>|\[(.*?)\])/gis)) {
				this.#readRange(parseInt(low, 16), parseInt(high, 16), text, list);
			}
		}
	}

	#readRange(low, high, text, list) {
		const items = list && Array.from(list.matchAll(/<([\da-f\s]*)>/gi), ([, item]) => decodeUTF16(item));
		const base = text === undefined ? "" : decodeUTF16(text);
		const last = base.charCodeAt(base.length - 1);
		// A code has at most four bytes, but a simple or Identity font uses no more than two.
		for (let code = low; code <= Math.min(high, 0xffff); code++) {
			const character = items ? items[code - low] : base.slice(0, -1) + String.fromCharCode(last + code - low);
			if (character) this.#characters.set(code, character);
		}
	}

	/**
	 * @param {Uint8Array} bytes - String operand of a text-showing operator.
	 * @returns {string} U+FFFD stands for each code without a mapping.
	 */
	decode(bytes) {
		let text = "";
		for (let index = 0; index < bytes.length; index += this.#codeLength) {
			let code = 0;
			for (const byte of bytes.subarray(index, index + this.#codeLength)) code = code * 256 + byte;
			text += this.#characters.get(code) ?? REPLACEMENT;
		}
		return text;
	}
}

function decodeUTF16(hex) {
	return Buffer.from(hex.replace(/\s/g, ""), "hex").swap16().toString("utf16le");
}
