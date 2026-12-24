import { deflateSync } from "node:zlib";
import { PdfArray, PdfDict, PdfName, PdfRef, PdfStream } from "@libpdf/core";
import { IDENTITY, multiply, scanContent } from "./content-scanner.js";
import { parseContentStream } from "./content-stream.js";
import { FontDecoder } from "./text-decoder.js";

/** @import { PDF, PDFPage } from "@libpdf/core" */
/** @import { Artifact, Rect } from "../browser.js" */
/** @import { Piece, Text } from "./content-scanner.js" */

/**
 * A page's content or a form, with the forms it draws in `form` on their pieces.
 *
 * @typedef {object} Content
 * @property {Part[]} parts
 * @property {Array<Piece|null>} pieces
 * @property {boolean} tagged - Whether it holds tagged content or artifacts.
 */

/**
 * @typedef {object} Part
 * @property {PdfStream} stream
 * @property {number} offset - Offset of the stream in the joined content.
 * @property {number} length
 */

/**
 * @typedef {object} ArtifactReport
 * @property {string[]} untagged - Untagged text that matches no known page furniture.
 * @property {string[]} tagged - Margin box text that Chromium tagged as content.
 * @property {string[]} unread - Reasons that content was left as it was.
 */

// Chromium rounds positions, in points.
const TOLERANCE = 1;

// Layout can add hyphens at line breaks. The others are invisible.
const IGNORED = /[\s\u00AD\u200B-\u200F\u2010\u202A-\u202E\u2060-\u2069\uFEFF-]/g;

/**
 * Marks content that Chromium left untagged as an artifact, so that assistive
 * technology skips it (ISO 32000-1 §14.8.2.2). Text qualifies only if it
 * matches page furniture that the browser described. Other untagged text could
 * be content, so it is reported and stays as it was. So do the graphics that the
 * document labels as content.
 */
export class ArtifactMarker {
	#resolve;
	#fonts = new Map();
	#insertions = new Map();
	#visited = new Set();
	#fixed = new Set();

	/**
	 * @param {PDF} pdf - Document to change.
	 */
	constructor(pdf) {
		this.#resolve = (ref) => pdf.getObject(ref);
	}

	/**
	 * Find a page's artifacts. `save()` writes them.
	 *
	 * @param {PDFPage} page
	 * @param {Artifact[]} furniture - Known page furniture in the page's coordinates.
	 * @param {Array<{rects: Rect[]}>} [graphics] - Graphics that must not become artifacts.
	 * @returns {ArtifactReport}
	 */
	mark(page, furniture, graphics = []) {
		const report = { untagged: [], tagged: [], unread: [] };
		const contents = page.dict.get("Contents", this.#resolve);
		const streams = contents instanceof PdfArray
			? Array.from(contents, (item) => item instanceof PdfRef ? this.#resolve(item) : item)
			: [contents];
		const resources = page.dict.getDict("Resources", this.#resolve) ?? new PdfDict();
		try {
			const content = this.#read(streams.filter(Boolean), IDENTITY, resources, []);
			this.#markContent(content, furniture, graphics, report);
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
			report.unread.push(error.message);
		}
		return report;
	}

	/**
	 * Write the artifacts into the document's content streams.
	 *
	 * @returns {void}
	 */
	save() {
		for (const [stream, insertions] of this.#insertions) {
			if (this.#fixed.has(stream)) continue;
			const bytes = stream.getDecodedData();
			const chunks = [];
			let position = 0;
			for (const { offset, text } of insertions) {
				chunks.push(bytes.subarray(position, offset), Buffer.from(text));
				position = offset;
			}
			chunks.push(bytes.subarray(position));
			stream.setData(deflateSync(Buffer.concat(chunks)));
			stream.set("Filter", PdfName.of("FlateDecode"));
		}
	}

	#read(streams, matrix, resources, ancestors) {
		const parts = [];
		const chunks = [];
		let offset = 0;
		for (const stream of streams) {
			if (!(stream instanceof PdfStream)) throw new SyntaxError("missing content stream");
			const bytes = decodedData(stream);
			parts.push({ stream, offset, length: bytes.length });
			// ISO 32000-1 §7.8.2: a token cannot continue in the next stream.
			chunks.push(bytes, Buffer.from("\n"));
			offset += bytes.length + 1;
		}
		const pieces = scanContent(parseContentStream(Buffer.concat(chunks)), matrix, {
			font: (name) => this.#font(resources, name),
			properties: (name) => this.#properties(resources, name),
		});
		for (const piece of pieces) {
			if (piece?.type === "form") piece.form = this.#readForm(piece, resources, ancestors);
		}
		return { parts, pieces, tagged: pieces.some((piece) => piece && (piece.tagged || piece.form?.tagged)) };
	}

	#readForm({ name, matrix }, resources, ancestors) {
		const stream = resources.getDict("XObject", this.#resolve)?.get(name, this.#resolve);
		if (!(stream instanceof PdfStream)) throw new SyntaxError(`missing resource ${name}`);
		if (stream.getName("Subtype", this.#resolve)?.value !== "Form") return null;
		if (ancestors.includes(stream)) throw new SyntaxError(`form ${name} draws itself`);
		const own = stream.getArray("Matrix", this.#resolve);
		return this.#read(
			[stream],
			own ? multiply(Array.from(own, (item) => item.value), matrix) : matrix,
			stream.getDict("Resources", this.#resolve) ?? resources,
			[...ancestors, stream],
		);
	}

	#font(resources, name) {
		const font = resources.getDict("Font", this.#resolve)?.getDict(name, this.#resolve);
		if (!font) return null;
		if (!this.#fonts.has(font)) this.#fonts.set(font, new FontDecoder(font, this.#resolve));
		return this.#fonts.get(font);
	}

	#properties(resources, name) {
		const properties = resources.getDict("Properties", this.#resolve)?.getDict(name, this.#resolve);
		return {
			mcid: properties?.has("MCID") ?? false,
			actualText: properties?.getString("ActualText", this.#resolve)?.asString() ?? null,
		};
	}

	#markContent({ parts, pieces }, furniture, graphics, report) {
		this.#claim(parts, report);
		let range = null;
		let unexplained = null;
		const endRange = () => {
			if (range) this.#enclose(parts, range);
			range = null;
		};
		for (const piece of pieces) {
			if (!piece || piece.tagged || piece.marked || piece.form?.tagged) endRange();
			if (!piece) {
				unexplained = null;
				continue;
			}
			if (piece.content?.text && matches(piece.content, furniture.filter(({ margin }) => margin))) {
				report.tagged.push(piece.content.text);
			}
			if (piece.form?.tagged) {
				if (piece.marked) this.#fix(piece.form);
				else this.#markContent(piece.form, furniture, graphics, report);
				continue;
			}

			// Tagged content covers a form drawn in it, but not the other way around.
			const text = piece.type === "form" && piece.tagged ? null : untaggedText(piece);
			const painted = Boolean(text?.text.trim());
			if (!painted && piece.origin && graphics.some(({ rects }) => rects.some((rect) => contains(rect, piece.origin)))) {
				unexplained = null;
				endRange();
			} else if (!painted || (matches(text, furniture) && !piece.tagged && !piece.marked)) {
				unexplained = null;
				if (piece.tagged || piece.marked) continue;
				range ??= { start: piece.start };
				range.end = piece.end;
			} else {
				endRange();
				unexplained = describe(unexplained, text, report.untagged);
			}
		}
		endRange();
	}

	// A stream drawn twice has one set of marks for two places, so it keeps those it has.
	#claim(parts, report) {
		for (const { stream } of parts) {
			if (this.#visited.has(stream)) {
				this.#fixed.add(stream);
				report.unread.push("content is drawn more than once");
			}
			this.#visited.add(stream);
		}
	}

	#fix({ parts, pieces }) {
		for (const { stream } of parts) this.#fixed.add(stream);
		for (const piece of pieces) if (piece?.form) this.#fix(piece.form);
	}

	#enclose(parts, { start, end }) {
		this.#insert(parts.findLast(({ offset }) => offset <= start), start, "/Artifact BMC\n");
		this.#insert(parts.findLast(({ offset }) => offset < end), end, "\nEMC");
	}

	#insert({ stream, offset }, position, text) {
		if (!this.#insertions.has(stream)) this.#insertions.set(stream, []);
		this.#insertions.get(stream).push({ offset: position - offset, text });
	}
}

function decodedData(stream) {
	try {
		return stream.getDecodedData();
	} catch (error) {
		throw new SyntaxError(error.message, { cause: error });
	}
}

/**
 * @param {Piece} piece
 * @returns {Text} Untagged text of the piece and of any forms in it.
 */
function untaggedText({ untagged, form }) {
	const texts = form ? form.pieces.filter(Boolean).map(untaggedText) : [untagged].filter(Boolean);
	return { text: texts.map(({ text }) => text).join(""), origins: texts.flatMap(({ origins }) => origins) };
}

/**
 * @param {Text} text
 * @param {Artifact[]} furniture
 * @returns {boolean} Whether the text lies in one artifact and, as far as the
 *   browser could read the artifact's text, belongs to it.
 */
function matches({ text, origins }, furniture) {
	const letters = normalize(text);
	return furniture.some((artifact) =>
		(!artifact.complete || normalize(artifact.text).includes(letters)) &&
		origins.every((origin) => artifact.rects.some((rect) => contains(rect, origin))));
}

function contains({ x, y, width, height }, [left, bottom]) {
	return left >= x - TOLERANCE && left <= x + width + TOLERANCE &&
		bottom >= y - TOLERANCE && bottom <= y + height + TOLERANCE;
}

function normalize(text) {
	return text.normalize("NFKC").toUpperCase().replace(IGNORED, "");
}

// Adjacent pieces on one line are reported as one text.
function describe(previous, { text, origins }, untagged) {
	const [[, baseline]] = origins;
	if (previous !== null && Math.abs(previous - baseline) < TOLERANCE) untagged[untagged.length - 1] += text;
	else untagged.push(text);
	return baseline;
}
