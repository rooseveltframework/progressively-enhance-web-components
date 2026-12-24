## 2.2.0

- Fixed a folder that a symbolic link points to only being enhanced in one of the places it appears.
- Fixed `light` mode dropping children that have no `slot` attribute, and moving the others out of tags such as `<if admin>`.
- Fixed template language tags (`{{ }}`, `{% %}`, `{# #}`, `{! !}` and `<% %>`) being altered in invocations and in component definitions.
- Fixed the rest of a file not being enhanced after a template language comment, an `<svg>` or a sentence that mentions an element such as `<template>` or `<title>`.
- Fixed scripts, stylesheets and JSON files in `templatesDir` being enhanced as if they were templates.
- Fixed the children of an invocation being altered, such as attribute names being lower cased and loops being moved out of tables.
- Fixed a `${templateLiteral}` in the name of an element or an attribute, such as `<h${level}>` or `<details ${state}>`, not being filled in.
- Fixed a component in a `<p>` being shown twice when its fallback holds a block element such as a `<div>`, and likewise a link inside a link and a button inside a button.
- Fixed visible white space being added to components used in a sentence, and white space in an empty default slot hiding the slot's own contents.
- Fixed nested components doubling the size of the output at every level in `both` mode.
- Fixed the fallback leaving out a slot's own contents when the invocation gives that slot nothing.
- Fixed the fallback of `light` mode being shown a second time, in the default slot of a component, once it upgrades.
- Fixed an attribute value holding `-->` ending a comment it is written into.
- Fixed what follows a self-closing nested invocation being put inside it.
- Fixed an unquoted attribute value ending in a slash, such as `<my-link to=/about/>`, being read as a self-closing tag.
- Fixed invocations and closing tags inside attribute values being treated as markup.
- Fixed a component that invokes itself causing a warning, and a second `data-enhanced`, when the inner invocation is already marked.
- Improved beautifying performance by about 30%.
- Updated dependencies.

## 2.1.0

- Breaking: Changed attribute values to be escaped when they are written into a component's markup. Previously a value was pasted into the markup as it was, so one holding a quote or an angle bracket broke the attribute or element it landed in, and an entity such as `&lt;b&gt;` came out as a real `<b>` element. Pass markup as slotted children rather than through an attribute.
  - Related: Fixed a value holding `$&`, `$1` or similar being expanded as a replacement pattern, and an attribute name holding a character such as `.` filling in other template literals as well as its own (`${a.b}` matched `${axb}`). The browser example in USAGE.md and the sample app had the same problems and have been fixed the same way.
- Breaking: Changed component definitions to only be recognized on a `<template>` whose `id` is a valid custom element name. Previously a `<template id="header">` used for something else caused every `<header>` element to be "enhanced" with its contents.
- Changed jsdom's CSS parsing complaints to be silenced through a jsdom virtual console rather than by temporarily replacing `console.error`, which could also throw when something logged `null` or `undefined`.
- Changed files to be read in alphabetical order on every platform. When the same template `id` is defined more than once, which one is used no longer depends on the filesystem, and a warning is now logged.
- Changed hidden directories, such as `.git`, to be skipped like hidden files. Symbolic links are now followed, with protection against loops.
- Changed the module to throw a clear error when `templatesDir` is not given, rather than throwing an unhelpful `TypeError` when called with no params at all, or silently doing nothing when called without it.
- Fixed every file holding a non-ASCII character, such as an accented letter, a curly quote or an emoji, being treated as binary and silently skipped. A file is now treated as binary only when it has a null byte near its start or is not valid UTF-8.
- Fixed invocations inside HTML comments, inside `<script>`, `<style>`, `<textarea>` and `<title>` elements, and inside plain `<template>` elements being enhanced. Expanding one inside a `<script>` string broke the script.
- Fixed a component whose template invokes another component only having the inner one enhanced when it happened to be defined first. Nested components are now always enhanced. A component that invokes itself, directly or through another, is expanded one level and then left for its JavaScript to render, with a warning, rather than expanding forever.
- Fixed an invocation nested inside another of the same kind never being enhanced in `shadow` and `both` modes, the search for invocations stepping over everything the outer one held.
- Fixed one invocation that is never closed stopping every invocation after it in the same file from being enhanced.
- Fixed an element whose name only begins the same way as the one being enhanced, such as `</my-thing-two>` inside `<my-thing>`, being taken as its closing tag.
- Fixed a self-closing invocation nested inside another of the same kind leaving the outer one unclosed.
- Fixed an apostrophe in an unquoted attribute, such as `<my-thing don't>`, being read as the start of a quoted value.
- Fixed a character that becomes longer when lowercased, such as `İ`, shifting every position after it and corrupting the output.
- Fixed `light` mode moving a slotted child that belongs to a nested custom element, or that sits inside another slotted child, to the top level of the component.
- Fixed the `data-enhanced=""` cleanup also rewriting matching text anywhere inside the enhanced element, not just on the element itself.
- Improved performance: each file is now scanned once for all components rather than once per component, one jsdom document is reused for every invocation, and a file is parsed as a document only if it contains a `<template>`.
- Updated dependencies.

## 2.0.1

- Altered the npm package to not include unnecessary files.

## 2.0.0

- Breaking: A component is now written into a declarative shadow root, with a copy of its markup kept beside that as fallback content, rather than into the light DOM alone. This keeps the `<style>`, `<script>` and `<slot>` elements a fallback cannot use, styles the component and makes its slots work before any JavaScript runs, and leaves nothing to be swapped once the component upgrades, while a browser that does not build shadow roots still renders the fallback as it always did.
  - Related: A component class that calls `attachShadow` unconditionally now throws away what the server rendered. The browser's parser has already built the shadow root, and `attachShadow` on one it built does not fail: it hands back that same root having emptied it, so the class appears to work while rebuilding in the browser everything that had already arrived rendered, which is the cost a declarative shadow root exists to avoid. Read `this.shadowRoot` instead, falling back to `attachShadow` for an element created in JavaScript rather than written into the page, and fill the shadow root from the `<template>` only when it is empty.
  - Related: The children of an invocation are now left where they were written, being the light DOM that the slots of the shadow root project. Previously a child carrying a `slot` attribute was moved to the top level of the fallback and a child without one was dropped. Only a direct child of an element can be assigned to a slot, so a slotted child written deeper than that no longer reaches one.
  - To keep the previous output exactly, set the new `mode` param to `light`.
- Added `both`, `shadow`, and `light` enhancement modes, set for the whole project with the `mode` param or per component with a `mode` attribute on its `<template>`. `both` is the default and is described above. `shadow` writes only the declarative shadow root, which is smaller but renders nothing at all where declarative shadow DOM is unsupported. `light` writes only the fallback markup, which is what this module did before this version.
- Added a `data-enhanced` attribute, written onto every element this module enhances. An element that already carries one is left exactly as it was, so running this over templates it has already preprocessed no longer stacks a second shadow root and a second copy of the fallback onto the same element. Write it yourself to keep an invocation whose markup you have written out by hand.
  - Related: An invocation holding a `<template shadowrootmode>` of its own is left alone whether or not it carries the attribute, a browser refusing to build a second declarative shadow root on the same element.
- Added browser tests that drive the express sample app in Chromium with Playwright, covering what no preprocessor test can: that the parser builds the shadow root, that the component class upgrades the element without discarding what the server rendered into it, that slotted content is projected, that the fallback stays inert where a shadow root was built and renders where one was not, and that nothing is shown twice in either case.
- Fixed the sample app calling `body-parser`, which it never declared as a dependency and which Express has had built in for years.
- Fixed the pieces of an enhanced element running together on one line, the shadow root, the fallback and the light DOM now each starting on their own. js-beautify treats `<template>` as an inline element and would not break the line before one.
- Improved performance.
- Fixed a file invoking more than one kind of custom element only having the last one enhanced. Each custom element was applied to the file as it was on disk rather than to what the previous one had produced, so every pass but the last was thrown away.
- Fixed a custom element invoked inside another of the same kind producing malformed markup, with a stray closing tag left behind. Pairing an opening tag with the closing tag that belongs to it is not something a regular expression can do, so it is no longer asked to.
- Fixed `disableBeautify` being ignored when building a component's markup, so the option now leaves the markup alone as it says it does.
- Fixed the module silencing part of the host application's `console.error` for the life of the process. jsdom's complaints about unparseable CSS are now silenced only while the module is doing its work.
- Updated various dependencies.

## 1.0.4

- Fixed a bug that would cause the module to crash if the file list provided by the user wasn't a directory.
- Updated various dependencies.

## 1.0.3

- Fixed another bug that caused errors to print to the console if inline CSS existed in a scanned template.

## 1.0.2

- Fixed a bug that could cause templates to be significantly altered by this preprocessor due to having been fully ingested by a DOM parser and then re-serialized back into a string. As of this version, only the custom elements that are progressively enhanced will be ingested by the DOM parser and re-serialized back into a string.
- Fixed a bug that caused errors to print to the console if inline CSS existed in a scanned template.
- Updated various dependencies.

## 1.0.1

- Fixed a bug that prevented camelCase attribute names from replacing `${templateLiteral}` values for values in <template> markup.
- Updated various dependencies.

## 1.0.0

- Initial commit.
