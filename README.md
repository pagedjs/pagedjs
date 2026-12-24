<img style="display: block; margin: 5em 0 auto;" src="assets/pagedjs.png" alt="Paged.js logo - pagination in the browser"/>

Paged.js - Paged Media Tools
===========

CSS Paged Media layout, preview, and polyfill for the browser. Implements
features of the CSS [Paged Media](https://www.w3.org/TR/css-page-3/) and
[Generated Content for Paged Media](https://www.w3.org/TR/css-gcpm-3/) modules.

Examples:

- [Alice's Adventures in Wonderland](https://pagedjs.github.io/pagedjs-examples/alice-in-wonderland/)
- [Auroræ: Their Characters and Spectra](https://pagedjs.github.io/pagedjs-examples/aurorae/)
- [Report on the Geology of the Henry Mountains](https://pagedjs.github.io/pagedjs-examples/henry-mountains/)
- [Moby-Dick](https://pagedjs.github.io/pagedjs-examples/moby-dick/)

More sample publications are available at
[pagedjs.github.io/pagedjs-examples](https://pagedjs.github.io/pagedjs-examples/)
and in the [pagedjs-examples repository](https://github.com/pagedjs/pagedjs-examples).

## Package

> [!NOTE]
> This is the upcoming 1.0 alpha release (`pagedjs@alpha`). Paged.js 0.5 remains `latest`, with ongoing development on the [`v0.5`](https://github.com/pagedjs/pagedjs/tree/v0.5) branch.

```sh
npm install pagedjs@alpha
```

```js
import { PagedPreview } from "pagedjs";

const preview = new PagedPreview();
const flow = await preview.preview(content, ["path/to/css/file.css"], document.body);
console.log("Rendered", flow.fragments.length, "pages.");
```

Options, events, and `preview.hooks` are documented in [`src/preview/PagedPreview.js`](src/preview/PagedPreview.js).

## Polyfill

Add `paged.polyfill.js` to paginate an HTML page automatically:

```html
<script src="https://unpkg.com/pagedjs@alpha/dist/paged.polyfill.js"></script>
```

Set `window.PagedConfig` before loading the script to delay rendering with
`before` or run code after rendering with `after`:

```html
<script>
	window.PagedConfig = {
		before: () => document.fonts.ready,
		after: (flow) => console.log("Rendered", flow.fragments.length, "pages."),
	};
</script>
<script src="https://unpkg.com/pagedjs@alpha/dist/paged.polyfill.js"></script>
```

Set `auto: false` in `PagedConfig` to disable automatic rendering and call
`window.PagedPolyfill.preview()` manually. Full options are documented in
[`src/polyfill.js`](src/polyfill.js).

## Components

Pages render with `<paged-document>` and `<paged-page>` web components, which
can also be imported standalone:

```js
import "pagedjs/components.js";
```

```html
<paged-document>
	<paged-page width="148mm" height="210mm" margin="20mm" inject>
		<span slot="top-center">Chapter One</span>
		<h1>Page One</h1>
		<p>Content in the page area.</p>
	</paged-page>
</paged-document>
```

- `<paged-document>` indexes its pages and maintains the `page` and `pages` counters.
- `<paged-page>` lays out the sheet grid (bleed, margins, marks, and page area).
- `@page` states reflect onto `<paged-page>` as `:state(first)`, `:state(left)`, `:state(right)`, and `:state(blank)`.
- Margin boxes are exposed as CSS `::part()` names and matching slots (`slot="top-center"`).
- Adding `inject` adopts a matching `@page` print rule for that page's dimensions.

See [`src/components/PagedPage/PagedPage.js`](src/components/PagedPage/PagedPage.js)
for full attributes and slots.

## Handlers

Handlers extend Paged.js with custom CSS transformations, DOM preparation, and
per-page layout or composition hooks. Paged.js implements its own paged-media
features (`Footnote`, `PageCounter`, `NamedStrings`, `RunningElements`,
`TargetText`, `TargetCounters` in [`src/handlers/`](src/handlers/)) on the same
`LayoutHandler` interface.

Register handlers with `registerHandlers()` before `preview()`, or pass them to
one previewer with `new PagedPreview({ handlers: [MyHandler] })`. With the
polyfill, call `Paged.registerHandlers()` in a script after it. Handler hooks
are synchronous; async work runs in `PagedConfig.before` or `preview.hooks`.

```js
import { LayoutHandler, registerHandlers } from "pagedjs";

class MyHandler extends LayoutHandler {
	// CSS transformer rules
	// type: "declaration" | "function" | "at-rule" | "media-query" | "rule" | "selector" | "pseudo" | "url"
	static rules = [/* { type, match, transform } */];

	// After flow construction
	init({ options }) {}
	// Per surviving CSS rule and its enclosing conditions
	matchRule({ rule, wrappers }) {}
	// Append CSS strings to the flow sheet
	appendRules({ rules }) {}
	// Before layout, on the source tree
	prepareContent({ content }) {}
	// Before measuring a connected segment
	beforeMeasure({ root, segment, pass }) {}
	// After measuring a segment
	afterMeasure({ root, segment, pass }) {}
	// After a layout pass; can request invalidation or rebuild
	afterLayoutPass({ fragments, locate }) {}
	// Once all layout passes settle
	afterFlow({ fragments, locate }) {}
	// After rendering a <fragment-container>
	afterRender({ element, fragment }) {}
	// After PagedPreview builds a <paged-page>
	afterPage({ page, fragmentainer }) {}
	// Once every page is finished
	afterRendered({ pages, flow }) {}
	// Undo prepareContent changes when restoring source
	restoreContent({ content }) {}
	// When the flow is destroyed
	destroy() {}
}

registerHandlers(MyHandler);
```

Handlers run in registration order. See the
[@pagedjs/fragmentainers handler guide](https://github.com/pagedjs/fragmentainers/blob/main/docs/handlers.md)
for `FlowContext`, space reservations, layout passes, composition, and parallel
flows.

`static properties` registers custom properties with `CSS.registerProperty()`, under
the names given. Browsers drop properties they don't know, so to support one, rename
it to a custom property in `static rules`:

```js
class Tint extends LayoutHandler {
	static properties = {
		"--tint": { syntax: "<color>", inherits: false, initialValue: "transparent" },
	};

	static rules = [{
		type: "declaration",
		match: ({ property }) => property === "tint" || property === "-vendor-tint",
		transform: () => ({ property: "--tint" }),
	}];

	afterMeasure({ root }) {
		for (const element of root.querySelectorAll("p")) {
			const tint = getComputedStyle(element).getPropertyValue("--tint");
		}
	}
}
```

## Development

```sh
npm install
npm start      # dev server at http://localhost:9090/
npm run build  # build dist/paged.js and dist/paged.polyfill.js
npm test       # Playwright tests in test/
npm run lint   # eslint src test specs
npm run specs  # build and run the print specs

npm run docker-specs                        # run specs in Docker
PAGED_PDF_REVIEW=true npm run docker-specs  # also compare PDFs
npm run docker-update-specs                 # update PDF baselines
```

## Community

Chat on [Matrix](https://matrix.to/#/!yvXIwiIjybIgxBkMcv:matrix.org?via=matrix.org),
report bugs on [GitHub issues](https://github.com/pagedjs/pagedjs/issues), or
see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT License](LICENSE.md)
