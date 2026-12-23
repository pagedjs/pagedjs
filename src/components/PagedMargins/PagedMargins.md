# PagedMargins

The PagedMargins components facilitates rendering page-margin boxes as defined in the [W3C Paged Media Module](https://www.w3.org/TR/css-page-3/#margin-boxes). The components aim to cover the standard, and support some functionality beyond the standard.

---

## Usage

The paged-margins component renders the page-margin boxes. It is intended to be
used with a paged-page component. But can also be used by itself:

```html
<paged-margins></paged-margins>
```


### Update completion

`await margins.updateComplete` waits for the margins component's Lit update,
which renders the boxes and their slots. Await this promise before reading
`marginBoxes` or a box's slot assignments. The boxes render nothing of their
own, so there is nothing further to wait for.

The wait is asynchronous and leaves the main thread available. Resolution covers
the component update; it does not guarantee that the browser has painted it.
The resolved boolean is the margins component's Lit completion result: `true` if
its update scheduled no further update.

### Assigning content

The paged-margins component renders a series of page-margin boxes. Content can be assigned through CSS, as defined in the standard, or the DOM, beyond the standard.

A box on an edge takes the size its content needs along that edge, as css-page-3 §5.3 describes: a centre box stays centred, and boxes beside it share what is left. A box renders its `::before` above its slotted content, and each follows the box's `--paged-margin-vertical-position`, which `vertical-align: top | middle | bottom` in an `@page` margin rule sets; with both present they meet only when aligned to the top, so set `content: none` on a box filled from the DOM.

#### CSS

Content can be assigned with CSS through a combination of a `::part`-selector
which targets the relevant `<margin-box>` and a `::before` or `::after` pseudo-selector
which create a pseudo-element.

This snippet will render a `<paged-margins>` with the text 'Hello, world!' printed
at the top center.

Note: the `<paged-margins>` doesn't have an inherent size, much a like a `<div>`. The component is expected to be used in contexts where it either receives geometry from its parent or it being set with CSS, like in the example code:

```html
<style>
paged-margins {
  width: 210mm;
  height: 297mm;
}

paged-margins::part(top-center)::before {
  content: "Hello, world!";
}
</style>

<paged-margins></paged-margins>
```

#### DOM

Content can also be assigned directly in the DOM by inserting elements into the provided slots. The `<paged-margin-content>` component is the most transparent way to insert plain text. But arbitrary elements can be assigned to the slots.

This snippet will render a paged-margin box with the text 'Hello, world!' printed at the top center. It uses the `<paged-margin-content>` component and targets the margin-box with the `slot`-attribute.

```html
<style>
paged-margins {
  width: 210mm;
  height: 297mm;
}
</style>

<paged-margins>
  <paged-margin-content slot="top-center">Hello, world!</paged-margin-content>
</paged-margins>
```

It is possible to assign any HTML-element to a marginbox using the slot attribute. This snippet will render a h1 element at the top center of the page.

```html
<style>
paged-margins {
  width: 210mm;
  height: 297mm;
}
</style>

<paged-margins>
  <h1 slot="top-center">Hello, world!</h1>
</paged-margins>
```

### Setting the margin size

The paged-margins component has default margins of 15mm. The margin-sizes can be influenced through four custom css properties: `--paged-margin-top`, `--paged-margin-right`, `--paged-margin-bottom` & `--paged-margin-left`.

```html
<style>
paged-margins {
  width: 210mm;
  height: 297mm;

  --paged-margin-top: 30mm;
  --paged-margin-right: 10mm;
  --paged-margin-bottom: 10mm;
  --paged-margin-left: 10mm;
}
</style>

<paged-margins>
  <paged-margin-content slot="top-center">Hello, world!</paged-margin-content>
</paged-margins>
```


### Styling the page-margin boxes

The `paged-margins` component exposes a set of parts to style and set content on the margin-boxes. The parts for the individual page-margin boxes follow the naming scheme of the paged media spec.

The following sample changes the font-style and background for the bottom-center page-margin box:

```html
<style>
  paged-margins {
    width: 210mm;
    height: 297mm;
  }

  paged-margins::part(bottom-center) {
    color: white;
    background: black;
    font-weight: bold;
  }

  paged-margins::part(bottom-center)::before {
    content: "Hello, world!";
  }
</style>

<paged-margins></paged-margins>
```

### Adjusting dimensions of variable size page-margin boxes

As defined in the W3C specification the width and height of the corner page-margin boxes is fixed and defined by the margin size. The space in between the corners is divided into three boxes which have either a variable width on the top and bottom of the page, or a variable height on the left and right side of the page. The page-margin component wraps these boxes in a margin-box-group and uses a grid to control the dimensions of the boxes in the group.

The component exposes five parts to select either all, or an individual group allowing to change the grid and thus the size of the boxes.

| Part | Description |
| ---- | ----------- |
| margin-box-group | all the page-margin box groups |
| margin-box-group-top | top page-margin box group: top-left, top-center & top-right |
| margin-box-group-right | right page-margin box group: right-top, right-middle & right-bottom |
| margin-box-group-bottom | bottom page-margin box group: bottom-left, bottom-center & bottom-right |
| margin-box-group-left | left page-margin box group: left-top, left-middle & left-bottom |

The following sample adjusts the grid of the margin-box-group-top to make the top-center page-margin box occupy the full width between the corner boxes.

```html
<style>
  paged-margins {
    width: 210mm;
    height: 297mm;
  }

  paged-margins::part(margin-box-group-top) {
    grid-template-columns: 0 1fr 0;
  }

  paged-margins::part(top-center) {
    color: white;
    background: black;
    font-weight: bold;
  }

  paged-margins::part(top-center)::before {
    content: "Hello, world!";
  }
</style>

<paged-margins></paged-margins>
```

### Special parts (groups)

In addition to the individual boxes the component also offers parts to target all the page-margin boxes or a side of the sheet. The corner boxes are always part of two sides, example, the top-left-corner box will be targeted by both the `left` as well as the `top`-part.

| Part | Description |
| ---- | ----------- |
| margin-box | all the page-margin boxes |
| top | all page-margin boxes on the top side of the page, including top left corner and top right corner |
| right | all page-margin boxes on the right side of the page, including top right and bottom right corner. |
| bottom | all page-margin boxes on the bottom side of the page, including bottom left corner and bottom right corner. |
| left | all page-margin boxes on the left side of the page, including top left corner and bottom left corner |

The sample below uses the `margin-box` part to set the background of all page-margin boxes while it uses the part `left` to set the color of the page-margin boxes on the left side of the page.

```html

<style>
paged-margins {
  width: 210mm;
  height: 297mm;

  --paged-margin-top: 30mm;
  --paged-margin-right: 10mm;
  --paged-margin-left: 10mm;
  --paged-margin-bottom: 10mm;
}

paged-margins::part(margin-box) {
  background: grey;
}

paged-margins::part(left) {
  background: red;
}
</style>

<paged-margins></paged-margins>

```

Note: the parts are not meant to be used to set the margin sizes (or the block size of the page-margin boxes), this might lead to unexpected results.

---

## API

- [PagedMargins](#pagedmargins-paged-margins)
- [PagedMarginBox](#pagedmarginbox-paged-margin-box)
- [PagedMarginContent](#pagedmargincontent-paged-margin-content)

### PagedMargins `<paged-margins>`

#### properties

| Property | Attribute | Type | Default | Description |
| -------- | --------- | ---- | ------- | ----------- |
| marginBoxes | | { str: MarginBox \| null} \| null | | Returns a dictionary with the MarginBoxes or null. Keys are the names of the page-margin boxes. |
| marginBoxNames | margin-boxes | string \| null | `null` | Space-separated box names. When set, only the listed boxes render, and a group only when it holds a listed box; `marginBoxes` is null for the rest. Absent, all 16 render. Reflected. |


#### Slots

| Slot | Type | Default | Description |
| ---- | ---- | ------- | ----------- |
| top-left-corner | Element | `<empty>` | top left corner page-margin box |
| top-left | Element | `<empty>` | top left page-margin box |
| top-center | Element | `<empty>` | top center page-margin box |
| top-right | Element | `<empty>` | top right page-margin box |
| top-right-corner | Element | `<empty>` | top right corner page-margin box |
| left-top | Element | `<empty>` | left top page-margin box |
| left-middle | Element | `<empty>` | left middle page-margin box |
| left-bottom | Element | `<empty>` | left bottom page-margin box |
| right-top | Element | `<empty>` | right top page-margin box |
| right-middle | Element | `<empty>` | right middle page-margin box |
| right-bottom | Element | `<empty>` | right bottom page-margin box |
| bottom-left-corner | Element | `<empty>` | bottom left corner page-margin box |
| bottom-left | Element | `<empty>` | bottom left page-margin box |
| bottom-center | Element | `<empty>` | bottom center page-margin box |
| bottom-right | Element | `<empty>` | bottom right page-margin box |
| bottom-right-corner | Element | `<empty>` | bottom right corner page-margin box |

#### Parts

| Part | Description |
| ---- | ----------- |
| margin-box | all the page-margin boxes |
| top | all page-margin boxes on the top side of the page, including top left corner and top right corner |
| right | all page-margin boxes on the right side of the page, including top right and bottom right corner. |
| bottom | all page-margin boxes on the bottom side of the page, including bottom left corner and bottom right corner. |
| left | all page-margin boxes on the left side of the page, including top left corner and bottom left corner |
| margin-box-group | all the page-margin box groups |
| margin-box-group-top | top page-margin box group: top-left, top-center & top-right |
| margin-box-group-right | right page-margin box group: right-top, right-middle & right-bottom |
| margin-box-group-bottom | bottom page-margin box group: bottom-left, bottom-center & bottom-right |
| margin-box-group-left | left page-margin box group: left-top, left-middle & left-bottom |
| top-left-corner | the top left corner page-margin box |
| top-left | top left page-margin box |
| top-center | top center page-margin box |
| top-right | top right page-margin box |
| top-right-corner | top right corner page-margin box |
| left-top | the left top page-margin box |
| left-middle | the left middle page-margin box |
| left-bottom | the left bottom page-margin box |
| right-top | the right top page-margin box |
| right-middle | the right middle page-margin box |
| right-bottom | the right bottom page-margin box |
| bottom-left-corner | bottom top left corner page-margin box |
| bottom-left | bottom left page-margin box |
| bottom-center | bottom center page-margin box |
| bottom-right | bottom right page-margin box |
| bottom-right-corner | bottom right corner page-margin box |

#### Custom CSS Properties

| Property | Type | Default | Description |
| -------- | ---- | ------- | ----------- |
| \--paged-margin-top | length | 15mm | Size of the top margin |
| \--paged-margin-right | length | 15mm | Size of the right margin |
| \--paged-margin-bottom | length | 15mm | Size of the bottom margin |
| \--paged-margin-left | length | 15mm | Size of the left margin |
| \--paged-margin-vertical-position | percentage | 50% | Vertical position of a margin box's `::before` and slotted content, set on the box part: 0% top, 100% bottom. `left-top` and `right-top` default to 0%, `left-bottom` and `right-bottom` to 100%. |

---

### PagedMarginBox `<paged-margin-box>`

Component used within the PagedMargins Shadow DOM. It has no shadow root of its own: the named slot that `<paged-margins>` places in each box is the box's child, and two properties give access to the content assigned to it.

#### properties

| Property | Attribute | Type | Default | Description |
| -------- | --------- | ---- | ------- | ----------- |
| slottedNodes | | Node[] | | Returns an array with the box's element and text children, each child slot replaced by the nodes assigned to it (or its fallback content). A box without a child slot returns its own children. |
| slottedElements | | Element[] | | Returns the elements among `slottedNodes`. |

---

### PagedMarginContent `<paged-margin-content>`

Component used to assign text content to a PagedMarginBox. It has no shadow root; its children render as its own children.
