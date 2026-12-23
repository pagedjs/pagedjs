import path from "node:path";
import { fileURLToPath } from "node:url";

const SPECS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const STRANDED_HEADING = "Bug: the Section 2 heading is left at the bottom of page 2, apart from the paragraph it should stay with.";
const BREAK_BEFORE_FIRST_SECTION = "The first section's break-before: left leaves page 1 blank, so its content starts on page 2. v0.5 ignored that break.";
const FIRST_OF_PAGE_GROUP = ":first matches only the first page of the document. v0.5 also matched the first page of each named page group.";

// Why each assertion fails, by spec path and test title. Entries that start
// with "Bug" are defects; the others are differences from v0.5.
const EXPECTED_FAILURES = {
	"breaks/break-after/break-after-avoid/breaks-after-avoid.spec.js": {
		"page 3 should be Section 2": STRANDED_HEADING,
	},
	"breaks/break-before/break-before-avoid/breaks-before-avoid.spec.js": {
		"page 3 should be Section 2": STRANDED_HEADING,
	},
	"breaks/break-before/break-before-left/break-before-left.spec.js": {
		"should render 36 pages": BREAK_BEFORE_FIRST_SECTION,
		"page 1 should be Section": BREAK_BEFORE_FIRST_SECTION,
		"page 2 should be Section 1": BREAK_BEFORE_FIRST_SECTION,
		"should render page 7 as blank": BREAK_BEFORE_FIRST_SECTION,
		"page 10 include h2": BREAK_BEFORE_FIRST_SECTION,
	},
	"filters/undisplayed/undisplayed.spec.js": {
		"preserves the trailing display: none element":
			"Bug: a trailing display: none element is missing from the pages.",
	},
	"issues/duplicate-headers/duplicate-headers.spec.js": {
		"page 1 header should be \"chapter\"":
			"@page chapter:first asks for element(chapter-left), which no element has set by page 1.",
	},
	"issues/stops-rendering-early/stops-rendering-early.spec.js": {
		"should render 3 pages":
			"The fixture sets no page margin. The default is now 0, so the text fits on 2 pages.",
	},
	"notes/footnote-display/footnote-display.spec.js": {
		"should render 6 pages":
			"A note left over from one section now shares the next section's first page. v0.5 gave it a page of its own.",
	},
	"notes/footnote-policy/footnote-policy.spec.js": {
		"should render 6 pages":
			"A note left over from one section now shares the next section's first page. v0.5 gave it a page of its own.",
		"display auto footnotes should split text":
			"The note moves whole to page 2. v0.5 started it on page 1 and split it.",
	},
	"notes/footnotes/footnotes.spec.js": {
		"page 5 split footnote":
			"The note moves whole to page 6. v0.5 started it on page 5 and split it.",
	},
	"notes/footnotes-lastpage/footnotes-lastpage.spec.js": {
		"should render 6 pages":
			"Note 8 fits on page 5. v0.5 moved it to a page of its own.",
	},
	"notes/footnotes-padding/footnotes-padding.spec.js": {
		"cut the footnote on page 1":
			"The call and its note both move to page 2. v0.5 started the note on page 1 and split it.",
	},
	"notes/footnotes-sameline/footnotes-sameline.spec.js": {
		"should have only 3 footnote on page 1":
			"The third note moves whole to page 2. v0.5 started it on page 1 and split it.",
	},
	"page-selector/page-group/first-page-of-page-group/first-page-of-page-group.spec.js": {
		"should have a named first page class on page 2": FIRST_OF_PAGE_GROUP,
		"should have bottom center text on page 2": FIRST_OF_PAGE_GROUP,
		"should have a named first page class on page 5": FIRST_OF_PAGE_GROUP,
	},
	"splits/lists/lists.spec.js": {
		"should give the first list item on page 3 no list item style":
			"Orphans and widows keep the three-line item whole, so page 3 starts with a new item and its bullet.",
	},
	"whitespaces/break-elements/break-elements.spec.js": {
		"should include point 9 on page 1":
			"Point 9 starts page 2. This also failed in v0.5 with the Docker image's fonts.",
	},
	"whitespaces/whitespaces.spec.js": {
		"should properly ignore white space characters":
			"Source white space stays in the DOM and collapses when rendered. v0.5 collapsed the text itself.",
	},
};

/**
 * Why a spec test is a known failure, so the run can mark it with
 * `test.fail()` and report it if it starts passing.
 *
 * @param {string} file - Absolute path of the spec file (`testInfo.file`).
 * @param {string} title - The test's own title (`testInfo.title`).
 * @returns {string|undefined} The reason, or undefined when the test should pass.
 */
export function expectedFailureReason(file, title) {
	const key = path.relative(SPECS_DIR, file).split(path.sep).join("/");
	return EXPECTED_FAILURES[key]?.[title];
}
