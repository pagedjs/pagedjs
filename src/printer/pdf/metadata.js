import { PdfName } from "../../../dist/paged.pdf.js";

/** @import { DocumentMetadata, PDF } from "@libpdf/core" */

// The date and time profile of ISO 8601 that XMP and `<meta>` dates share.
const ISO_DATE = /^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?)?)?$/;

const XML_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;" };

/**
 * Write the document's metadata to the Info dictionary and to an equivalent XMP
 * packet. Chromium's creation date and producer stand in for values that the
 * document does not give.
 *
 * @param {PDF} pdf - Document to change.
 * @param {Object<string, string>} source - HTML metadata by lowercase name.
 * @param {object} [options]
 * @param {boolean} [options.pdfUA] - Whether to declare conformance with PDF/UA-1.
 * @param {function(string): void} [options.warn] - Receives each problem found.
 * @returns {void}
 */
export function setMetadata(pdf, source, { pdfUA = false, warn = () => {} } = {}) {
	const printed = pdf.getMetadata();
	const fields = {
		title: clean(source.title),
		author: clean(source.author),
		subject: clean(source.subject),
		keywords: clean(source.keywords),
		// Chrome gives its user agent string, which names the operating system.
		creator: clean(source.creator) ?? "Chrome + Paged.js",
		producer: clean(source.producer) ?? printed.producer,
		creationDate: readDate("creationdate") ?? printed.creationDate,
		modificationDate: readDate("moddate") ?? printed.modificationDate,
	};
	function readDate(name) {
		const value = clean(source[name]);
		if (!value) return undefined;
		const date = parseDate(value);
		if (!date) warn(`Ignored the ${name} metadata "${value}", which is not an ISO 8601 date`);
		return date;
	}

	const { title, keywords, ...rest } = fields;
	pdf.setMetadata({ ...rest, keywords: keywords && [keywords] });
	if (title) {
		pdf.setTitle(title, { showInWindowTitleBar: true });
	} else {
		// Chrome falls back to the file name.
		pdf.getObject(pdf.context.info.trailer.getRef("Info")).delete("Title");
	}
	writeXMP(pdf, fields, printed.modificationDate, pdfUA);
}

function writeXMP(pdf, fields, metadataDate, pdfUA) {
	const properties = [
		["dc:format", "application/pdf"],
		["dc:title", fields.title && languageAlternative(fields.title)],
		["dc:creator", fields.author && `<rdf:Seq><rdf:li>${escapeXML(fields.author)}</rdf:li></rdf:Seq>`],
		["dc:description", fields.subject && languageAlternative(fields.subject)],
		["pdf:Keywords", escapeXML(fields.keywords)],
		["pdf:Producer", escapeXML(fields.producer)],
		["xmp:CreatorTool", escapeXML(fields.creator)],
		["xmp:CreateDate", formatDate(fields.creationDate)],
		["xmp:ModifyDate", formatDate(fields.modificationDate)],
		["xmp:MetadataDate", formatDate(metadataDate)],
		// ISO 14289-1 §5: the part number identifies a file that conforms to PDF/UA-1.
		["pdfuaid:part", pdfUA && "1"],
	].filter(([, value]) => value);

	const packet = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about=""
	xmlns:dc="http://purl.org/dc/elements/1.1/"
	xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
	xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/"
	xmlns:xmp="http://ns.adobe.com/xap/1.0/">
${properties.map(([name, value]) => `<${name}>${value}</${name}>`).join("\n")}
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
	const stream = pdf.createStream(
		{ Type: PdfName.of("Metadata"), Subtype: PdfName.of("XML") },
		new TextEncoder().encode(packet),
	);
	pdf.getCatalog().set("Metadata", stream);
}

function languageAlternative(text) {
	return `<rdf:Alt><rdf:li xml:lang="x-default">${escapeXML(text)}</rdf:li></rdf:Alt>`;
}

function escapeXML(text) {
	return text?.replace(/[&<>"']/g, (character) => XML_ENTITIES[character]);
}

/**
 * Drop the characters that XML 1.0 §2.2 forbids or discourages, so that the
 * Info dictionary and the XMP packet hold the same text.
 *
 * @param {string} [text]
 * @returns {string|undefined} Undefined when nothing is left.
 */
function clean(text) {
	return text
		?.replace(/\s+/g, " ")
		.replace(/\p{Cc}|\p{Cs}|[\uFFFE\uFFFF]/gu, "")
		.trim() || undefined;
}

/**
 * @param {string} text
 * @returns {Date|undefined} Undefined for an invalid date. A time without an offset is UTC.
 */
function parseDate(text) {
	const [, , , time, , , offset] = text.match(ISO_DATE) ?? [];
	const date = ISO_DATE.test(text) ? new Date(time && !offset ? `${text}Z` : text) : new Date(NaN);
	// Date carries a day past the end of the month over to the next one.
	const [year, month = "01", day = "01"] = text.slice(0, 10).split("-");
	const calendar = new Date(`${year}-${month}-${day}`);
	const valid = !isNaN(date) && !isNaN(calendar) && calendar.toISOString().startsWith(`${year}-${month}-${day}`);
	return valid ? date : undefined;
}

function formatDate(date) {
	return date?.toISOString().replace(/\.\d+Z$/, "Z");
}
