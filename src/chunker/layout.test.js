import Layout from "./layout.js";

function sourceTable(rowCount) {
	let source = document.createDocumentFragment();
	let table = document.createElement("table");
	let tbody = document.createElement("tbody");
	for (let i = 0; i < rowCount; i++) {
		let row = document.createElement("tr");
		let cell = document.createElement("td");
		cell.textContent = `Row ${i}`;
		row.appendChild(cell);
		tbody.appendChild(row);
	}
	table.appendChild(tbody);
	source.appendChild(table);

	// Rendering needs every source node to carry a data-ref
	let refs = 0;
	source.querySelectorAll("*").forEach((el) => {
		el.setAttribute("data-ref", `ref-${refs++}`);
	});
	return source;
}

function boundsReads(rowCount) {
	let page = document.createElement("div");
	let element = document.createElement("div");
	page.appendChild(element);
	document.body.appendChild(page);

	let reads = 0;
	let getBounds = element.getBoundingClientRect.bind(element);
	element.getBoundingClientRect = () => {
		reads++;
		return getBounds();
	};

	let wrapper = document.createElement("div");
	element.appendChild(wrapper);

	let layout = new Layout(element);
	reads = 0;
	return layout
		.renderTo(wrapper, sourceTable(rowCount))
		.then(() => reads);
}

describe("Layout", () => {
	/**
	 * Test: reading the page bounds forces a reflow, so renderTo() must not
	 * do it once per laid out node.
	 */
	it("does not read the page bounds once per laid out node", async () => {
		let fewRows = await boundsReads(5);
		let manyRows = await boundsReads(100);
		expect(manyRows).toBe(fewRows);
	});
});
