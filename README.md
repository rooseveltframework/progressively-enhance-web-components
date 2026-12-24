🕸️ **progressively-enhance-web-components** [![npm](https://img.shields.io/npm/v/progressively-enhance-web-components.svg)](https://www.npmjs.com/package/progressively-enhance-web-components)

A template file preprocessor for [progressively enhancing](https://en.wikipedia.org/wiki/Progressive_enhancement) web components in Node.js.

It reads a directory of HTML templates, finds the web components in them, and replaces custom element invocations with markup that works without JavaScript and is then progressively enhanced into the desired web component when the JavaScript loads.

This allows you to use web components in server-side templates the same way you would in client-side ones, without depending on JavaScript to render them and without writing two different templates.

This module was built and is maintained by the [Roosevelt web framework](https://rooseveltframework.org) [team](https://rooseveltframework.org/contributors), but it can be used independently of Roosevelt as well.

<details open>
  <summary>Documentation</summary>
  <ul>
    <li><a href="./USAGE.md">Usage</a></li>
    <li><a href="./CONFIGURATION.md">Configuration</a></li>
  </ul>
</details>

## Technique

To leverage this module's progressive enhancement technique, follow these rules when authoring your web component:

1. Define the markup in a `<template>` element, anywhere in any of your templates.
2. Give the `<template>` an `id` matching the name of the web component. So `<my-component>` needs a `<template id="my-component">`.
3. Use `${templateLiterals}` in the `<template>` for values that come from attributes.

See [usage](./USAGE.md) for more details.
