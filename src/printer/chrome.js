import { EventEmitter } from "node:events";
import { existsSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Page } from "./page.js";
// Built from puppeteer.js
import {
	Browser, ChromeReleaseChannel, computeExecutablePath, computeSystemExecutablePath, install, launch, uninstall,
} from "../../dist/paged.chrome.js";

// Chrome for Testing version. Line breaks and tags can change between versions,
// so update it on its own: https://googlechromelabs.github.io/chrome-for-testing/
const CHROME = {
	browser: Browser.CHROME,
	buildId: "160.0.8195.19",
	cacheDir: process.env.PAGED_CACHE_DIR ?? join(homedir(), ".cache", "pagedjs"),
};

const ARGS = [
	"--headless",
	"--no-startup-window",
	"--no-first-run",
	"--no-default-browser-check",
	"--disable-background-networking",
	"--disable-component-update",
	"--disable-default-apps",
	"--disable-extensions",
	"--disable-sync",
	"--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,MediaRouter,OptimizationHints",
	"--disable-background-timer-throttling",
	"--disable-renderer-backgrounding",
	// Containers often give /dev/shm only 64 MB.
	"--disable-dev-shm-usage",
	"--force-color-profile=srgb",
	"--hide-scrollbars",
	"--mute-audio",
	// Without these, Chrome asks for the login keychain.
	"--password-store=basic",
	"--use-mock-keychain",
];

// Chrome's helper processes can still be writing to the profile when it closes.
const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 50 };

/** Thrown when Chrome for Testing has not been downloaded. */
export class MissingBrowserError extends Error {
	constructor() {
		super("Chrome for Testing is not installed. Run `paged install` to download it.");
	}
}

/** @returns {string} Path of the Chrome for Testing executable, which may not be installed yet. */
export function chromePath() {
	return computeExecutablePath(CHROME);
}

/**
 * Find a Chrome that is already on this computer.
 *
 * @param {string} chrome - Path of the executable, or the release channel of
 *   an installed Google Chrome: `stable`, `beta`, `dev` or `canary`.
 * @returns {string}
 */
function installedChromePath(chrome) {
	const channel = Object.values(ChromeReleaseChannel).find((name) => name === chrome);
	if (channel) return computeSystemExecutablePath({ browser: Browser.CHROME, channel });
	if (!existsSync(chrome)) throw new Error(`There is no Chrome at ${chrome}`);
	return chrome;
}

/**
 * Download Chrome for Testing unless it is already installed. Progress goes to stderr.
 *
 * @param {object} [options]
 * @param {boolean} [options.withDeps] - Also install the system libraries that Chrome needs on Debian and Ubuntu.
 * @param {boolean} [options.force] - Download again over an existing copy.
 * @returns {Promise<void>}
 */
export async function installChrome({ withDeps = false, force = false } = {}) {
	if (force) await uninstall(CHROME);
	if (!existsSync(chromePath())) console.error(`Downloading Chrome for Testing ${CHROME.buildId} to ${CHROME.cacheDir}`);
	try {
		await install({
			...CHROME,
			baseUrl: process.env.PAGED_DOWNLOAD_URL,
			installDeps: withDeps,
			downloadProgressCallback: "default",
		});
	} catch (error) {
		throw new Error(`Chrome for Testing could not be installed: ${error.message}`, { cause: error });
	}
}

/** A running Chrome, controlled with the DevTools protocol over a pipe. */
export class Chrome {
	#process;
	#profile;
	#sessions = new Map();
	#pending = new Map();
	#lastId = 0;
	#ended;
	#fail;

	/**
	 * Rejects if Chrome cannot start, exits, or a page crashes. Commands in progress never settle then.
	 *
	 * @type {Promise<never>}
	 */
	failed;

	/**
	 * @param {object} [options]
	 * @param {string} [options.chrome] - Path or release channel of a Chrome to use instead of the downloaded one.
	 * @param {string[]} [options.args] - Extra command line switches.
	 * @returns {Promise<Chrome>}
	 */
	static async launch({ chrome, args = [] } = {}) {
		const executablePath = chrome ? installedChromePath(chrome) : chromePath();
		if (!existsSync(executablePath)) throw new MissingBrowserError();
		const profile = await mkdtemp(join(tmpdir(), "paged-chrome-"));
		try {
			return new Chrome(executablePath, profile, args);
		} catch (error) {
			await rm(profile, REMOVE);
			throw startError(error);
		}
	}

	constructor(executablePath, profile, args) {
		this.#profile = profile;
		this.#process = launch({
			executablePath,
			pipe: true,
			env: process.env,
			args: [...ARGS, "--remote-debugging-pipe", `--user-data-dir=${profile}`, ...args],
		});
		// An interrupt exits the process without reaching close().
		process.once("exit", this.#removeProfile);
		const { nodeProcess } = this.#process;
		const { stdio } = nodeProcess;
		// Writing to a Chrome that has exited fails. `failed` reports it.
		stdio[3].on("error", () => {});
		this.#read(stdio[4]);
		// A process that cannot start emits "error" and never "exit".
		this.#ended = new Promise((resolve) => {
			nodeProcess.once("error", (error) => resolve(startError(error)));
			nodeProcess.once("exit", () => {
				resolve(new Error(`Chrome exited unexpectedly\n${this.#process.getRecentLogs().join("\n")}`.trim()));
			});
		});
		this.failed = new Promise((_, reject) => {
			this.#fail = reject;
		});
		this.failed.catch(() => {});
		this.#ended.then(this.#fail);
	}

	/**
	 * @param {string} method
	 * @param {object} [params]
	 * @param {string} [sessionId]
	 * @returns {Promise<object>}
	 */
	send(method, params = {}, sessionId) {
		const id = ++this.#lastId;
		return new Promise((resolve, reject) => {
			this.#pending.set(id, { method, resolve, reject });
			this.#process.nodeProcess.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
		});
	}

	/** @returns {Promise<Page>} */
	async newPage() {
		const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
		const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
		const session = new EventEmitter();
		session.send = (method, params) => this.send(method, params, sessionId);
		session.on("Inspector.targetCrashed", () => this.#fail(new Error("The page crashed")));
		this.#sessions.set(sessionId, session);
		const page = new Page(session);
		await page.prepare();
		return page;
	}

	/** @returns {Promise<void>} */
	async close() {
		this.#process.kill();
		await this.#ended;
		process.off("exit", this.#removeProfile);
		await rm(this.#profile, REMOVE);
	}

	#removeProfile = () => rmSync(this.#profile, REMOVE);

	#read(stream) {
		let chunks = [];
		stream.on("data", (chunk) => {
			let start = 0;
			for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
				chunks.push(chunk.subarray(start, end));
				this.#receive(JSON.parse(Buffer.concat(chunks).toString()));
				chunks = [];
				start = end + 1;
			}
			chunks.push(chunk.subarray(start));
		});
	}

	#receive({ id, method, params, sessionId, result, error }) {
		if (!id) {
			this.#sessions.get(sessionId)?.emit(method, params);
			return;
		}
		const command = this.#pending.get(id);
		this.#pending.delete(id);
		if (error) command.reject(new Error(`${command.method}: ${error.message}`));
		else command.resolve(result);
	}
}

function startError(error) {
	return new Error(`Chrome could not be started: ${error.message}`, { cause: error });
}
