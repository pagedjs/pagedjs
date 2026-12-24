import assert from "node:assert/strict";
import { test } from "node:test";
import { PDF, PdfArray, PdfDict, PdfName } from "@libpdf/core";
import { ArtifactMarker } from "../../src/printer/pdf/artifacts.js";

const HEADER = { text: "Header", complete: true, margin: true, rects: [{ x: 0, y: 80, width: 100, height: 20 }] };
const START = "/Artifact BMC\n";
const END = "\nEMC";

/**
 * Mark a page made of the given content streams.
 *
 * @param {string[]} streams
 * @param {object} [options]
 * @param {Object<string, string>} [options.forms] - Form contents by resource name.
 * @param {object[]} [options.furniture]
 * @param {object[]} [options.graphics] - Graphics to keep out of the artifacts.
 * @returns {Promise<{streams: string[], forms: Object<string, string>, report: object}>} Contents after saving.
 */
async function mark(streams, { forms = {}, furniture = [HEADER], graphics = [] } = {}) {
	const pdf = PDF.create();
	const page = pdf.addPage({ width: 100, height: 100 });
	const cmap = "1 begincodespacerange <00> <ff> endcodespacerange 1 beginbfrange <20> <7e> <0020> endbfrange";
	const resources = PdfDict.of({
		Font: PdfDict.of({
			F: PdfDict.of({ Subtype: PdfName.of("Type3"), ToUnicode: pdf.createStream({}, Buffer.from(cmap)) }),
		}),
		XObject: new PdfDict(),
	});
	for (const [name, content] of Object.entries(forms)) {
		const form = { Type: PdfName.of("XObject"), Subtype: PdfName.of("Form"), Resources: resources };
		resources.get("XObject").set(name, pdf.createStream(form, Buffer.from(content, "latin1")));
	}
	page.dict.set("Resources", resources);
	page.dict.set("Contents", new PdfArray(streams.map((content) => pdf.createStream({}, Buffer.from(content, "latin1")))));

	const marker = new ArtifactMarker(pdf);
	const report = marker.mark(page, furniture, graphics);
	marker.save();

	const saved = await PDF.load(await pdf.save());
	const read = (ref) => Buffer.from(saved.getObject(ref).getDecodedData()).toString("latin1");
	const { dict } = saved.getPages()[0];
	const resolve = (ref) => saved.getObject(ref);
	const drawn = dict.getDict("Resources", resolve).getDict("XObject", resolve);
	return {
		report,
		streams: Array.from(dict.getArray("Contents", resolve), read),
		forms: Object.fromEntries(Object.keys(forms).map((name) => [name, read(drawn.get(name))])),
	};
}

const show = (text, y = 90) => `BT /F 10 Tf 1 0 0 1 10 ${y} Tm (${text}) Tj ET`;

test("marks untagged graphics and page furniture but not tagged content", async () => {
	const { streams, report } = await mark([
		`0 0 5 5 re W n q 1 g 0 0 5 5 re f 1 0 m 2 2 l S Q /P <</MCID 0>> BDC 1 1 2 2 re f ${show("Text", 50)} EMC ${show("Header")}`,
	]);
	assert.deepEqual(streams, [
		`0 0 5 5 re W n q 1 g ${START}0 0 5 5 re f 1 0 m 2 2 l S${END} Q ` +
		`/P <</MCID 0>> BDC 1 1 2 2 re f ${show("Text", 50)} EMC ${START}${show("Header")}${END}`,
	]);
	assert.deepEqual(report, { untagged: [], tagged: [], unread: [] });
});

test("reports untagged text that is not page furniture and leaves it untagged", async () => {
	const inHeader = show("Other");
	const inBody = show("Header", 50);
	const { streams, report } = await mark([`${inHeader} 0 0 m 1 1 l S ${inBody} q ${show(" ")} Q`]);
	assert.deepEqual(streams, [`${inHeader} ${START}0 0 m 1 1 l S${END} ${inBody} q ${START}${show(" ")}${END} Q`]);
	assert.deepEqual(report.untagged, ["Other", "Header"]);
});

test("accepts any text in furniture that the browser could not read in full", async () => {
	const { report } = await mark([show("Header 12")], { furniture: [{ ...HEADER, complete: false }] });
	assert.deepEqual(report.untagged, []);
});

test("leaves labelled graphics untagged", async () => {
	const forms = { plain: "0 0 1 1 re f" };
	const chart = "q 1 0 0 1 40 40 cm 0 0 5 5 re f 1 1 m 2 2 l S /plain Do BI /W 1 /H 1 /CS /G /BPC 8 ID \x80 EI Q";
	const { streams, report } = await mark([`0 0 5 5 re f ${chart} 0 0 5 5 re f ${show("Header")}`], {
		forms, graphics: [{ text: "Chart", rects: [{ x: 40, y: 40, width: 10, height: 10 }] }],
	});
	assert.deepEqual(streams, [`${START}0 0 5 5 re f${END} ${chart} ${START}0 0 5 5 re f ${show("Header")}${END}`]);
	assert.deepEqual(report, { untagged: [], tagged: [], unread: [] });
});

test("keeps a sequence whole where marked content crosses saved graphics states", async () => {
	// Chromium ends a sequence only when it draws something else.
	const { streams } = await mark(["q /P <</MCID 0>> BDC 0 0 1 1 re f Q q 1 0 0 1 0 0 cm EMC 0 0 2 2 re f Q"]);
	assert.deepEqual(streams, [
		`q /P <</MCID 0>> BDC 0 0 1 1 re f Q q 1 0 0 1 0 0 cm EMC ${START}0 0 2 2 re f${END} Q`,
	]);
});

test("encloses spans in a text object and leaves partly tagged objects alone", async () => {
	const spans = "BT /F 10 Tf 1 0 0 1 10 90 Tm /Span <</ActualText (He)>> BDC (xy) Tj EMC /ReversedChars BMC (red) Tj (a) Tj EMC ET";
	const partly = "BT /F 10 Tf 1 0 0 1 10 50 Tm (loose) Tj /P <</MCID 0>> BDC (tagged) Tj EMC ET";
	const { streams, report } = await mark([`${spans} ${partly}`]);
	assert.deepEqual(streams, [`${START}${spans}${END} ${partly}`]);
	assert.deepEqual(report.untagged, ["loose"]);
});

test("leaves content in other marked-content sequences alone", async () => {
	const source = `/OC /Layer BDC 0 0 1 1 re f ${show("Header")} EMC /Artifact BMC 0 0 1 1 re f EMC`;
	const { streams, report } = await mark([source]);
	assert.deepEqual(streams, [source]);
	assert.deepEqual(report.untagged, ["Header"]);
});

test("marks across split content streams", async () => {
	const { streams } = await mark(["q 0 0 1 1 re", "f 0 0 m", "1 1 l S Q /P <</MCID 0>> BDC", "EMC 1 1 2 2 re f"]);
	assert.deepEqual(streams, [
		`q ${START}0 0 1 1 re`, "f 0 0 m", `1 1 l S${END} Q /P <</MCID 0>> BDC`, `EMC ${START}1 1 2 2 re f${END}`,
	]);
});

test("marks inline images", async () => {
	const image = "BI /W 1 /H 1 /CS /G /BPC 8 ID \x80 EI";
	const { streams } = await mark([`q ${image} Q`]);
	assert.deepEqual(streams, [`q ${START}${image}${END} Q`]);
});

test("marks forms from outside unless they hold tagged content", async () => {
	const forms = {
		plain: `${show("Header")} 0 0 1 1 re f`,
		mixed: "0 0 1 1 re f /P <</MCID 0>> BDC 0 0 2 2 re f EMC",
		unknown: show("Unknown"),
	};
	const { streams, forms: saved, report } = await mark(
		["/plain Do q /mixed Do Q /P <</MCID 0>> BDC /unknown Do EMC /unknown Do"], { forms });
	assert.deepEqual(streams, [
		`${START}/plain Do${END} q /mixed Do Q /P <</MCID 0>> BDC /unknown Do EMC /unknown Do`,
	]);
	assert.deepEqual(saved, {
		...forms,
		mixed: `${START}0 0 1 1 re f${END} /P <</MCID 0>> BDC 0 0 2 2 re f EMC`,
	});
	assert.deepEqual(report.untagged, ["Unknown"]);
});

test("does not change a form with tagged content that is drawn twice or inside tagged content", async () => {
	const forms = { mixed: "0 0 1 1 re f /P <</MCID 0>> BDC 0 0 2 2 re f EMC" };
	const twice = await mark(["/mixed Do /mixed Do"], { forms });
	assert.deepEqual(twice.forms, forms);
	assert.equal(twice.report.unread.length, 1);

	const covered = await mark(["/P <</MCID 0>> BDC /mixed Do EMC"], { forms });
	assert.deepEqual(covered.forms, forms);
	assert.deepEqual(covered.streams, ["/P <</MCID 0>> BDC /mixed Do EMC"]);
});

test("reports page furniture that is tagged as content", async () => {
	const { report } = await mark([`/P <</MCID 0>> BDC ${show("Header")} ${show("Header", 50)} EMC`]);
	assert.deepEqual(report.tagged, ["Header"]);
});

test("leaves content that it cannot read byte for byte", async () => {
	for (const source of [
		"0 0 1 1 re f (open", "q 0 0 1 1 re f", "0 0 1 1 re f Q", "0 0 1 1 re f EMC", "/P BMC 0 0 1 1 re f",
		"BT /P BMC ET EMC 0 0 1 1 re f", "0 0 1 1 re f 1 0 0 1 cm", "BT 0 0 1 1 re f", "0 0 1 1 re q f Q",
		"0 0 1 1 re f /missing Do", "0 0 1 1 re f future",
	]) {
		const { streams, report } = await mark([source]);
		assert.deepEqual(streams, [source]);
		assert.equal(report.unread.length, 1, source);
	}
});
