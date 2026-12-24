#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { installChrome, MissingBrowserError } from "../chrome.js";
import { PagedPrinter } from "../PagedPrinter.js";

const HELP = `Usage: paged [options] <input>
       paged install [options]

Print an HTML/XHTML file or URL to PDF with Paged.js

Options:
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

paged install downloads Chrome for Testing, which the first print does otherwise.

Install options:
  --with-deps                   Also install the system libraries that Chrome needs
                                on Debian and Ubuntu
  --force                       Download again over an existing copy
`;

const PRINT_OPTIONS = {
	output: { type: "string", short: "o" },
	style: { type: "string", multiple: true },
	"additional-script": { type: "string", multiple: true },
	timeout: { type: "string", short: "t", default: "0" },
	chrome: { type: "string" },
	"pdf-ua": { type: "boolean" },
	help: { type: "boolean", short: "h" },
};

const INSTALL_OPTIONS = {
	"with-deps": { type: "boolean" },
	force: { type: "boolean" },
	help: { type: "boolean", short: "h" },
};

try {
	const args = process.argv.slice(2);
	if (args[0] === "install") await runInstall(args.slice(1));
	else await runPrint(args);
} catch (error) {
	console.error(`Error: ${error.message}`);
	process.exitCode = 1;
}

async function runInstall(args) {
	const { values } = parseArgs({ args, options: INSTALL_OPTIONS });
	if (values.help) {
		process.stdout.write(HELP);
		return;
	}
	await installChrome({ withDeps: values["with-deps"], force: values.force });
	console.error("Chrome for Testing is installed");
}

async function runPrint(args) {
	const { values, positionals } = parseArgs({ args, options: PRINT_OPTIONS, allowPositionals: true });
	if (values.help) {
		process.stdout.write(HELP);
		return;
	}
	if (positionals.length !== 1) {
		throw new Error(`Expected one input file or URL, got ${positionals.length}. See paged --help`);
	}
	const [input] = positionals;
	const printer = new PagedPrinter({
		styles: values.style,
		additionalScripts: values["additional-script"],
		timeout: readTimeout(values.timeout),
		pdfUA: values["pdf-ua"],
		chrome: values.chrome ?? process.env.PAGED_CHROME,
	});

	// PDF bytes can go to stdout, so every message goes to stderr.
	printer.on("loading", (url) => console.error(`Loading ${url}`));
	printer.on("rendered", (pages) => console.error(`Rendered ${pages} ${pages === 1 ? "page" : "pages"}`));
	printer.on("warning", (message) => console.error(`Warning: ${message}`));

	const pdf = await printer.pdf(input).catch(async (error) => {
		if (!(error instanceof MissingBrowserError)) throw error;
		await installChrome();
		return printer.pdf(input);
	});
	if (values.output) {
		await writeFile(values.output, pdf);
		console.error(`Saved ${values.output}`);
	} else {
		await writeOutput(pdf);
	}
}

function readTimeout(value) {
	const milliseconds = Number(value);
	if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) {
		throw new Error("Timeout must be a nonnegative integer");
	}
	return milliseconds;
}

function writeOutput(bytes) {
	return new Promise((resolve, reject) => {
		// A reader that closes the pipe early causes an error event as well as a failed write.
		process.stdout.on("error", reject);
		process.stdout.write(bytes, (error) => error ? reject(error) : resolve());
	});
}
