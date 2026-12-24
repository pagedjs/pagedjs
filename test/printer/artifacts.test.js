import assert from "node:assert/strict";
import { test } from "node:test";
import { PDF, PdfDict, PdfName } from "@libpdf/core";
import { markArtifacts } from "../../src/printer/pdf/artifacts.js";

const HEADER = { margin: true, rects: [{ x: 0, y: 80, width: 100, height: 20 }] };
const START = "/Artifact BMC\n";
const END = "\nEMC";

/**
 * Mark a page with the given content.
 *
 * @param {string} content
 * @param {object} [options]
 * @param {Object<string, string>} [options.forms] - Form contents by resource name.
 * @param {object[]} [options.graphics] - Graphics to keep out of the artifacts.
 * @returns {Promise<{content: string, forms: Object<string, string>, report: object}>} Contents after saving.
 */
async function mark(content, { forms = {}, graphics = [] } = {}) {
	const pdf = PDF.create();
	const page = pdf.addPage({ width: 100, height: 100 });
	const cmap = "1 begincodespacerange <00> <ff> endcodespacerange 1 beginbfrange <20> <7e> <0020> endbfrange";
	const resources = PdfDict.of({
		Font: PdfDict.of({
			F: PdfDict.of({ Subtype: PdfName.of("Type3"), ToUnicode: pdf.createStream({}, Buffer.from(cmap)) }),
		}),
		XObject: new PdfDict(),
	});
	for (const [name, drawing] of Object.entries(forms)) {
		const form = { Type: PdfName.of("XObject"), Subtype: PdfName.of("Form"), Resources: resources };
		resources.get("XObject").set(name, pdf.createStream(form, Buffer.from(drawing)));
	}
	page.dict.set("Resources", resources);
	page.dict.set("Contents", pdf.createStream({}, Buffer.from(content)));
	const report = markArtifacts(pdf, page, [HEADER], graphics);

	const saved = await PDF.load(await pdf.save());
	const read = (ref) => Buffer.from(saved.getObject(ref).getDecodedData()).toString("latin1");
	const { dict } = saved.getPages()[0];
	const resolve = (ref) => saved.getObject(ref);
	const drawn = dict.getDict("Resources", resolve).getDict("XObject", resolve);
	return {
		report,
		content: read(dict.getRef("Contents")),
		forms: Object.fromEntries(Object.keys(forms).map((name) => [name, read(drawn.get(name))])),
	};
}

const show = (text, y = 90) => `BT /F 10 Tf 1 0 0 1 10 ${y} Tm <${Buffer.from(text).toString("hex")}> Tj ET`;

test("marks untagged graphics and page furniture but not tagged content", async () => {
	const { content, report } = await mark(
		`0 0 5 5 re W n q 1 0 0 rg 0 0 5 5 re f 1 0 m 2 2 l S Q /P <</MCID 0>> BDC 1 1 2 2 re f ${show("Text", 50)} EMC ${show("Header")}`);
	assert.equal(content, `0 0 5 5 re W n q 1 0 0 rg ${START}0 0 5 5 re f 1 0 m 2 2 l S${END} Q ` +
		`/P <</MCID 0>> BDC 1 1 2 2 re f ${show("Text", 50)} EMC ${START}${show("Header")}${END}`);
	assert.deepEqual(report, { untagged: [], tagged: [], unread: null });
});

test("reports untagged text outside the page furniture and leaves it untagged", async () => {
	const { content, report } = await mark(`0 0 m 1 1 l S ${show("Body", 50)} q ${show(" ", 20)} Q`);
	assert.equal(content, `${START}0 0 m 1 1 l S${END} ${show("Body", 50)} q ${START}${show(" ", 20)}${END} Q`);
	assert.deepEqual(report.untagged, ["Body"]);
});

test("leaves labelled graphics untagged", async () => {
	const chart = "q 1 0 0 1 40 40 cm 0 0 5 5 re f 1 1 m 2 2 l S Q";
	const { content } = await mark(`0 0 5 5 re f ${chart} 0 0 5 5 re f`, {
		graphics: [{ rects: [{ x: 40, y: 40, width: 10, height: 10 }] }],
	});
	assert.equal(content, `${START}0 0 5 5 re f${END} ${chart} ${START}0 0 5 5 re f${END}`);
});

test("keeps a sequence whole where marked content crosses saved graphics states", async () => {
	// Chromium ends a sequence only when it draws something else.
	const { content } = await mark("q /P <</MCID 0>> BDC 0 0 1 1 re f Q q 1 0 0 1 0 0 cm EMC 0 0 2 2 re f Q");
	assert.equal(content, `q /P <</MCID 0>> BDC 0 0 1 1 re f Q q 1 0 0 1 0 0 cm EMC ${START}0 0 2 2 re f${END} Q`);
});

test("marks the content of forms unless a tag covers them", async () => {
	const { content, forms, report } = await mark("q 1 0 0 1 0 80 cm /moved Do Q /P <</MCID 1>> BDC /covered Do EMC", {
		forms: { moved: `${show("Header", 10)} /P <</MCID 0>> BDC 0 0 2 2 re f EMC`, covered: "0 0 1 1 re f" },
	});
	assert.equal(content, "q 1 0 0 1 0 80 cm /moved Do Q /P <</MCID 1>> BDC /covered Do EMC");
	assert.deepEqual(forms, {
		moved: `${START}${show("Header", 10)}${END} /P <</MCID 0>> BDC 0 0 2 2 re f EMC`, covered: "0 0 1 1 re f",
	});
	assert.deepEqual(report.untagged, []);
});

test("leaves content that it cannot read byte for byte", async () => {
	for (const source of ["0 0 1 1 re f (open", "0 0 1 1 re f future", "0 0 1 1 re f Q"]) {
		const { content, report } = await mark(source);
		assert.equal(content, source);
		assert.match(report.unread, /unexpected/, source);
	}
});
