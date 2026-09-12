import { test, expect } from "../browser-fixture.js";

test.describe("PagedPage", () => {
	test("mirrors --paged- annotations from the fragmentainer onto the host", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { pageWithFragment } = await import("/test/fixtures/paged-page.js");
			const values = [];
			try {
				const { page } = await pageWithFragment({
					"--paged-page": "4",
					"--paged-string-first-title": "\"Chapter\"",
				});
				values.push(page.style.getPropertyValue("--paged-page"));
				values.push(page.style.getPropertyValue("--paged-string-first-title"));
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toBe("4");
		expect(values[1]).toBe("\"Chapter\"");
	});

	test("copies nothing outside the --paged- namespace", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { pageWithFragment } = await import("/test/fixtures/paged-page.js");
			const values = [];
			try {
				const { page } = await pageWithFragment({ "--theme-accent": "red", color: "blue" });
				values.push(page.style.getPropertyValue("--theme-accent"));
				values.push(page.style.getPropertyValue("color"));
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toBe("");
		expect(values[1]).toBe("");
	});

	test("hands the engine's page value to the cascade", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { PagedPage } = await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const values = [];
			try {
				values.push(PagedPage.styles.cssText);
				values.push(PagedPage.styles.cssText);
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toContain("counter-set: page var(--paged-page);");
		expect(values[1]).toContain("counter-increment: page;");
	});

	test("leaves a standalone page to its own counter increment", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle } = await import("/test/fixtures/paged-page.js");
			let value;
			try {
				const page = document.createElement("paged-page");
				document.body.appendChild(page);
				await settle(page);
				value = page.style.getPropertyValue("--paged-page");
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return value;
		});
		expect(value).toBe("");
	});

	test("places nothing in a box that asked for no running element", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle, pageWithFragment } = await import("/test/fixtures/paged-page.js");
			let value;
			try {
				const { page, container } = await pageWithFragment();
				container.runningElements = { header: { first: document.createElement("h1") } };
				page.appendChild(container);
				await settle(page);
				for (const { id: name } of Object.values(page.marginsArea.marginBoxes)) {
					value = page.querySelector(`[slot="${name}"]`);
				}
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return value;
		});
		expect(value).toBe(null);
	});

	test("settles its margins and their boxes within a single update", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const values = [];
			try {
				const page = document.createElement("paged-page");
				document.body.appendChild(page);
				await page.updateComplete;
				values.push(page.marginsArea.marginBoxes.topCenter?.id);
				values.push(page.marginsArea.marginBoxes.topCenter.slottedElements);
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toBe("top-center");
		expect(values[1]).toEqual([]);
	});

	test("settles a margins element supplied through the slot too", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			let value;
			try {
				const page = document.createElement("paged-page");
				const margins = document.createElement("paged-margins");
				margins.setAttribute("slot", "margins");
				page.appendChild(margins);
				document.body.appendChild(page);
				await page.updateComplete;
				value = page.marginsArea.marginBoxes.bottomCenter?.id;
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return value;
		});
		expect(value).toBe("bottom-center");
	});

	test("reaches the boxes of the default margins element the slot falls back to", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle } = await import("/test/fixtures/paged-page.js");
			const values = [];
			try {
				const page = document.createElement("paged-page");
				document.body.appendChild(page);
				await settle(page);
				values.push(page.marginsArea?.localName);
				values.push(page.marginsArea.marginBoxes.topCenter?.id);
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toBe("paged-margins");
		expect(values[1]).toBe("top-center");
	});

	test("reaches the boxes of a margins element supplied through the slot", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle } = await import("/test/fixtures/paged-page.js");
			const values = [];
			try {
				const page = document.createElement("paged-page");
				const margins = document.createElement("paged-margins");
				margins.setAttribute("slot", "margins");
				page.appendChild(margins);
				document.body.appendChild(page);
				await settle(page);
				values.push(page.marginsArea === margins);
				values.push(page.marginsArea.marginBoxes.bottomCenter?.id);
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toBe(true);
		expect(values[1]).toBe("bottom-center");
	});

	test("shows marks from the cascaded mark flags and bleed custom properties", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle, addPageStyle, visibleMarks } = await import("/test/fixtures/paged-page.js");
			const values = [];
			try {
				addPageStyle(`
							paged-page {
								--paged-mark-crop: 1;
								--paged-mark-cross: 1;
								--paged-bleed: 3mm;
							}
						`);
				const page = document.createElement("paged-page");
				document.body.appendChild(page);
				await settle(page);
				values.push(visibleMarks(page, ".paged-crop"));
				values.push(visibleMarks(page, ".paged-cross"));
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toBe(4);
		expect(values[1]).toBe(4);
	});

	test("shows marks from rules matching the reflected page identity and state attributes", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle, addPageStyle, visibleMarks } = await import("/test/fixtures/paged-page.js");
			let value;
			try {
				addPageStyle(`
							paged-page[name="chapter"][first] {
								--paged-mark-crop: 1;
								--paged-bleed: 3mm;
							}
						`);
				const page = document.createElement("paged-page");
				page.name = "chapter";
				page.first = true;
				document.body.appendChild(page);
				await settle(page);
				value = visibleMarks(page, ".paged-crop");
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return value;
		});
		expect(value).toBe(4);
	});

	test("paints no marks when the cascaded bleed custom property is zero", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle, addPageStyle, visibleMarks } = await import("/test/fixtures/paged-page.js");
			const values = [];
			try {
				addPageStyle(`
							paged-page {
								--paged-mark-crop: 1;
								--paged-mark-cross: 1;
								--paged-bleed: 0px;
							}
						`);
				const page = document.createElement("paged-page");
				document.body.appendChild(page);
				await settle(page);
				values.push(visibleMarks(page, ".paged-crop"));
				values.push(visibleMarks(page, ".paged-cross"));
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values).toEqual([0, 0]);
	});

	test("exposes the composed footnote area separately from the content area", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { settle } = await import("/test/fixtures/paged-page.js");
			const values = [];
			try {
				const page = document.createElement("paged-page");
				const content = document.createElement("article");
				const footnotes = document.createElement("div");
				footnotes.setAttribute("data-footnote-area", "");
				content.appendChild(footnotes);
				page.appendChild(content);
				document.body.appendChild(page);
				await settle(page);
				values.push(page.contentArea === content);
				values.push(page.footnotesArea === footnotes);
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values).toEqual([true, true]);
	});

	test("injects only its page-specific sheet when self-configuration is enabled", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const values = [];
			try {
				const originalSheets = [...document.adoptedStyleSheets];
				const page = document.createElement("paged-page");
				page.name = "standalone";
				page.width = "210mm";
				page.height = "297mm";
				page.inject = true;
				document.body.appendChild(page);
				const injected = document.adoptedStyleSheets.find(
					(sheet) => !originalSheets.includes(sheet),
				);
				const cssText = [...injected.cssRules].map((rule) => rule.cssText).join("\n");
				values.push(document.adoptedStyleSheets.length - originalSheets.length);
				values.push(cssText);
			} finally {
				document.body.replaceChildren();
				document.head.querySelectorAll("style[data-test]").forEach((style) => {
					style.remove();
				});
			}
			return values;
		});
		expect(values[0]).toBe(1);
		expect(values[1]).toContain("@page standalone");
		expect(values[1]).not.toContain("@media print");
	});

	test("adopts one page sheet across reconnects and withdraws it on removal", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const added = (original) =>
				document.adoptedStyleSheets.filter((sheet) => !original.includes(sheet));
			const values = {};
			try {
				const originalSheets = [...document.adoptedStyleSheets];
				const first = document.createElement("div");
				const second = document.createElement("div");
				document.body.append(first, second);
				const page = document.createElement("paged-page");
				page.name = "reattached";
				page.inject = true;
				first.appendChild(page);
				second.appendChild(page);
				page.remove();
				page.name = "renamed";
				first.appendChild(page);
				values.connected = added(originalSheets).length;
				values.cssText = [...added(originalSheets)[0].cssRules]
					.map((rule) => rule.cssText)
					.join("\n");
				page.remove();
				values.removed = added(originalSheets).length;
			} finally {
				document.body.replaceChildren();
			}
			return values;
		});
		expect(values.connected).toBe(1);
		expect(values.cssText).toContain("@page renamed");
		expect(values.cssText).not.toContain("reattached");
		expect(values.removed).toBe(0);
	});
});
