const fs = require('fs')
const path = require('path')
const { JSDOM, VirtualConsole } = require('jsdom')
const beautify = require('js-beautify').html

const MODULE_NAME = 'progressively-enhance-web-components'

// scripts, stylesheets and json files, which are skipped
const NOT_A_TEMPLATE = /\.(?:[cm]?[jt]sx?|css|scss|sass|less|json|map)$/i

// lists every template under a directory in alphabetical order, skipping hidden files and folders
//
// `ancestors` holds the directories being walked, which stops a symbolic link that points back up the tree from looping
function loopThroughFilesSync (dir, ancestors = []) {
  let realDir
  let entries
  try {
    realDir = fs.realpathSync(dir)
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    console.warn(`${MODULE_NAME}: ${dir} could not be read (${error.code}), so nothing in it is enhanced`)
    return []
  }
  if (ancestors.includes(realDir)) return []
  const fileList = []
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const entryPath = path.join(dir, entry.name)
    let kind = entry
    if (entry.isSymbolicLink()) {
      try {
        kind = fs.statSync(entryPath)
      } catch {
        continue // broken link
      }
    }
    if (kind.isDirectory()) fileList.push(...loopThroughFilesSync(entryPath, [...ancestors, realDir]))
    else if (kind.isFile() && !NOT_A_TEMPLATE.test(entry.name)) fileList.push(entryPath)
  }
  return fileList
}

// reads a text file, or returns null if it cannot be read, has a null byte near its start, or is not valid utf-8
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function readTextFile (filePath, bytesToCheck = 8000) {
  try {
    const fd = fs.openSync(filePath, 'r')
    try {
      const head = Buffer.alloc(bytesToCheck)
      const bytesRead = fs.readSync(fd, head, 0, bytesToCheck, 0)
      if (head.subarray(0, bytesRead).includes(0)) return null
    } finally {
      fs.closeSync(fd)
    }
    return utf8.decode(fs.readFileSync(filePath))
  } catch {
    return null
  }
}

// template language tags, as [opening, closing, what cannot be inside]. the last stops a stray {{ in prose from pairing with a later }}, and defaults to the opening
//
// each tag is swapped for a token while a file is processed, because an html parser would alter it. html comments, scripts and styles are matched first in order to skip them
const TEMPLATE_TAGS = [['{{!--', '--}}'], ['{{!', '}}'], ['{{', '}}', '</'], ['{%', '%}', '</'], ['{#', '#}'], ['{!', '!}'], ['<%', '%>']]
  .map(([open, close, never = open]) => [open, close, never].map(text => text.replace(/[{}]/g, '\\$&')))
  .map(([open, close, never]) => `${open}(?:(?!${open}|${never})[\\s\\S])*?${close}`)
const TEMPLATE_SYNTAX = new RegExp(`<!--[\\s\\S]*?-->|<(script|style)(?=[\\s/>])[\\s\\S]*?</\\1\\s*>|(${TEMPLATE_TAGS.join('|')})`, 'gi')

// the token that stands in for something held: its index between two U+FDD0 noncharacters
const TOKEN = /\uFDD0(\d+)\uFDD0/g

// the value given to an attribute that has none and has template syntax in its name, such as {{#if open}}. `restore` removes it, so that no ="" is written after the name
const NO_VALUE = '\uFDD1'
const HOLDS_TEMPLATE_SYNTAX = /[\uFDD0{]/

// the template language tags that open and close a block, such as {{#if a}} and {{/if}}, {% if a %} and {% endif %}, or <% if (a) { %> and <% } %>
const OPENS_BLOCK = /^\{\{~?\s*[#^]\s*[^\s~}]|^\{%[-~+]?\s*(?:if\w*|unless|for|case|with)\b|\{\s*[-_]?%>$/
const CLOSES_BLOCK = /^\{\{~?\s*\/|^\{%[-~+]?\s*end|^<%[-_]?\s*\}/

// matches styles and scripts that may contain template syntax
const COULD_BE_TEMPLATED = /\{[{%#!]|<%|\{[\w$.|-]+\}/

// lower cases ascii letters only, which keeps every character at the same position
const asciiLowerCase = text => text.replace(/[A-Z]+/g, letters => letters.toLowerCase())

// lists the opening tags and template language tags in some markup, leaving out those in attributes
const TAGS = /(<[a-z][\w:.-]*)(?=[\s/>])(?:[^"'>]|"[^"]*"|'[^']*')*>|\uFDD0\d+\uFDD0|\$?\{[\w$.|-]+\}/gi
const tagsIn = markup => [...markup.matchAll(TAGS)].map(([tag, opening]) => opening ? asciiLowerCase(opening) : tag)

// whether a character ends a tag name
const endsTagName = character => /[\s/>]/.test(character || '')

// whether text is only html white space, which does not include a non-breaking space
const isBlank = text => !/[^\t\n\f\r ]/.test(text)

// finds where the opening tag at `from` ends and whether it closes itself, or returns null if it never ends
//
// attribute values are tracked, so a > inside quotes and a / at the end of an unquoted value are part of the value
function readOpeningTag (markup, from) {
  let value = null // the quote around the current attribute value, 'unquoted' in one without quotes, or '=' just before one
  for (let i = from + 1; i < markup.length; i++) {
    const character = markup[i]
    if (value === '"' || value === "'") {
      if (character === value) value = null
    } else if (character === '>') return { end: i, closesItself: markup[i - 1] === '/' && value !== 'unquoted' }
    else if (/\s/.test(character)) {
      if (value === 'unquoted') value = null
    } else if (value === '=') value = character === '"' || character === "'" ? character : 'unquoted'
    else if (character === '=' && !value) value = '='
  }
  return null
}

// elements whose contents are parsed as text
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes'])

// finds where the closing tag of a raw text element ends, or returns -1 if it is never closed
function endOfRawText (lowerMarkup, name, from) {
  let close = lowerMarkup.indexOf(`</${name}`, from)
  while (close !== -1 && !endsTagName(lowerMarkup[close + name.length + 2])) close = lowerMarkup.indexOf(`</${name}`, close + 1)
  const end = close === -1 ? -1 : lowerMarkup.indexOf('>', close)
  return end === -1 ? -1 : end + 1
}

// finds the parts of some markup where custom elements are left alone, as sorted [start, end) pairs: comments, raw text elements, tag attributes, and <template> elements that are not declarative shadow roots
//
// an element that is never closed is not ignored, so that mentioning a <title> in prose does not hide the rest of the file
function ignoredRanges (markup, lowerMarkup) {
  const ranges = []
  let template = null // the plain <template> being skipped. its `depth` is how many are open, itself included
  let foreign = 0 // how many <svg> and <math> elements are open
  let at = 0
  while (true) {
    const lessThan = lowerMarkup.indexOf('<', at)
    if (lessThan === -1) {
      if (!template) return ranges
      // the template was never closed, so carry on from the end of its opening tag
      ranges.push([template.start + 1, template.openingTagEnd])
      at = template.openingTagEnd
      foreign = template.foreign
      template = null
      continue
    }
    if (lowerMarkup.startsWith('<!--', lessThan)) {
      const commentEnd = lowerMarkup.indexOf('-->', lessThan + 2) // <!--> is a complete comment
      at = commentEnd === -1 ? markup.length : commentEnd + 3
      if (!template) ranges.push([lessThan, at])
      continue
    }
    const tag = /^<(\/?)([a-z][^\s/>]*)/.exec(lowerMarkup.slice(lessThan, lessThan + 256))
    if (!tag) {
      at = lessThan + 1
      continue
    }
    const [, closing, name] = tag
    if (closing) {
      const end = lowerMarkup.indexOf('>', lessThan)
      at = end === -1 ? markup.length : end + 1
      if (name === 'svg' || name === 'math') foreign = Math.max(foreign - 1, 0)
      else if (name === 'template' && template && !--template.depth) {
        ranges.push([template.start, at])
        template = null
      }
      continue
    }
    const openingTag = readOpeningTag(markup, lessThan)
    if (!openingTag) {
      at = lessThan + 1
      continue
    }
    at = openingTag.end + 1
    if (name === 'plaintext') { // everything after it is text
      if (!template) ranges.push([lessThan, markup.length])
      at = markup.length
      continue
    }
    // raw text elements can only close themselves inside svg and mathml
    const rawTextEnd = RAW_TEXT_ELEMENTS.has(name) && !(foreign && openingTag.closesItself) ? endOfRawText(lowerMarkup, name, at) : -1
    if (rawTextEnd !== -1) {
      if (!template) ranges.push([lessThan, rawTextEnd])
      at = rawTextEnd
      continue
    }
    if ((name === 'svg' || name === 'math') && !openingTag.closesItself) foreign++
    if (name === 'template') {
      // count nested templates of any kind, so that the closing tags pair up
      if (template) template.depth++
      else if (!/\sshadowrootmode\s*=/.test(lowerMarkup.slice(lessThan, openingTag.end))) template = { start: lessThan, openingTagEnd: at, depth: 1, foreign }
    }
    if (!template) ranges.push([lessThan + 1 + name.length, openingTag.end])
  }
}

// finds the end of the ignored range holding `position`, or returns -1 if there is none
function endOfIgnoredRange (ranges, position) {
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const [start, end] = ranges[middle]
    if (position < start) high = middle - 1
    else if (position >= end) low = middle + 1
    else return end
  }
  return -1
}

// finds the next opening or closing tag outside the ignored ranges. `opening` is the start of the tag and its whole name, such as `</my-thing`
function findTag (lowerMarkup, ranges, opening, from) {
  let at = from
  while (true) {
    const found = lowerMarkup.indexOf(opening, at)
    if (found === -1) return -1
    const ignoredUntil = endOfIgnoredRange(ranges, found)
    if (ignoredUntil !== -1) at = ignoredUntil
    else if (!endsTagName(lowerMarkup[found + opening.length])) at = found + opening.length
    else return found
  }
}

// finds where an element starts and ends, counting nested elements of the same name, or returns null if it is never closed
function elementSpan (markup, lowerMarkup, ranges, name, start) {
  const openingTag = readOpeningTag(markup, start)
  if (!openingTag) return null
  if (openingTag.closesItself) return { start, end: openingTag.end + 1 }
  let depth = 1
  let at = openingTag.end + 1
  while (true) {
    const nextClosing = findTag(lowerMarkup, ranges, `</${name}`, at)
    if (nextClosing === -1) return null // never closed
    const nextOpening = findTag(lowerMarkup, ranges, `<${name}`, at)
    if (nextOpening !== -1 && nextOpening < nextClosing) {
      const nestedOpeningTag = readOpeningTag(markup, nextOpening)
      if (!nestedOpeningTag) return null
      if (!nestedOpeningTag.closesItself) depth++ // one that closes itself has no closing tag
      at = nestedOpeningTag.end + 1
      continue
    }
    const closingTagEnd = markup.indexOf('>', nextClosing)
    if (closingTagEnd === -1) return null
    if (--depth === 0) return { start, end: closingTagEnd + 1 }
    at = closingTagEnd + 1
  }
}

// finds the next opening tag of any of these custom elements
function nextInvocation (lowerMarkup, ranges, names, from) {
  let at = from
  while (true) {
    const lessThan = lowerMarkup.indexOf('<', at)
    if (lessThan === -1) return null
    const ignoredUntil = endOfIgnoredRange(ranges, lessThan)
    if (ignoredUntil !== -1) {
      at = ignoredUntil
      continue
    }
    const tag = /^<([a-z][^\s/>]*)/.exec(lowerMarkup.slice(lessThan, lessThan + 256))
    if (tag && names.has(tag[1])) return { start: lessThan, name: tag[1] }
    at = lessThan + 1
  }
}

// whether an id is a valid custom element name, by the rules customElements.define uses
const POTENTIAL_CUSTOM_ELEMENT_NAME = /^[a-z][-.0-9_a-z·À-ÖØ-öø-ͽͿ-῿‌-‍‿-⁀⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\u{10000}-\u{EFFFF}]*$/u
const RESERVED_NAMES = new Set(['annotation-xml', 'color-profile', 'font-face', 'font-face-src', 'font-face-uri', 'font-face-format', 'font-face-name', 'missing-glyph'])
const isCustomElementName = name => name.includes('-') && POTENTIAL_CUSTOM_ELEMENT_NAME.test(name) && !RESERVED_NAMES.has(name)

// the ways an invocation can be enhanced: `light` writes fallback markup into the element, `shadow` writes a declarative shadow root, and `both` writes the two together
const MODES = new Set(['light', 'shadow', 'both'])

// marks an element as already enhanced. developers can add it themselves to opt an element out
const ENHANCED_ATTRIBUTE = 'data-enhanced'

// whether an element is marked as enhanced or already has a declarative shadow root
function alreadyEnhanced (element) {
  if (element.hasAttribute(ENHANCED_ATTRIBUTE)) return true
  for (const child of element.children) {
    if (child.tagName === 'TEMPLATE' && child.hasAttribute('shadowrootmode')) return true
  }
  return false
}

// the slot that fallback markup is assigned to. no component defines it, so the fallback is not rendered once the element has a shadow root
const FALLBACK_SLOT = 'pewc-fallback'

// assigns each top level node of the fallback to that slot, wrapping text in a <span> if `isShown` accepts it
function holdOutOfSlots (container, isShown) {
  for (const node of [...container.childNodes]) {
    if (node.nodeType === 1) node.setAttribute('slot', FALLBACK_SLOT)
    else if (node.nodeType === 3 && isShown(node)) {
      const wrapper = container.ownerDocument.createElement('span')
      node.replaceWith(wrapper)
      wrapper.setAttribute('slot', FALLBACK_SLOT)
      wrapper.appendChild(node)
    }
  }
}

// elements the parser closes early: a <p> at a block element, and an <a> or <button> at another of the same
const CLOSED_BY_CONTENTS = new Set(['p', 'a', 'button'])

// a ${templateLiteral}, and what can be used as the name of an element or attribute
const TEMPLATE_LITERAL = /\$\{([^}]+)\}/g
const NAME = /^[^\s<>/"'=]+$/

// fills in the literals in the names of an element and its attributes, as in <h${level}> and <input ${state}>, and returns the resulting element
//
// an attribute literal can be given several names or none. a value that is not a valid name is ignored
function fillNames (element, fill) {
  for (const { name, value } of [...element.attributes]) {
    const filled = fill(name)
    const names = filled.split(/\s+/).filter(Boolean)
    if (filled === name || !names.every(name => NAME.test(name))) continue
    element.removeAttribute(name)
    for (const name of names) element.setAttribute(name, value)
  }
  const elementName = fill(element.localName)
  if (elementName === element.localName || !NAME.test(elementName)) return element
  // createElement refuses names with template syntax in them, such as h{level}, so this one is parsed
  const holder = element.ownerDocument.createElement('template')
  holder.innerHTML = `<${elementName}></${elementName}>`
  const renamed = holder.content.firstElementChild
  if (!renamed) return element
  for (const attribute of element.attributes) renamed.setAttributeNode(attribute.cloneNode())
  renamed.append(...element.childNodes)
  element.replaceWith(renamed)
  return renamed
}

// fills in every literal under a node using `fill`
//
// values are set as text, which is escaped when it is serialized. comments are not, so > is escaped here
function fillTemplateLiterals (parent, fill) {
  for (const child of [...parent.childNodes]) {
    if (child.nodeType === 3) child.data = fill(child.data)
    else if (child.nodeType === 8) child.data = fill(child.data, value => value.replaceAll('>', '&gt;'))
    else if (child.nodeType === 1) {
      const element = fillNames(child, fill)
      for (const attribute of element.attributes) attribute.value = !attribute.value && HOLDS_TEMPLATE_SYNTAX.test(attribute.name) ? NO_VALUE : fill(attribute.value)
      if (element.localName === 'template') fillTemplateLiterals(element.content, fill)
      fillTemplateLiterals(element, fill)
    }
  }
}

module.exports = (params) => {
  if (!params || typeof params.templatesDir !== 'string') throw new TypeError(`${MODULE_NAME}: the templatesDir param is required, and must be the path to the folder holding your templates`)

  const beautifyOptions = params.beautifyOptions || {
    indent_size: 2
  }
  // js-beautify does not treat <picture> and <slot> as inline elements by default
  const inline = [...(beautifyOptions.inline || beautify.defaultOptions().inline), 'picture', 'slot']
  const beautifyMarkup = markup => beautify(markup, {
    ...beautifyOptions,
    inline,
    preserve_newlines: false // close the gaps left by removed style, script and slot elements
  })

  // beautifies markup that may contain styles and scripts. contents with template syntax are passed through as a comment, which js-beautify leaves alone
  const beautifyTemplate = markup => beautifyMarkup(markup.replace(/(<(style|script)(?=[\s>])[^>]*>)([\s\S]*?)(?=<\/\2>)/gi, (element, openingTag, name, contents) => {
    return COULD_BE_TEMPLATED.test(contents) ? `${openingTag}/*${hold(contents.trim())}*/` : element
  })).replace(/\/\*(\uFDD0\d+\uFDD0)\*\//g, '$1')
  const indentation = /\n([\t ]*)/.exec(beautifyMarkup('<div><p></p></div>'))?.[1] || '' // one level of indentation

  // the mode for definitions that do not set their own
  const defaultMode = params.mode || 'both'
  if (!MODES.has(defaultMode)) throw new Error(`${MODULE_NAME}: mode must be one of ${[...MODES].join(', ')}, not ${JSON.stringify(defaultMode)}`)

  // ignore css that jsdom cannot parse, and log any other error it reports
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', error => {
    if (error.type !== 'css-parsing') console.error(error.message)
  })

  // logs each warning once
  const warned = new Set()
  function warnOnce (message) {
    if (warned.has(message)) return
    warned.add(message)
    console.warn(`${MODULE_NAME}: ${message}`)
  }

  // text and enhanced invocations that have been swapped for tokens, to be put back at the end
  //
  // an invocation is held as a function that takes the indentation of the line it ends up on
  const held = []
  const hold = textOrFunction => `\uFDD0${held.push(textOrFunction) - 1}\uFDD0`
  function restore (markup, indent = '') {
    const text = markup.replaceAll(`="${NO_VALUE}"`, '')
    return text.replace(TOKEN, (token, index, position) => {
      if (typeof held[index] !== 'function') return held[index] ?? token
      const lineStart = text.lastIndexOf('\n', position) + 1
      const lineIndent = (lineStart ? '' : indent) + /^[\t ]*/.exec(text.slice(lineStart, position))[0]
      return restore(held[index](lineIndent), lineIndent)
    })
  }

  // read every file, holding its template language tags
  const files = {}
  for (const file of loopThroughFilesSync(params.templatesDir)) {
    const contents = readTextFile(file)
    if (contents !== null) files[file] = contents.replace(TEMPLATE_SYNTAX, (match, rawElement, templateTag) => templateTag ? hold(templateTag) : match)
  }

  // a document to parse invocations in. each element is taken out as soon as it is parsed, so that nested invocations can be parsed in it too
  const workspace = new JSDOM('<!DOCTYPE html><html><body></body></html>', { virtualConsole }).window.document

  // whether a node is an element that html does not define, such as the <if> or <loop> of a template language
  const isTemplateTag = node => node instanceof workspace.defaultView.HTMLUnknownElement

  // find every <template> that defines a custom element
  const allTemplateElements = {}
  for (const [file, contents] of Object.entries(files)) {
    if (!asciiLowerCase(contents).includes('<template')) continue
    const dom = new JSDOM(contents, { virtualConsole, includeNodeLocations: true })
    for (const templateElement of dom.window.document.querySelectorAll('template')) {
      const id = templateElement.id
      if (!isCustomElementName(id)) continue
      // a definition can set its own mode
      const mode = templateElement.getAttribute('mode') || defaultMode
      if (!MODES.has(mode)) throw new Error(`${MODULE_NAME}: <template id="${id}"> asks for mode ${JSON.stringify(mode)}, which is not one of ${[...MODES].join(', ')}`)
      const previous = allTemplateElements[id]
      const linked = previous && previous.file !== file && fs.realpathSync(previous.file) === fs.realpathSync(file) // the same file reached through a symbolic link
      if (previous && !linked) console.warn(`${MODULE_NAME}: <template id="${id}"> is defined more than once, in ${previous.file} and in ${file}. the one in ${file} is used`)

      // html does not let a custom element close itself, so the parser puts what follows it inside it. move that back out, and warn because a browser will not
      for (const nested of templateElement.content.querySelectorAll('*')) {
        const location = nested.localName.includes('-') && dom.nodeLocation(nested)
        if (!location || location.endTag || !readOpeningTag(contents, location.startOffset)?.closesItself) continue
        if (nested.innerHTML.trim()) warnOnce(`the <template> of <${id}> holds a <${nested.localName} /> that closes itself, which html does not let a custom element do, so a browser puts everything after it inside it. write out its closing tag`)
        nested.after(...nested.childNodes)
      }

      // what will not work as it is written, which is logged if the component is used
      const warnings = []

      // a form outside the component cannot submit a named control in its shadow root. controls with a form attribute are skipped
      const formControl = mode !== 'light' && [...templateElement.content.querySelectorAll('input[name], select[name], textarea[name], button[name]')]
        .find(control => !control.closest('form') && !control.hasAttribute('form') && !['button', 'reset'].includes(control.type))
      if (formControl) warnings.push(`the <template> of <${id}> has a <${formControl.localName}> with a name. a form will not submit what the user enters in it. put a <slot> there instead and write the <${formControl.localName}> between the tags of <${id}> in the page, or add form="" to it if it is not meant to be submitted`)

      // the parser only keeps the first of two attributes with the same name, such as one in each branch of a condition
      for (const element of templateElement.content.querySelectorAll('*')) {
        const openingTag = dom.nodeLocation(element)?.startTag
        if (!openingTag || ![...element.attributes].some(({ name }) => name.includes('\uFDD0'))) continue
        const names = asciiLowerCase(contents.slice(openingTag.startOffset, openingTag.endOffset)).replace(/=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g, ' ').split(/[\s/>]+/)
        const repeated = names.find((name, index) => names.indexOf(name) < index)
        if (repeated) warnings.push(`the <template> of <${id}> has a <${element.localName}> with two ${repeated} attributes, and html only keeps the first. write one, with the condition inside its value`)
      }

      // the parser moves a template language tag out of a table unless it is in a cell, and leaves elements such as <loop> out of a select
      for (const element of templateElement.content.querySelectorAll('table, select')) {
        const { startOffset, endOffset } = dom.nodeLocation(element)
        const kept = tagsIn(element.outerHTML)
        const lost = tagsIn(contents.slice(startOffset, endOffset)).find(tag => {
          const index = kept.indexOf(tag)
          if (index !== -1) kept.splice(index, 1)
          return index === -1 && (tag[0] !== '<' || isTemplateTag(workspace.createElement(tag.slice(1))))
        })
        if (lost) warnings.push(`the <template> of <${id}> has ${lost[0] === '<' ? `${lost}>` : restore(lost)} in a <${element.localName}>${element.localName === 'table' ? ' but outside its cells' : ''}, which html does not allow, so it will not work. put a <slot> there instead and write the <${element.localName}> between the tags of <${id}> in the page`)
      }

      allTemplateElements[id] = {
        definition: templateElement,
        mode,
        file,
        hasDefaultSlot: [...templateElement.content.querySelectorAll('slot')].some(slot => !slot.getAttribute('name')),
        warnings
      }
    }
  }
  const customElementNames = new Set(Object.keys(allTemplateElements))

  // whether a node is certain to be a block element, which makes a line break beside it invisible
  const isBlock = node => node.nodeType === 1 && !inline.includes(node.localName) && !node.localName.includes('-') && !isTemplateTag(node)

  // finds the attributes of an element that are inside a condition of a template language. teddy writes those in the values of true="" and false=""
  function conditionalAttributes (element) {
    const conditional = new Map() // whether each attribute is, going by the first one with that name because html ignores the rest
    const add = (name, isConditional) => conditional.has(name) || conditional.set(name, isConditional)
    let depth = 0 // how many conditions are open
    for (const { name, value } of element.attributes) {
      if (name === 'true' || name === 'false') for (const [, inner] of value.matchAll(/([^\s=]+)\s*=/g)) add(inner.toLowerCase(), true)
      // every second part is the index of a held tag
      name.split(/\uFDD0(\d+)\uFDD0/).forEach((part, index) => {
        if (index % 2 === 0) return add(part, depth > 0)
        if (CLOSES_BLOCK.test(held[part])) depth--
        if (OPENS_BLOCK.test(held[part])) depth++
      })
    }
    return conditional
  }

  // finds the tags open around each invocation, starting from the outermost <p>, <a> or <button>, by parsing the markup with a probe in place of each one
  function openAround (markup, spans, around) {
    const opened = spans.map(() => '')
    if (!around && !/<(?:p|a|button)[\s/>]/i.test(markup)) return opened
    let at = 0
    let probed = around
    spans.forEach(({ start, end }, index) => {
      probed += `${markup.slice(at, start)}<pewc-probe id="${index}"></pewc-probe>`
      at = end
    })
    workspace.body.innerHTML = probed
    const roots = [workspace.body]
    for (const root of roots) {
      roots.push(...[...root.querySelectorAll('template')].map(template => template.content))
      for (const probe of root.querySelectorAll('pewc-probe')) {
        let tags = ''
        for (let parent = probe.parentElement; parent && parent !== workspace.body; parent = parent.parentElement) {
          tags = `<${parent.localName}>${tags}`
          if (CLOSED_BY_CONTENTS.has(parent.localName)) opened[probe.id] = tags
        }
      }
    }
    return opened
  }

  // whether the parser would move some of this markup out of its custom element, such as a <div> inside a <p>. `around` is the tags open around that element
  function wouldEscape (markup, around) {
    workspace.body.innerHTML = markup
    const intended = workspace.body.innerHTML
    workspace.body.innerHTML = `${around}<pewc-probe>${markup}</pewc-probe>`
    return workspace.querySelector('pewc-probe')?.innerHTML !== intended
  }

  // enhances every invocation in some markup and leaves the rest as it was
  //
  // `context.expanding` is the components being expanded, so that one that invokes itself is not expanded forever
  //
  // `context.within` is `shadow` or `fallback` inside the output of `both`, where nested components only need the same half
  //
  // `context.around` is the tags open around the markup, as found by `openAround`
  //
  // `context.file` is the file the markup is in
  function enhanceMarkup (markup, context) {
    const lowerMarkup = asciiLowerCase(markup)
    const ranges = ignoredRanges(markup, lowerMarkup)
    const spans = []
    let at = 0
    while (true) {
      const found = nextInvocation(lowerMarkup, ranges, customElementNames, at)
      if (!found) break
      const span = elementSpan(markup, lowerMarkup, ranges, found.name, found.start)
      if (span) spans.push({ ...span, name: found.name })
      at = span ? span.end : found.start + 1 // skip past the invocation, or only its < if it is never closed
    }
    if (!spans.length) return markup

    const opened = openAround(markup, spans, context.around)
    let output = ''
    at = 0
    spans.forEach(({ start, end, name }, index) => {
      output += markup.slice(at, start) + enhance(markup.slice(start, end), name, { ...context, around: opened[index] })
      at = end
    })
    return output + markup.slice(at)
  }

  // enhances one invocation of a custom element
  function enhance (invocation, customElement, context) {
    // the element is parsed to look things up, but its tags and children are written out from the source because parsing alters them
    const openingTag = readOpeningTag(invocation, 0)
    const closingTagStart = openingTag.closesItself ? invocation.length : invocation.lastIndexOf('</')
    const children = invocation.slice(openingTag.end + 1, closingTagStart)
    workspace.body.innerHTML = invocation
    const element = workspace.body.firstElementChild
    element.remove()

    // children belong to the page, so this component is not added to `expanding` for them
    const enhanceChildren = () => enhanceMarkup(children, { ...context, around: context.around && `${context.around}<${customElement}>` })

    // an enhanced invocation is left as it is, apart from any others nested inside it
    if (alreadyEnhanced(element)) return invocation.slice(0, openingTag.end + 1) + enhanceChildren() + invocation.slice(closingTagStart)

    if (context.expanding.includes(customElement)) {
      const chain = [...context.expanding.slice(context.expanding.indexOf(customElement)), customElement]
      warnOnce(`<${customElement}> invokes itself (${chain.join(' > ')}). the inner one is left for its javascript to render`)
      const nameEnd = customElement.length + 1
      return `${invocation.slice(0, nameEnd)} ${ENHANCED_ATTRIBUTE}${invocation.slice(nameEnd, openingTag.end + 1)}${enhanceChildren()}${invocation.slice(closingTagStart)}`
    }

    const { definition, mode, file, hasDefaultSlot, warnings } = allTemplateElements[customElement]
    warnings.forEach(warnOnce)

    // the names of the slots this invocation fills, with '' for the default slot
    const given = new Set()
    const give = parent => {
      for (const child of parent.childNodes) {
        if (isTemplateTag(child)) give(child)
        else if (child.nodeType === 1 || (child.nodeType === 3 && !isBlank(child.data))) given.add(child.getAttribute?.('slot') || '')
      }
    }
    give(element)

    const values = new Map()
    for (const { name, value } of element.attributes) values.set(name.toLowerCase(), value)
    const conditional = conditionalAttributes(element)

    // fills in the literals in some text, including any inside held template language tags
    function fill (text, escape = value => value) {
      const valueOf = (literal, name) => {
        const key = name.toLowerCase()
        if (conditional.get(key)) warnOnce(`<${customElement}> in ${context.file} has a condition around its ${key} attribute, so it comes out the same whether the condition is true or not. put the condition inside the value instead, or around the whole element`)
        return values.has(key) ? escape(values.get(key)) : literal
      }
      return text
        .replace(TOKEN, (token, index) => held[index]?.includes?.('${') ? hold(held[index].replace(TEMPLATE_LITERAL, valueOf)) : token)
        .replace(TEMPLATE_LITERAL, valueOf)
    }

    // a copy of the component's markup, and the context for invocations nested in it
    const cloneDefinition = () => {
      const container = workspace.createElement('div')
      container.append(workspace.importNode(definition.content, true))
      return container
    }
    const nestedContext = within => ({ expanding: [...context.expanding, customElement], within, around: '', file })

    // the element's own children, which go after whatever is added
    const light = isBlank(children) ? '' : enhanceChildren()
    const startsWithSpace = light !== '' && isBlank(light[0])
    const endsWithSpace = light !== '' && isBlank(light.at(-1))

    // white space counts as content in a default slot and hides the slot's own contents, so it is only added where there is some already
    const canAddSpace = !hasDefaultSlot || startsWithSpace

    // the shadow root gets all of the component's markup
    let shadowRoot = ''
    if (mode === 'shadow' || (mode === 'both' && context.within !== 'fallback')) {
      const container = cloneDefinition()
      fillTemplateLiterals(container, fill)
      shadowRoot = `<template shadowrootmode="open">${enhanceMarkup(container.innerHTML, nestedContext('shadow'))}</template>`
    }

    // the fallback leaves out styles and scripts. each slot is replaced with its own contents, or removed if the invocation fills it
    let fallback = [] // one piece for each top level node if no space can be added between them, or one for all of them
    let fallbackStartsClear = false // whether a line break before it would be invisible
    let fallbackEndsClear = false // the same after it
    if (mode === 'light' || (mode === 'both' && context.within !== 'shadow')) {
      const container = cloneDefinition()
      container.querySelectorAll('style, script').forEach(el => el.remove())
      container.querySelectorAll('slot').forEach(slot => slot.replaceWith(...(given.has(slot.getAttribute('name') || '') ? [] : slot.childNodes)))
      fillTemplateLiterals(container, fill)
      const nested = nestedContext(mode === 'both' ? 'fallback' : context.within)
      const nodes = [...container.childNodes].filter(node => node.nodeType !== 3 || !isBlank(node.data))
      if (nodes.length) {
        fallbackStartsClear = isBlock(nodes[0]) || isBlank(container.innerHTML[0])
        fallbackEndsClear = isBlock(nodes.at(-1)) || isBlank(container.innerHTML.at(-1))
        if (context.around && wouldEscape(restore(enhanceMarkup(container.innerHTML, nested)), context.around)) {
          // the parser does not move content out of an <object>, and a browser shows what is inside one that has no data. chromium hides any child of it that has a slot attribute
          const wrapper = workspace.createElement('object')
          for (const child of container.children) child.removeAttribute('slot')
          wrapper.append(...container.childNodes)
          container.append(wrapper)
        }
        if (mode === 'both' || hasDefaultSlot) {
          // space beside a block is not visible
          const isBesideBlock = text => [text.previousSibling, text.nextSibling ?? element.firstChild].some(node => node && isBlock(node))
          holdOutOfSlots(container, text => !isBlank(text.data) || (!canAddSpace && !isBesideBlock(text)))
        }
        const pieces = canAddSpace
          ? [container.innerHTML]
          : [...container.childNodes].filter(node => node.nodeType !== 3).map(node => node.outerHTML ?? `<!--${node.data}-->`)
        fallback = pieces.map(piece => enhanceMarkup(piece, nested))
      }
    }

    const opening = `${invocation.slice(0, openingTag.closesItself ? openingTag.end - 1 : openingTag.end).trimEnd()} ${ENHANCED_ATTRIBUTE}>`
    const closing = openingTag.closesItself ? `</${customElement}>` : invocation.slice(closingTagStart)
    if (params.disableBeautify) return opening + shadowRoot + fallback.join('') + light + closing

    // put each part on its own line wherever the line break is not visible
    const lightStartsClear = startsWithSpace || isBlock(element.firstChild ?? element)
    const breakAtStart = canAddSpace && (fallback.length ? fallbackStartsClear : !light || lightStartsClear)
    const breakBeforeLight = canAddSpace && !startsWithSpace && (fallback.length ? fallbackEndsClear || lightStartsClear : breakAtStart)
    const breakAtEnd = light
      ? !hasDefaultSlot && !endsWithSpace && isBlock(element.lastChild ?? element)
      : canAddSpace && (fallback.length ? fallbackEndsClear : shadowRoot !== '')
    return hold(indent => {
      const newLine = `\n${indent}${indentation}`
      const layOut = markup => beautifyTemplate(indent + indentation + markup).trim() // js-beautify indents every line to match the first
      let output = opening
      if (shadowRoot) output += (breakAtStart ? newLine : '') + layOut(shadowRoot)
      if (fallback.length) output += (breakAtStart ? newLine : '') + fallback.map(layOut).join('')
      if (light) output += (breakBeforeLight ? newLine : '') + light
      return output + (breakAtEnd ? `\n${indent}` : '') + closing
    })
  }

  // enhance each file and return the ones that changed
  const editedFiles = {}
  if (customElementNames.size) {
    for (const file in files) {
      const markup = enhanceMarkup(files[file], { expanding: [], within: null, around: '', file })
      if (markup !== files[file]) editedFiles[file] = restore(markup)
    }
  }

  return editedFiles
}
