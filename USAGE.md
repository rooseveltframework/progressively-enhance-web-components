We will demo this technique end-to-end using a `<word-count>` component that counts the number of words a user types into a `<textarea>`.

Suppose the intended use of the `<word-count>` component looks like this:

```html
<word-count goal="100">
  <textarea slot="field" rows="10" cols="50" name="story" id="story">Once upon a time... </textarea>
  <p slot="description">Type your story in the box above!</p>
</word-count>
```

And suppose also that you have an Express application with templates loaded into `mvc/views`.

Define the component using a `<template>` element in any of your templates, with an `id` that matches its name:

```html
<template id="word-count">
  <style>
    div {
      position: relative;
    }
    ::slotted(textarea) {
      margin-top: 35px;
      width: 100%;
      box-sizing: border-box;
    }
    span {
      display: block;
      position: absolute;
      top: 0;
      right: 0;
      margin-top: 10px;
      font-weight: bold;
    }
  </style>
  <div>
    <slot name="field"></slot>
    <slot name="description"></slot>
    <p>Aim for ${goal} words.</p>
    <span class="word-count"></span>
  </div>
</template>
```

*Note: Any `${templateLiterals}` in the template markup will be replaced with attribute values from the custom element invocation, so `${goal}` becomes `100` here.*

*Note: The `<textarea>` is written in the page and not in the `<template>`, so that a form around the component can submit it.*

Then, in your Express application:

```javascript
const fs = require('fs-extra')
const path = require('path')

const viewsDir = path.join('mvc', 'views')
const preprocessedViewsDir = path.join('mvc', '.preprocessed_views')

// load progressively-enhance-web-components.js
const editedFiles = require('progressively-enhance-web-components')({
  templatesDir: viewsDir
})

// copy unmodified templates to a modified templates directory
fs.emptyDirSync(preprocessedViewsDir) // remove the previous copy so that deleted templates do not linger
fs.copySync(viewsDir, preprocessedViewsDir, { dereference: true }) // copy symlinks as real files so that writing to the copy does not change the originals

// update the relevant templates
for (const file in editedFiles) {
  fs.writeFileSync(path.join(preprocessedViewsDir, path.relative(viewsDir, file)), editedFiles[file])
}

// configure express
const express = require('express')
const app = express()
app.engine('html', require('teddy').__express) // set teddy as view engine that will load html files
app.set('views', preprocessedViewsDir) // set template dir
app.set('view engine', 'html') // set teddy as default view engine

// start the server
const port = 3000
app.listen(port, error => {
  if (error) throw error
  console.log(`🎧 express sample app server is running on http://localhost:${port}`)
})
```

*Note: The above example uses the [Teddy](https://rooseveltframework.org/docs/teddy) templating system, but you can use any templating system you like.*

This copies `mvc/views` to `mvc/.preprocessed_views` and replaces any uses of `<word-count>` in the copy with a more progressive enhancement-friendly version.

### Modes

The markup a component is replaced with depends on the mode: `shadow`, `light`, or `both`. You can set it for one component with the `mode` attribute, as in `<template id="word-count" mode="shadow">`, or for every component with the `mode` param.

#### `both`

The default. The component's markup is written into a [declarative shadow root](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/template#shadowrootmode), with a copy beside it as fallback content:

```html
<word-count goal="100" data-enhanced>
  <template shadowrootmode="open">
    <style>
      div {
        position: relative;
      }

      ::slotted(textarea) {
        margin-top: 35px;
        width: 100%;
        box-sizing: border-box;
      }

      span {
        display: block;
        position: absolute;
        top: 0;
        right: 0;
        margin-top: 10px;
        font-weight: bold;
      }
    </style>
    <div>
      <slot name="field"></slot>
      <slot name="description"></slot>
      <p>Aim for 100 words.</p>
      <span class="word-count"></span>
    </div>
  </template>
  <div slot="pewc-fallback">
    <p>Aim for 100 words.</p>
    <span class="word-count"></span>
  </div>
  <textarea slot="field" rows="10" cols="50" name="story" id="story">Once upon a time... </textarea>
  <p slot="description">Type your story in the box above!</p>
</word-count>
```

This mode is the default because it is the most progressive enhancement-friendly: the component renders before any JavaScript loads in every browser, and with its styles and slots in those that support declarative shadow DOM. The tradeoff is it serves the most verbose amount of markup to the page, but that cost is trivial, especially when taking compression into consideration.

#### `shadow`

The declarative shadow root alone, which is the same output without the `<div slot="pewc-fallback">`.

This suits components nobody would miss before the JavaScript loads, such as a tab bar or a toggle. The tradeoff is that browsers and crawlers that do not support declarative shadow DOM only render what you wrote inside the invocation.

#### `light`

The fallback markup alone, written into the light DOM:

```html
<word-count goal="100" data-enhanced>
  <div>
    <p>Aim for 100 words.</p>
    <span class="word-count"></span>
  </div>
  <textarea slot="field" rows="10" cols="50" name="story" id="story">Once upon a time... </textarea>
  <p slot="description">Type your story in the box above!</p>
</word-count>
```

This renders without JavaScript in every browser, but it is unstyled, and the content given to a slot comes after the markup instead of inside it.

### How to ignore a custom element

Add a `data-enhanced` attribute:

```html
<word-count goal="100" data-enhanced>
  <!-- this stays as you wrote it -->
</word-count>
```

Components nested inside it are still enhanced unless you mark them too. An element that already has a `<template shadowrootmode>` is also ignored.

### Writing the frontend JavaScript

Once the frontend JavaScript loads, it can progressively enhance the web component into the JS-driven version. Here's an example. Load it with `defer` or as a module, so that the page is parsed before it runs:

```javascript
class WordCount extends window.HTMLElement {
  connectedCallback () { // called whenever a new instance of this element is inserted into the dom
    // this.shadowRoot already exists, except in light mode or for an element created in javascript
    this.shadow = this.shadowRoot || this.attachShadow({ mode: 'open' })

    // add the markup of the component if it is not already populated
    if (!this.shadow.childElementCount) {
      const markup = document.getElementById('word-count').content.cloneNode(true)

      // fill in its ${templateLiterals} from this element's attributes, as text so that no value is parsed as html
      const fill = text => text.replace(/\$\{([^}]+)\}/g, (literal, name) => this.getAttribute(name) ?? literal)
      const walker = document.createTreeWalker(markup, window.NodeFilter.SHOW_ELEMENT | window.NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        if (node.nodeType === window.Node.TEXT_NODE) node.data = fill(node.data)
        else for (const attrib of node.attributes) attrib.value = fill(attrib.value)
      }

      this.shadow.append(markup)
    }

    // the textarea is in the page, where the form around it can submit it
    const textarea = this.querySelector('textarea')

    // function for updating the word count
    const updateWordCount = () => {
      this.shadow.querySelector('span').textContent = `Words: ${textarea.value.trim().split(/\s+/g).filter(a => a.trim().length > 0).length}`
    }

    // update count when textarea content changes
    textarea.addEventListener('input', updateWordCount)
    updateWordCount() // update it on load as well
  }
}

window.customElements.define('word-count', WordCount) // define the new element
```

### Sample app

- `npm ci`
- `cd sampleApps/express`
- `npm ci`
- `npm start`
- Go to [http://localhost:3000/pageWithForm](http://localhost:3000/pageWithForm)

Turn JavaScript off and reload the page to see the component render without it. Only the word counter will be missing. The preprocessed page is in `mvc/.preprocessed_views/pageWithForm.html`.
