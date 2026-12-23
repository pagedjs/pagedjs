
# PagedPage

The **`paged-page`** component represents a printable page with full CSS-controlled geometry, dynamic `@page` sizing, bleed, page-marks, and integrated margin-box rendering via `<paged-margins>`.
It is designed to work seamlessly with `<paged-margins>` but can also be used by itself.

With `inject` enabled, each page instance creates an `@page <name>` rule so that print and preview rendering stay synchronized.

- - -

## Usage

A `<paged-page>` represents a single page:

```html
<paged-page>
  <p>Your page content goes here.</p>
</paged-page>
```

### Page sizing

Standalone pages default to Letter (`8.5in` × `11in`) through `--paged-width`
and `--paged-height`. The `width` and `height` properties default to `null`.
With `inject` enabled, missing or invalid dimensions fall back to `8.5in` and
`11in`; valid explicit dimensions are preserved. The `bleed` attribute adds bleed
to the injected page size.

```html
<paged-page inject width="148mm" height="210mm" bleed="3mm">
  <p>A5 page with bleed.</p>
</paged-page>
```

### Custom page name

```html
<paged-page name="cover">
  <h1>Cover Page</h1>
</paged-page>
```

CSS can target the page by name:

```css
@page cover {
  size: 210mm 297mm;
  margin: 0;
}
```

### Custom margins

Replace the page's own margin boxes by providing a `<paged-margins>`:

```html
<paged-page>
  <paged-margins slot="margins">
    <paged-margin-content slot="top-center">Header</paged-margin-content>
  </paged-margins>
</paged-page>
```

### Margin slots

A child of the page with a margin-box name as its `slot` renders in that box of
the default margins:

```html
<paged-page>
  <span slot="top-center">Header</span>
</paged-page>
```

With custom margins, slot the content on the `<paged-margins>` instead.

### Update completion

`await page.updateComplete` waits for the page's own Lit update, then the active
`<paged-margins>` component.

The wait is asynchronous and leaves the main thread available. Resolution covers
these component updates; it does not guarantee that the browser has painted them.
The resolved boolean is the page's original Lit completion result: `true` if its
own update scheduled no further update. The margins result is not combined.

### Page marks (crop & cross)

The `marks` attribute is the only switch: mark elements render only when it lists `crop` or `cross`, and paint only when bleed > 0. In a preview, each page's attribute is set from its cascaded `@page` `marks` value.

```html
<paged-page inject bleed="3mm" marks="crop cross">
  <p>Printing with crop & cross marks.</p>
</paged-page>
```

- - -

## Page Layout Diagram

Below is an SVG illustrating how `<paged-page>` constructs its layout:
**Bleed → Margin → Page-Area**

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="840" viewBox="0 0 600 840">
  <!-- Bleed area -->
  <rect x="20" y="20" width="560" height="800" fill="#ffe6e6" stroke="#cc0000" stroke-width="2"/>
  <text x="300" y="45" text-anchor="middle" font-size="14" fill="#cc0000">Bleed Area</text>

  <!-- Margin area -->
  <rect x="60" y="60" width="480" height="720" fill="#e6f0ff" stroke="#0052cc" stroke-width="2"/>
  <text x="300" y="85" text-anchor="middle" font-size="14" fill="#0052cc">Margin Area</text>

  <!-- Page area -->
  <rect x="100" y="100" width="400" height="640" fill="#eaffea" stroke="#009933" stroke-width="2"/>
  <text x="300" y="125" text-anchor="middle" font-size="14" fill="#009933">Page Area (content)</text>

  <!-- Labels -->
  <text x="300" y="810" text-anchor="middle" font-size="16" fill="#333">paged-page layout: bleed → margins → page-area</text>
</svg>
```

- - -

## API

### PagedPage `<paged-page>`

- - -

### Properties

| Property | Attribute | Type | Default | Description |
| --- | --- | --- | --- | --- |
| name | name | string | auto-generated | Name used in `@page` rule; reflected. |
| index | index | number \| null | null | Optional index for multi-page systems. |
| width | width | string \| null | `null` | Page width; falls back to `"8.5in"` when `inject` is enabled. |
| height | height | string \| null | `null` | Page height; falls back to `"11in"` when `inject` is enabled. |
| bleed | bleed | string | `"0mm"` | Bleed around the page. |
| margin | margin | string | `""` | Shorthand margin value (`"20mm 10mm"` etc). |
| marks | marks | string \| null | `null` | `"crop"` and/or `"cross"`; reflected. |
| marginBoxNames | margin-boxes | string \| null | `null` | When set, only the listed margin boxes of the page's own render; reflected. |

- - -

### Methods

| Method | Parameters | Returns | Description |
| --- | --- | --- | --- |
| _(none public)_ | —   | —   | No public API methods. Internal routines inject `@page` rules and print setup. |

- - -

### Slots

| Slot | Type | Default | Description |
| --- | --- | --- | --- |
| _(default)_ | Element | —   | Main page content, placed inside the page-area. |
| margins | Element | `<paged-margins>` | Provides custom margins; replaces default margins. |

- - -

### Parts

| Part | Description |
| --- | --- |
| page-area | The main printable content region inside margins. |

_The page renders its own margin boxes, so the `<paged-margins>` parts and slots below apply to `<paged-page>` directly; `marginBoxes` returns them, in the record shape `<paged-margins>.marginBoxes` has, or those of a slotted `<paged-margins>`, which `marginsArea` returns (null otherwise)._

- - -

### Custom CSS Properties

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| \--paged-width | length | 8.5in | Internal page width including bleed. |
| \--paged-height | length | 11in | Internal page height including bleed. |
| \--paged-bleed | length | 0mm | Bleed area around the page. |
| \--paged-margin-top | length | Implementation default | Size of the top margin. |
| \--paged-margin-right | length | Implementation default | Size of the right margin. |
| \--paged-margin-bottom | length | Implementation default | Size of the bottom margin. |
| \--paged-margin-left | length | Implementation default | Size of the left margin. |

When no valid `margin` attribute is provided, all margins default to **1in**.

- - -

## Behavior

### Optional `@page` rule injection

With `inject` enabled, each `<paged-page>` instance installs its own:

```css
@page <name> { size: … }
```

This ensures print dimensions match the element’s rendered size.

### Print marks

When the bleed is greater than 0:

*   `"cross"` creates registration cross marks

*   `"crop"` draws crop lines around the bleed box


- - -
