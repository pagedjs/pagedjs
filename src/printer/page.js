import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";

/**
 * A Chrome page.
 *
 * Emits `warning` with the text of each console warning, console error or
 * uncaught exception in the document.
 */
export class Page extends EventEmitter {
	#session;
	#pendingAssets = new Set();

	/** @param {EventEmitter & {send: function(string, object=): Promise<object>}} session */
	constructor(session) {
		super();
		this.#session = session;
		session.on("Runtime.consoleAPICalled", ({ type, args, stackTrace }) => {
			this.#warn(type, args.map(consoleText).join(" "), stackTrace?.callFrames[0]?.url);
		});
		session.on("Log.entryAdded", ({ entry }) => {
			// Chrome requests this icon for every site.
			if (/^https?:\/\/[^/]+\/favicon\.ico$/.test(entry.url)) return;
			this.#warn(entry.level, entry.text, entry.url);
		});
		session.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
			this.emit("warning", exceptionText(exceptionDetails).replace(/\n\s+at [^]*/, ""));
		});
		// An open dialog stops the page's scripts.
		session.on("Page.javascriptDialogOpening", ({ type }) => {
			session.send("Page.handleJavaScriptDialog", { accept: type === "beforeunload" });
		});
		session.on("Network.requestWillBeSent", ({ requestId, type, request }) => {
			if (["Image", "Font"].includes(type) && !request.url.startsWith("data:")) this.#pendingAssets.add(requestId);
		});
		for (const event of ["Network.loadingFinished", "Network.loadingFailed"]) {
			session.on(event, ({ requestId }) => {
				if (this.#pendingAssets.delete(requestId) && !this.#pendingAssets.size) this.emit("settled");
			});
		}
	}

	#warn(level, text, url) {
		if (["warning", "error"].includes(level)) this.emit("warning", url ? `${text} (${url})` : text);
	}

	/**
	 * Turn on the events, emulate print media and allow the injected scripts.
	 *
	 * @returns {Promise<void>}
	 */
	async prepare() {
		const { send } = this.#session;
		await Promise.all([
			send("Page.enable"),
			send("Runtime.enable"),
			send("Log.enable"),
			send("Network.enable"),
			send("Page.setBypassCSP", { enabled: true }),
			send("Emulation.setEmulatedMedia", { media: "print", features: [{ name: "prefers-color-scheme", value: "light" }] }),
			send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false }),
		]);
	}

	/**
	 * Refuse requests without a warning.
	 *
	 * @param {string[]} urls - Whole URLs, where `*` stands for any text.
	 * @returns {Promise<void>}
	 */
	async block(urls) {
		await this.#session.send("Network.setBlockedURLs", { urls });
	}

	/**
	 * Open a URL and wait for the document's `load` event.
	 *
	 * @param {string} url
	 * @returns {Promise<void>}
	 */
	async goto(url) {
		const statuses = new Map();
		const record = ({ requestId, response }) => statuses.set(requestId, response.status);
		this.#session.on("Network.responseReceived", record);
		const { loaderId } = await this.#load(async () => {
			const { errorText } = await this.#session.send("Page.navigate", { url });
			if (errorText) throw new Error(`Failed to load ${url}: ${errorText}`);
		});
		this.#session.off("Network.responseReceived", record);
		// A document's request has the ID of its loader. Local files have no meaningful status.
		const status = statuses.get(loaderId);
		if (status && (status < 200 || status > 299)) throw new Error(`Failed to load ${url}: HTTP ${status}`);
	}

	/**
	 * Answer the requests for scripts under an address. A script that cannot be read gets HTTP 404.
	 *
	 * @param {string} address - Beginning of the scripts' URLs.
	 * @param {function(string): Promise<Buffer>} read - Receives the URL of a script.
	 * @returns {Promise<void>}
	 */
	async serveScripts(address, read) {
		this.#session.on("Fetch.requestPaused", async ({ requestId, request }) => {
			const script = await read(request.url).catch(() => null);
			this.#session.send("Fetch.fulfillRequest", {
				requestId,
				responseCode: script ? 200 : 404,
				responseHeaders: [
					{ name: "Content-Type", value: "text/javascript; charset=utf-8" },
					{ name: "Access-Control-Allow-Origin", value: "*" },
				],
				body: script?.toString("base64"),
			});
		});
		await this.#session.send("Fetch.enable", { patterns: [{ urlPattern: `${address}*` }] });
	}

	/**
	 * Load the current document again from the given HTML, at the same address.
	 *
	 * @param {string} html
	 * @returns {Promise<void>}
	 */
	async reloadAs(html) {
		const { send } = this.#session;
		const address = await this.evaluate(() => location.href.split("#")[0]);
		const respond = ({ requestId, request }) => request.url === address
			? send("Fetch.fulfillRequest", {
				requestId,
				responseCode: 200,
				responseHeaders: [{ name: "Content-Type", value: "text/html; charset=utf-8" }],
				body: Buffer.from(html).toString("base64"),
			})
			: send("Fetch.continueRequest", { requestId });
		this.#session.on("Fetch.requestPaused", respond);
		await send("Fetch.enable", { patterns: [{ resourceType: "Document" }] });
		await this.#load(() => send("Page.reload"));
		await send("Fetch.disable");
		this.#session.off("Fetch.requestPaused", respond);
	}

	#load(start) {
		return new Promise((resolve, reject) => {
			let document;
			const navigated = ({ frame }) => {
				if (!frame.parentId && !frame.unreachableUrl) document = frame;
			};
			const loaded = () => {
				// The blank page that this one replaces can still report its own load.
				if (!document) return;
				this.#session.off("Page.frameNavigated", navigated);
				this.#session.off("Page.loadEventFired", loaded);
				resolve(document);
			};
			this.#session.on("Page.frameNavigated", navigated);
			this.#session.on("Page.loadEventFired", loaded);
			start().catch(reject);
		});
	}

	/**
	 * Call a function in the document. Arguments and the result are copied as JSON.
	 *
	 * @param {function} fn - Can return a promise. It cannot use variables from its own scope.
	 * @param {...*} args
	 * @returns {Promise<*>}
	 */
	async evaluate(fn, ...args) {
		const { result, exceptionDetails } = await this.#session.send("Runtime.evaluate", {
			expression: `(${fn})(...${JSON.stringify(args)})`,
			awaitPromise: true,
			returnByValue: true,
		});
		if (exceptionDetails) throw new Error(exceptionText(exceptionDetails));
		return result.value;
	}

	/**
	 * @param {{path: string}|{url: string}} source
	 * @returns {Promise<void>}
	 */
	async addScript({ path, url }) {
		const text = path && `${await readFile(path, "utf8")}\n//# sourceURL=${path}`;
		await this.evaluate(appendResource, "script", text ? { text } : { src: url });
	}

	/**
	 * @param {{path: string}|{url: string}} source
	 * @returns {Promise<void>}
	 */
	async addStyle({ path, url }) {
		const properties = path ? { textContent: await readFile(path, "utf8") } : { rel: "stylesheet", href: url };
		await this.evaluate(appendResource, path ? "style" : "link", properties);
	}

	/** @returns {Promise<void>} Resolves once no image or font request is pending. */
	async assetsSettled() {
		if (this.#pendingAssets.size) await new Promise((resolve) => this.once("settled", resolve));
	}

	/** @returns {Promise<Buffer>} Tagged PDF with bookmarks, at the page sizes that the CSS sets. */
	async pdf() {
		const { stream } = await this.#session.send("Page.printToPDF", {
			printBackground: true,
			preferCSSPageSize: true,
			generateTaggedPDF: true,
			generateDocumentOutline: true,
			marginTop: 0,
			marginRight: 0,
			marginBottom: 0,
			marginLeft: 0,
			transferMode: "ReturnAsStream",
		});
		const chunks = [];
		let chunk;
		do {
			chunk = await this.#session.send("IO.read", { handle: stream });
			chunks.push(Buffer.from(chunk.data, chunk.base64Encoded ? "base64" : "utf8"));
		} while (!chunk.eof);
		return Buffer.concat(chunks);
	}
}

// Runs in the document.
async function appendResource(name, properties) {
	const element = Object.assign(document.createElement(name), properties);
	const url = properties.src ?? properties.href;
	const loaded = url && new Promise((resolve, reject) => {
		element.onload = resolve;
		element.onerror = () => reject(new Error(`Failed to load ${url}`));
	});
	document.head.append(element);
	await loaded;
}

function consoleText({ type, value, unserializableValue, description }) {
	return value === undefined ? unserializableValue ?? description ?? type : String(value);
}

function exceptionText({ text, exception }) {
	return exception?.description ?? (exception ? consoleText(exception) : text);
}
