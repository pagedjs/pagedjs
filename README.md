<img style="display: block; margin: 5em 0 auto;" src="assets/pagedjs.png" alt="Paged.js logo - pagination in the browser"/>

Paged.js - Paged Media Tools
===========

Paged.js is an open-source library to display paginated content in the browser and to generate print books using web technology.

It contains a set of handlers for CSS transformations and fragmented layout which polyfill the [Paged Media](https://www.w3.org/TR/css-page-3/) and [Generated Content](https://www.w3.org/TR/css-gcpm-3/) CSS modules, along with hooks to create new handlers for custom properties.

The currently supported properties can be found on [the pagedjs website](https://pagedjs.org/en/documentation/14-supported-feature-of-the-w3c-specifications/).

A quick overview to getting started with Paged Media CSS and Paged.js is available on [pagedjs.org/en/documentation](https://pagedjs.org/en/documentation/).

## NPM Module
```sh
$ npm install pagedjs
```

```js
import { Previewer } from 'pagedjs';

let paged = new Previewer();
let flow = paged.preview(DOMContent, ["path/to/css/file.css"], document.body).then((flow) => {
	console.log("Rendered", flow.total, "pages.");
})
```

## Polyfill

Add the the `paged.polyfill.js` script to replace all `@page` css and render the html page with the Paged Media styles applied:

```html
<script src="https://unpkg.com/pagedjs/dist/paged.polyfill.js"></script>
```

Try the [polyfill with Aurorae](https://s3.amazonaws.com/pagedmedia/pagedjs/examples/polyfill.html).

By default the polyfill will run automatically as soon as the DOM is ready.
However, you can add an async `before` function or return a Promise to delay the polyfill starting.

```html
<script>
	window.PagedConfig = {
		before: () => {
			return new Promise((resolve, reject) => {
				setTimeout(() => { resolve() }, 1000);
			})
		},
		after: (flow) => { console.log("after", flow) },
	};
</script>
```

Otherwise you can disable `auto` running the previewer and call `window.PagedPolyfill.preview();`
whenever you want to start.

```html
<script>
	window.PagedConfig = {
		auto: false,
		after: (flow) => { console.log("after", flow) },
	};

	setTimeout(() => {
		window.PagedPolyfill.preview();
	}, 1000);
</script>
```

## Using with a Content Security Policy

In the event you are using a Content Security Policy to lock down what styles and scripts can be used,
you can configure Paged.js to set a nonce for any style elements it creates.

### NPM Module

When using the NPM Module, you can pass the nonce into the options of the previewer:

```js
import { Previewer } from 'pagedjs';

let paged = new Previewer({ cspNonce: someNonceValue });
```

### Polyfill

When using the polyfill, you can set the nonce into the `window.PagedConfig` object:

```html
<script>
	window.PagedConfig = {
		auto: false,
		after: (flow) => { console.log("after", flow) },
		settings: { cspNonce: someNonceValue },
	};
</script>
```

## Chunker
Chunks up a document into paged media flows and applies print classes.

Examples:

* Process the [first 50 pages of Moby Dick](https://s3.amazonaws.com/pagedmedia/pagedjs/examples/index.html).
* Upload and [chunk an Epub using Epub.js](https://s3.amazonaws.com/pagedmedia/pagedjs/examples/epub.html).

## Polisher
Converts `@page` css to classes, and applies counters and content.

Examples:

* Test [styles for print](https://s3.amazonaws.com/pagedmedia/pagedjs/examples/polisher.html).

### CLI

Command line interface to render out PDFs of HTML files using Puppeteer: [https://github.com/pagedjs/pagedjs-cli](https://github.com/pagedjs/pagedjs-cli).

## Module

Modules are groups of handlers for that apply the layout and styles of a CSS module, such as Generated Content.

New handlers can be registered from `import { registerHandlers } from 'pagedjs'` or by calling `Paged.registerHandlers` on an html page.

```html
<script src="https://unpkg.com/pagedjs/dist/paged.polyfill.js"></script>
<script>
	class MyHandler extends Paged.Handler {
		constructor(chunker, polisher, caller) {
			super(chunker, polisher, caller);
		}

		afterPageLayout(pageFragment, page) {
			console.log(pageFragment);
		}
	}
	Paged.registerHandlers(MyHandler);
</script>
```

Handlers have methods that correspond to the hooks for the parsing, layout and rendering of the Chunker and Polisher. Returning a promise or `async` function from a method in a handler will complete that task before continuing with the other registered methods for that hook.

```js
// Previewer
beforePreview(content, renderTo)
afterPreview(pages)

// Chunker
beforeParsed(content)
filter(content)
afterParsed(parsed)
beforePageLayout(page)
onPageLayout(pageWrapper, breakToken, layout);
afterPageLayout(pageElement, page, breakToken)
finalizePage(pageElement, page, breakToken)
afterRendered(pages)

// Polisher
beforeTreeParse(text, sheet)
beforeTreeWalk(ast)
afterTreeWalk(ast, sheet)
onUrl(urlNode)
onAtPage(atPageNode)
onRule(ruleNode)
onDeclaration(declarationNode, ruleNode)
onContent(contentNode, declarationNode, ruleNode)

// Layout
layoutNode(node)
renderNode(node, sourceNode, layout)
onOverflow(overflow, rendered, bounds)
onBreakToken(breakToken, overflow, rendered)
afterOverflowRemoved(removed, rendered)
beforeRenderResult(breakToken, pageWrapper)
```

## How Pagedjs processes content

Chunker.flow()\
└── Chunker.render() -> Looping through all pages\
└──── Chunker.layout*() -> Handles overflowing pages, adding new ones\
└────── Page.layout() -> Creates new Layout and waits for new Breaktoken\
└──────── Layout.renderTo() -> Iterates through nodes\
└────────── Layout.findBreakToken() -> Tries to find overflow/breaktoken

## Setup
Install dependencies
```sh
$ npm install
```

## Development
Run the local dev-server with livereload and autocompile on [http://localhost:9090/](http://localhost:9090/)
```sh
$ npm start
```

## Deployment
Build the `dist` output: `dist/paged.js` (ES module) and `dist/paged.polyfill.js`
(minified IIFE that runs on load).
```sh
$ npm run build
```

## Testing

Current-engine tests run in Chromium with [Playwright](https://playwright.dev).

### Tests

Behavior tests under `test/`, one folder per `src/` area, load source modules
directly through the browser import map. Every test gets a fresh page and treats
browser errors as failures.

```bash
npm test
```

Use `PAGED_TEST_PORT` to override the behavior-test server port when running
multiple checkouts at once.

### Specs

Browser specs use Playwright. This command builds the library and runs the specs:

```bash
npm run specs
```

PDF comparisons print each spec and compare it with the committed baseline PDF
in the spec's `__pdf_snapshots__` folder. Both PDFs are rendered page by page
with pdf.js on every run, so only the PDFs are committed; a failed comparison
attaches the expected, actual and diff images of each differing page to the
report in `test-results/specs`. Baselines are generated in the Docker image,
since fonts change the layout, so refresh them with `npm run docker-update-specs`
(see below) and review the changed pages before committing. A baseline is only
rewritten when its pages render differently.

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

The specs commands mount `specs` and `test-results`, so regenerated baselines and
test artifacts are written back to the host. Regenerate the baselines with:

```bash
npm run docker-update-specs
```

To run the development server:

```bash
docker run --rm -p 9090:9090 pagedmedia/pagedjs
```

## License

MIT License (MIT), which you can read [here](LICENSE.md)
