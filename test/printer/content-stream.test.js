import assert from "node:assert/strict";
import { test } from "node:test";
import { parseContentStream, PdfNameToken } from "../../src/printer/pdf/content-stream.js";

const parse = (source) => parseContentStream(Buffer.from(source, "latin1"));
const text = (bytes) => Buffer.from(bytes).toString("latin1");

test("reads operands and offsets", () => {
	const source = "q\n1 0 -.5 +.25 3. 0 cm % a comment ) >> (\r/F#201 12 Tf[<48 65 6>-20(a)]TJ";
	const operations = parse(source);

	assert.deepEqual(operations.map(({ operator }) => operator), ["q", "cm", "Tf", "TJ"]);
	assert.deepEqual(operations[1].operands, [1, 0, -0.5, 0.25, 3, 0]);
	assert.deepEqual(operations[2].operands, [new PdfNameToken("F 1"), 12]);
	const [[hex, kern, literal]] = operations[3].operands;
	assert.deepEqual([text(hex), kern, text(literal)], ["He`", -20, "a"]);
	assert.deepEqual(operations.map(({ start, end }) => source.slice(start, end)), [
		"q", "1 0 -.5 +.25 3. 0 cm", "/F#201 12 Tf", "[<48 65 6>-20(a)]TJ",
	]);
});

test("reads string escapes and nested parentheses", () => {
	const [{ operands: [string] }] = parse("(a(b)\\)\\(\\\\ \\101\\0612\\7 \\\r\nx\\n\r\ny\\q ET EMC % no comment)Tj");
	assert.equal(text(string), "a(b))(\\ A12\x07 x\n\nyq ET EMC % no comment");
});

test("reads property dictionaries", () => {
	const [{ operands: [tag, properties] }] = parse("/P<</MCID 3/Lang(en)/A[1[/B null]true]/D<</E<FEFF>>>>>BDC EMC");
	assert.equal(tag.value, "P");
	assert.equal(properties.get("MCID"), 3);
	assert.equal(text(properties.get("Lang")), "en");
	assert.deepEqual(properties.get("A"), [1, [new PdfNameToken("B"), null], true]);
	assert.deepEqual([...properties.get("D").get("E")], [0xfe, 0xff]);
});

test("reads inline images whose data looks like operators", () => {
	const image = "BI /W 4 /H 4 /CS /RGB /D [0 1] ID \x00\xffEI q Q( EI \x01\x02)EMC BT\xff EI";
	const operations = parse(`q ${image} Q`);
	assert.deepEqual(operations.map(({ operator }) => operator), ["q", "BI", "Q"]);
	assert.equal(operations[1].end, `q ${image}`.length);
	assert.equal(operations[1].operands[0].get("W"), 4);
	assert.equal(parse(image)[0].end, image.length);
});

test("refuses content that it cannot read in full", () => {
	for (const source of [
		"(open Tj", "<48 Tj", "<4g> Tj", "[1 2 Tj", "<</MCID 1 BDC", "/P <<1 2>> BDC", "1 2", "1 2 unknown",
		"BX new EX", "1-2 w", "1e5 w", ") Tj", "> Tj", "] Tj", "{ } Tj", "BI /W 1 ID abc", "BI /W 1 EI", "ID", "EI",
	]) {
		assert.throws(() => parse(source), SyntaxError, source);
	}
});
