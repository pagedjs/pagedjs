# paged

Print HTML documents to PDF from the command line with Paged.js and [Chrome for Testing](https://developer.chrome.com/blog/chrome-for-testing).

## Installation

Requires Node.js 22.12 or later.

Run it without installing:

```
npx pagedjs@alpha book.html -o book.pdf
```

Or install the `paged` command:

```
npm install -g pagedjs@alpha
paged book.html -o book.pdf
```

Use `npx pagedjs@alpha`, not `npx paged`: the `paged` package on npm is an unrelated project.

The first time it prints, `paged` downloads the Chrome for Testing build that this version of `paged` uses, about 200 MB. It does not need Puppeteer or Playwright. Installing the npm package never downloads a browser.

To download the browser ahead of time, such as in a Docker image or CI, run:

```
paged install
```

- `--with-deps` also installs the system libraries that Chrome needs on Debian and Ubuntu.
- `--force` downloads again over an existing copy.

Chrome goes in `~/.cache/pagedjs`. These environment variables apply to both `paged install` and `paged`:

- `PAGED_CACHE_DIR` keeps it in another directory.
- `PAGED_DOWNLOAD_URL` downloads from a mirror of `https://storage.googleapis.com/chrome-for-testing-public`.
- `NODE_USE_ENV_PROXY=1` makes Node.js use the proxy in `HTTPS_PROXY`. It needs Node.js 22.21 or 24.5.

### Using an existing Chrome

`--chrome` prints with a Chrome that is already on the computer, and downloads nothing:

```
paged book.html --chrome stable -o book.pdf
paged book.html --chrome /usr/bin/google-chrome -o book.pdf
```

For the command, the `PAGED_CHROME` environment variable takes the same values. Use a recent Chrome: `paged` is tested only with the version that it downloads, and line and page breaks can differ in others.

## Generating a PDF

```
paged ./path/to/index.html -o result.pdf
```

The input is a local HTML or XHTML file, or an `http:` or `https:` URL. Without `-o`, the PDF goes to stdout. Progress, warnings and errors always go to stderr, and a failed print exits with a nonzero code.

```
paged https://example.com/book.html > book.pdf
```

The PDF is tagged for accessibility and has bookmarks for the document's headings. Page sizes come from the document's `@page` rules.

Only print local files that you trust, because they can read other local files. On Linux, Chrome runs without its sandbox.

## Options

```
-o, --output <file>           Write the PDF to a file (defaults to stdout)
--style <style>               Add a CSS stylesheet (repeatable)
--additional-script <script>  Add a JavaScript file before rendering (repeatable)
-t, --timeout <ms>            Maximum time in milliseconds, from launching
                              Chrome to the finished PDF (default: 0, no limit)
--chrome <path>               Use this Chrome instead of the downloaded one: a path,
                              or stable, beta, dev or canary for an installed
                              Google Chrome
--pdf-ua                      Mark the PDF as accessible (PDF/UA-1), unless one of the
                              checks fails. Validate it yourself first
-h, --help                    Display help
```

Both `--style` and `--additional-script` take a path or a URL. Styles are added after the document's own. For a document loaded from a web address, relative URLs inside a local stylesheet resolve against the document.

### Metadata

The document's `<title>` and `<meta>` tags fill in the PDF's properties, in both the Info dictionary and the XMP metadata:

| HTML | PDF property |
| --- | --- |
| `<title>` | Title |
| `<meta name="author">` | Author |
| `<meta name="subject">` | Subject |
| `<meta name="keywords">` | Keywords |
| `<meta name="creator">` | Creator, the application that made the document (defaults to Chrome and Paged.js) |
| `<meta name="producer">` | Producer, the application that made the PDF (defaults to Chrome's PDF library) |
| `<meta name="creationDate">`, `<meta name="modDate">` | Creation and modification dates (default to the time of printing) |

Dates use the ISO 8601 format, such as `2009-04-01` or `2009-04-01T10:30:00+02:00`. A time without an offset is in UTC.

### Bleed

Each PDF page is the size of the whole sheet, including any `bleed` from the `@page` rule. The PDF's trim box marks the finished page inside it.

### Accessibility

Chrome tags the headings, paragraphs, lists, tables, images and links, and the command finishes the PDF:

- Backgrounds, borders, printer's marks, repeated table headers and everything in margin boxes, including `position: running()` elements, become artifacts, which assistive technology skips. So does content with `aria-hidden="true"` or an empty `alt`, the generated text of an `<hr>`, and an inline `<svg>` without a label. A heading in a margin box gets no bookmark.
- Each link gets a description with its whole text, even where it wraps or continues on the next page. The text includes the `alt` of its images, and an `aria-labelledby` or `aria-label` replaces it.
- The document's language is the `lang` of its `<body>` or `<html>` element.

Every print also checks the document, and warns about:

- a missing title or language
- images without an `alt` attribute
- heading levels that skip, such as an `h3` after an `h1`, or that start below `h1`. A heading that `clip-path` hides has no tag, so it does not count
- text without a tag, such as `inert` content, frames and the value of a `<select>`
- a labelled `<svg>` or `<canvas>` without a tag: an `<svg>` needs `role="img"`, and a canvas must be drawn in the `after` callback of `PagedConfig`
- links without a description
- links without a tag, in repeated table headers and margin boxes

`--pdf-ua` adds the PDF/UA-1 identifier, which claims that the PDF is accessible. If any check failed, the command leaves the identifier out and says why. The checks cannot find every problem, so validate the PDF with a tool such as [veraPDF](https://verapdf.org), and check by hand that the reading order and the alternative text make sense.

Current limits:

- Links in repeated table headers and margin boxes stay clickable, but assistive technology cannot find them, so a document with them never gets the identifier.
- Text without a tag that lies on top of hidden content, such as a watermark, is not reported.
- The quotation marks of `<q>` and footnote numbers in an author's `@counter-style` have no tag, so a document with either fails the check for text without one.
- Chrome decides most of the tags. It gives most ARIA roles, such as `doc-footnote`, no tag of their own.

### Custom handlers

Additional scripts run after Paged.js loads and before it renders. They can add handlers through `window.Paged`:

```js
Paged.Fragmenter.handlers.push(class extends Paged.LayoutHandler {
	afterPage({ page }) {
		page.classList.add("printed");
	}
});
```

`window.PagedConfig` can also set `before` and `after` callbacks and the `settings` passed to `PagedPreview`. The command waits for a promise that either callback returns.

The document can keep its Paged.js polyfill script for previews in a browser. The command blocks that script and uses its own version, which loads after the document's scripts have run, so a document registers its handlers in `before`. A copy of Paged.js that the command does not recognize, such as one inside a bundle, stops the print with an error.

## Moving from pagedjs-cli

`paged` replaces the `pagedjs-cli` command. These options from `pagedjs-cli` 0.4 no longer exist:

| Option | Replacement |
| --- | --- |
| `-i, --inputs` | Pass the input as the first argument. |
| `-l, --landscape`, `-s, --page-size`, `-w, --width`, `-h, --height` | Set `@page { size: … }` in the document or a `--style` file. `-h` now shows the help. |
| `--outline-tags` | Chrome creates the bookmarks from `h1` to `h6`. |
| `--warn` | Warnings are always written to stderr. |
| `-d, --debug`, `-x, --html` | Preview the document in a browser with Paged.js. |
| `--media` | The command always uses `print` media. |
| `--disable-script-injection`, `--forceTransparentBackground`, `-b, --blockLocal`, `-r, --blockRemote`, `--allowedPath`, `--allowedDomain`, `--browserEndpoint`, `--browserArgs`, `--extra-header` | None. |

`-o` now requires a filename.

The command no longer restricts which files and addresses a document can load.

## Node.js

```js
import { PagedPrinter } from "pagedjs/printer.js";

const printer = new PagedPrinter({ styles: ["print.css"] });
printer.on("warning", (message) => console.warn(message));
const pdf = await printer.pdf("book.html");
```

The options are `styles`, `additionalScripts`, `timeout`, `pdfUA` and `chrome`, with the same meaning as on the command line.

`PagedPrinter` does not download the browser. It rejects with a `MissingBrowserError` until `paged install` has run.

## Development

`npm run build` bundles `browser.js` with Paged.js into `dist/paged.printer.js`, which `PagedPrinter` injects into the document. It also bundles `pdf/postprocess.js` with the parts of `@libpdf/core` that it uses into `dist/paged.pdf.js`, and `puppeteer.js` with the downloader and launcher from `@puppeteer/browsers` into `dist/paged.chrome.js`, so installing `pagedjs` does not install those libraries. `npm run test:printer` builds it and prints documents with the command. The Chrome version is set in `chrome.js`.
