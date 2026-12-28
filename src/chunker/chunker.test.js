import Chunker from "./chunker.js";

describe("Chunker", () => {
	/**
	 * Test: should create a page area
	 *
	 * Verifies that calling `setup()` on a new Chunker instance
	 * creates a `.pagedjs_pages` container in the DOM.
	 */
	it("should create a page area", async () => {
		let chunker = new Chunker();
		chunker.setup();

		// Check if the pages area has the correct class
		expect(chunker.pagesArea.classList).toContain("pagedjs_pages");
	});

	it("restores the priority of break-inside after layout", () => {
		let chunker = new Chunker();
		let sheet = document.createElement("style");
		sheet.textContent = "tr { break-inside: avoid !important; }";
		document.head.appendChild(sheet);
		try {
			let style = sheet.sheet.cssRules[0].style;
			let content = document.createDocumentFragment();
			chunker.modifiedRules.breakInside = { avoid: [sheet.sheet.cssRules[0]] };
			chunker.disableRules(content);
			expect(style.getPropertyValue("break-inside")).toBe("");
			expect(style.getPropertyPriority("--pagedjs-break-inside")).toBe("important");

			chunker.enableRules(content);
			expect(style.getPropertyValue("break-inside")).toBe("avoid");
			expect(style.getPropertyPriority("break-inside")).toBe("important");
			expect(style.getPropertyValue("--pagedjs-break-inside")).toBe("");
		} finally {
			sheet.remove();
		}
	});
});
