<img style="display: block; margin: 5em 0 auto;" src="assets/pagedjs.png" alt="Paged.js logo - pagination in the browser"/>

Paged.js - Paged Media Tools
===========

Paged.js is an open-source JavaScript library that paginates HTML in the browser
for print and PDF output. It implements features of the CSS
[Paged Media](https://www.w3.org/TR/css-page-3/) and
[Generated Content for Paged Media](https://www.w3.org/TR/css-gcpm-3/) modules.

See the [Paged.js documentation](https://pagedjs.org/en/documentation/) for an
introduction to paged media CSS and [pagedjs-examples](https://github.com/pagedjs/pagedjs-examples)
for sample publications.

## npm module

```sh
npm install pagedjs
```

Create a `PagedPreview` and call `preview(content, stylesheets, renderTo)`.
The method appends the preview to `renderTo` and returns a promise that
resolves to the `Fragmenter` instance after rendering.

```js
import { PagedPreview } from "pagedjs";

const preview = new PagedPreview();
const content = "<h1>Chapter One</h1><p>Once upon a time…</p>";
await preview.preview(content, [{ css: "@page { size: A5; margin: 20mm; }" }], document.body);
console.log("Rendered", preview.pages.length, "pages.");
```

- `content` accepts an HTML string, an element or a `DocumentFragment`. Passing an element moves it out of its current parent.
- `stylesheets` accepts an array of stylesheet URLs or `{ css }` objects. Pass `undefined` to collect styles from the document and content. By default, Paged.js removes the source stylesheets after collection. Set `removeStyles: false` in the constructor to keep them.

## Polyfill

Add `paged.polyfill.js` to the head of your document. When the DOM is ready,
the polyfill moves the contents of the body into a document fragment and
renders the pages in the body.

```html
<script src="https://unpkg.com/pagedjs/dist/paged.polyfill.js"></script>
```

To configure the polyfill, set `window.PagedConfig` before loading the script.
The polyfill waits for a promise returned by `before()` and calls `after(flow)`
when all the pages have rendered.

```html
<script>
	window.PagedConfig = {
		before: () => document.fonts.ready,
		after: (flow) => console.log("Rendered", flow.fragments.length, "pages."),
	};
</script>
<script src="https://unpkg.com/pagedjs/dist/paged.polyfill.js"></script>
```

Set `auto: false` to control when pagination starts. The polyfill still calls
`before()` when the DOM is ready. For manual previews, await
`window.PagedPolyfill.preview()` to handle completion. Only automatic previews
call `PagedConfig.after`.

```html
<script>
	window.PagedConfig = { auto: false };
</script>
<script src="https://unpkg.com/pagedjs/dist/paged.polyfill.js"></script>
<template id="book"><h1>Chapter One</h1></template>
<main id="pages"></main>
<script type="module">
	const content = document.querySelector("#book").content;
	const pages = document.querySelector("#pages");
	await window.PagedPolyfill.preview(content, undefined, pages);
</script>
```

## CLI

Use the [Paged.js CLI](https://github.com/pagedjs/pagedjs-cli) to render HTML files to PDF with Puppeteer.

## Components

`<paged-document>` contains a `<paged-page>` for each page. Each page includes
the bleed, margins and page area. The sixteen page margin boxes are exposed
as CSS parts. Page selectors such as `@page :first` become custom states on
the page element.

```css
paged-page:state(first)::part(top-center) {
	color: darkred;
}
```

To supply your own margin content, add a `<paged-margins slot="margins">`
to the page and assign its children to margin boxes by name. A child with
`slot="top-center"` renders in that box at the same position as its generated
content, so set `content: none` on a box you fill this way.

## Generated content

Use `string-set` to copy the text of a heading into a running header and
`counter(page)` to number the pages.

```css
h1 {
	string-set: chapter content();
}

@page {
	@top-center { content: string(chapter); }
	@bottom-center { content: counter(page); }
}
```

- To include the heading with its markup, use `position: running(chapter)` on the heading and `content: element(chapter)` in the margin box.
- For links to a local `#id`, use `target-text(attr(href))` for the target's text, `target-counter(attr(href), page)` for its page number or `target-counters()` for nested counters.
- Use `float: footnote` to move a note to the footnote area. Style the call with `::footnote-call`, the marker with `::footnote-marker` and the area with `@footnote` inside `@page`.

## Handlers

A handler extends `LayoutHandler` and can transform CSS, modify the source
document or annotate pages during layout. Register the class once with
`Fragmenter.handlers` before calling `preview()`. Each flow creates its own
handler instance.

This handler adds a `sheet-label()` function to CSS. It numbers the sheets
in order, including blank pages, even when the document resets the page counter.

```js
import { Fragmenter, LayoutHandler, PagedPreview } from "pagedjs";

class SheetLabel extends LayoutHandler {
	static rules = [{
		type: "function",
		match: ({ name, declaration }) =>
			declaration.property === "content" && name.toLowerCase() === "sheet-label",
		transform: () => ({ value: 'var(--paged-sheet-label, "")' }),
	}];

	afterCompose({ element }) {
		const number = element.fragmentIndex + 1;
		element.style.setProperty("--paged-sheet-label", `"Sheet ${number}"`);
	}
}

Fragmenter.handlers.push(SheetLabel);

const preview = new PagedPreview();
await preview.preview(
	"<section>First sheet</section><section>Second sheet</section>",
	[{ css: `
		@page {
			size: 80mm 100mm;
			margin: 10mm;
			@bottom-center { content: sheet-label(); }
		}
		section + section { break-before: page; }
	` }],
	document.body,
);
```

The handler's `static rules` rewrite `sheet-label()` as a CSS variable before
the browser parses the stylesheet. After each page is composed, `afterCompose`
sets the variable on the fragment container. `<paged-page>` copies inline
`--paged-*` properties from the container so the margin boxes can use them.

With the polyfill, extend `Paged.LayoutHandler` and call
`Paged.Fragmenter.handlers.push(SheetLabel)` in `PagedConfig.before`.

### Handler order

Handlers run in registration order. If you append a subclass of a registered
handler, both run. To replace the parent, assign the subclass to the parent's
index in `Fragmenter.handlers`.

Paged.js collects only the CSS rules declared on each class. To reuse the
parent's transformations, declare `static rules = [...super.rules]` on the subclass.

For CSS transformations that apply to a single preview, pass the rules to
`new PagedPreview({ rules })` or set `PagedConfig.settings.rules` for the polyfill.

### Common handler hooks

Layout hooks are synchronous. Override the methods your handler needs.
If you define a constructor, call `super(context)` to initialize `this.context`.

| Hook | Purpose |
| --- | --- |
| `init({ options })` | Read the flow options after construction. |
| `resetRules()` | Clear collected rules before scanning the stylesheets. |
| `matchRule({ rule, wrappers })` | Read a CSS style rule and its enclosing conditions. |
| `appendRules({ rules })` | Append CSS strings to the measurement stylesheet after transformation. |
| `prepareContent({ content })` | Read or modify the source tree before it splits into segments. |
| `restoreContent({ content })` | Undo source changes before a rebuild or when the flow is destroyed. |
| `applyConstraintSpace({ constraintSpace })` | Size auxiliary measurement containers for the current page. |
| `beforeMeasurement({ root, segment, pass })` | Insert nodes or write styles before the browser measures the segment. |
| `afterMeasurement({ root, segment, pass })` | Read computed styles without modifying the measurement DOM. |
| `releaseMeasurement()` | Disconnect auxiliary measurement containers. |
| `getAdoptedSheets()` | Return additional `CSSStyleSheet` objects for the rendered content. |
| `beforeLayoutPass({ pass, fromIndex })` | Reset per-pass state before a layout retry. |
| `afterLayoutPass({ pass, fromIndex, fragments, locate })` | Resolve values that depend on pagination and identify elements to measure again. |
| `afterLayout({ fragments, locate })` | Read the final layout after all passes. |
| `beforeComposition({ fromIndex, indexOffset, fragments, locate })` | Recover state from earlier pages before composing a range of fragments. |
| `afterCompose({ element, fragment })` | Annotate each composed fragment container. |
| `destroy()` | Release resources owned by the handler. |

For values that depend on page breaks, call `this.context.registerLayoutPass(budget)`
to enable the layout pass hooks. The budget limits retries after the initial
pass. Return `{ invalidate: elements }` from `afterLayoutPass()` with the source
elements that need remeasurement, or `null` if nothing changed.

## How Paged.js processes content

1. `preview()` builds a `PrintStyleSheet` from the supplied stylesheets (`fromEntries()`) or the document and content (`fromDocument()`).
2. Paged.js reads page sizes, margins, bleed and marks from `@page` rules. `CssTransformer` rewrites the CSS for the browser.
3. `PageResolver` supplies the dimensions for each page. [Fragmentainers](https://www.npmjs.com/package/@pagedjs/fragmentainers) measures the content, finds page breaks and composes the fragments.
4. `PagedPreview` wraps each fragment container in a `<paged-page>` and appends the pages to `<paged-document>` in batches, yielding to the browser after about 100 ms of work so the page stays responsive. Pass `interactive: false` in the preview options to build every page and insert them at once, for renders nobody watches, such as PDF output.

The preview fires a `page` event for each page in order after inserting a batch.
After all page components finish updating, it fires `rendered`, waits for the
`afterPreview` hooks and resolves the promise returned by `preview()` with the flow.

## Development

Install dependencies and start the development server at [localhost:9090](http://localhost:9090/).

```sh
npm install
npm start
```

### Build

Build the ES module (`dist/paged.js`) and browser polyfill (`dist/paged.polyfill.js`).

```sh
npm run build
```

## Testing

Tests and specs run in Chromium with [Playwright](https://playwright.dev).

### Behavior tests

Tests in `test/` load source modules through an import map. Each test runs in
a new page and fails on uncaught browser errors.

```bash
npm test
```

Use `PAGED_TEST_PORT` to override the behavior-test server port when running
multiple checkouts at once.

### Specs

Build the library and run the browser specs.

```bash
npm run specs
```

PDF specs compare the printed output with a baseline in `__pdf_snapshots__`.
PDF.js renders both files page by page. For each page that differs, the report
in `test-results/specs` includes the expected, actual and diff images.

Known failures are listed in `specs/test_helpers/expected-failures.js` and run as
`test.fail()`, so a fix shows up as an unexpected pass.

### Lint

```bash
npm run lint
```

### Docker

The Docker image supplies the matching Playwright browsers, system dependencies,
and fonts. Dependencies are installed from the lockfile with `npm ci`.

```bash
npm run docker-build
npm run docker-test
npm run docker-specs
```

The spec commands mount `specs` and `test-results` on the host. Regenerate
baselines in Docker so the tests use the same fonts. The command updates
only PDFs with visible differences. Review the changed pages before committing.

```bash
npm run docker-update-specs
```

To run the development server:

```bash
docker run --rm -p 9090:9090 pagedmedia/pagedjs
```

## License

[MIT License](LICENSE.md)
