// runs the preprocessor over small sets of templates and over the views of the sample app, and checks what it returns
/* eslint-disable no-template-curly-in-string */ // ${templateLiteral} in a string is the syntax under test
const { describe, it, after } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { JSDOM } = require('jsdom')
const pewc = require('../progressively-enhance-web-components')

// creates a temporary templates directory holding these files, which is deleted after the tests
const scratchDirs = []
function templatesDir (files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pewc-'))
  scratchDirs.push(dir)
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents)
  }
  return dir
}

// preprocesses these files and returns the ones that changed, keyed by name
function preprocess (files, params = {}) {
  const dir = templatesDir(files)
  const edited = pewc({ templatesDir: dir, ...params })
  const byName = {}
  for (const file in edited) byName[path.relative(dir, file)] = edited[file]
  return byName
}

// preprocesses a page along with the definitions it uses, and returns the page
const enhance = (page, definitions, params) => preprocess({ 'def.html': definitions, 'page.html': page }, params)['page.html']

// preprocesses a page along with the definitions it uses, and returns what is logged
function warnings (t, page, definitions, params) {
  const warn = t.mock.method(console, 'warn', () => {})
  enhance(page, definitions, params)
  const messages = warn.mock.calls.map(call => call.arguments[0])
  warn.mock.restore()
  return messages
}

// params that write no shadow root and add no white space
const plain = { mode: 'light', disableBeautify: true }

// collapses white space, and removes it between tags
const squash = markup => markup.replace(/\s+/g, ' ').replace(/> </g, '><').trim()

const definition = '<template id="my-thing"><div class="wrap"><p>${label}</p></div></template>'

after(() => {
  for (const dir of scratchDirs) fs.rmSync(dir, { recursive: true, force: true })
})

describe('finding what to enhance', () => {
  it('should replace an invocation with the markup of the template that defines it', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'light' })
    assert.strictEqual(squash(out['page.html']), '<my-thing label="hi" data-enhanced><div class="wrap"><p>hi</p></div></my-thing>')
  })

  it('should find a definition in one file and an invocation in another', () => {
    const out = preprocess({ 'components/def.html': definition, 'pages/page.html': '<my-thing label="hi"></my-thing>' })
    assert.ok(out[path.join('pages', 'page.html')].includes('<p>hi</p>'))
  })

  it('should leave the file holding the definition alone', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' })
    assert.deepStrictEqual(Object.keys(out), ['page.html'])
  })

  it('should return nothing when no template defines a custom element', () => {
    const out = preprocess({ 'page.html': '<my-thing label="hi"></my-thing>' })
    assert.deepStrictEqual(out, {})
  })

  it('should return nothing when a definition is never invoked', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<p>nothing to do here</p>' })
    assert.deepStrictEqual(out, {})
  })

  it('should ignore a template element with no id, there being no element name for it to define', () => {
    const out = preprocess({ 'def.html': '<template><p>${label}</p></template>', 'page.html': '<my-thing label="hi"></my-thing>' })
    assert.deepStrictEqual(out, {})
  })

  it('should enhance more than one kind of custom element', () => {
    const out = preprocess({
      'def.html': '<template id="thing-one"><p>one ${label}</p></template><template id="thing-two"><p>two ${label}</p></template>',
      'page.html': '<thing-one label="a"></thing-one><thing-two label="b"></thing-two>'
    }, { mode: 'light' })
    assert.strictEqual(squash(out['page.html']), '<thing-one label="a" data-enhanced><p>one a</p></thing-one><thing-two label="b" data-enhanced><p>two b</p></thing-two>')
  })

  it('should enhance every invocation in a file', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="a"></my-thing><my-thing label="b"></my-thing>' }, { mode: 'light' })
    assert.strictEqual(squash(out['page.html']), '<my-thing label="a" data-enhanced><div class="wrap"><p>a</p></div></my-thing><my-thing label="b" data-enhanced><div class="wrap"><p>b</p></div></my-thing>')
  })

  it('should look through nested directories for both definitions and invocations', () => {
    const out = preprocess({ 'a/b/def.html': definition, 'c/d/e/page.html': '<my-thing label="deep"></my-thing>' })
    assert.ok(out[path.join('c', 'd', 'e', 'page.html')].includes('<p>deep</p>'))
  })

  it('should leave markup around an invocation as it was', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<header>before</header><my-thing label="hi"></my-thing><footer>after</footer>' })
    assert.ok(out['page.html'].includes('<header>before</header>'))
    assert.ok(out['page.html'].includes('<footer>after</footer>'))
  })
})

describe('building the fallback markup', () => {
  it('should put attribute values where the template literals were', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing"><p>${first} and ${second}</p></template>',
      'page.html': '<my-thing first="a" second="b"></my-thing>'
    })
    assert.ok(squash(out['page.html']).includes('<p>a and b</p>'))
  })

  it('should match a template literal whatever case it is written in', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing"><p>${MyLabel}</p></template>',
      'page.html': '<my-thing mylabel="hi"></my-thing>'
    })
    assert.ok(squash(out['page.html']).includes('<p>hi</p>'))
  })

  it('should leave a template literal alone when the invocation has no attribute for it', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing></my-thing>' })
    assert.ok(out['page.html'].includes('${label}'))
  })

  it('should keep an attribute value holding a greater than sign', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="a > b"></my-thing>' })
    assert.ok(squash(out['page.html']).includes('<p>a &gt; b</p>'))
  })

  it('should leave out the style, script and slot elements a shadow root would have needed', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing"><div><style>p{color:red}</style><script>console.log(1)</script><slot name="extra"></slot><p>${label}</p></div></template>',
      'page.html': '<my-thing label="hi"></my-thing>'
    }, { mode: 'light' })
    const result = out['page.html']
    assert.ok(!result.includes('<style'), 'a style element was left in the fallback')
    assert.ok(!result.includes('<script'), 'a script element was left in the fallback')
    assert.ok(!result.includes('<slot'), 'a slot element was left in the fallback')
    assert.ok(result.includes('<p>hi</p>'))
  })

  it('should keep the children of the invocation after the fallback markup, slotted or not', () => {
    const out = enhance('<my-thing label="hi"><p slot="extra">slotted</p><p>not slotted</p></my-thing>', definition, plain)
    assert.strictEqual(out, '<my-thing label="hi" data-enhanced><div class="wrap"><p>hi</p></div><p slot="extra">slotted</p><p>not slotted</p></my-thing>')
  })

  it('should keep the condition a child is written inside, rather than showing the child to everybody', () => {
    const out = enhance('<my-thing label="hi"><if admin><p slot="extra">for admins</p></if></my-thing>', definition, plain)
    assert.strictEqual(out, '<my-thing label="hi" data-enhanced><div class="wrap"><p>hi</p></div><if admin><p slot="extra">for admins</p></if></my-thing>')
  })

  it('should keep an invocation well formed when one is nested inside another of the same kind', () => {
    const out = enhance('<my-thing label="outer"><my-thing label="inner"></my-thing></my-thing>', definition, plain)
    assert.strictEqual(out, '<my-thing label="outer" data-enhanced><div class="wrap"><p>outer</p></div><my-thing label="inner" data-enhanced><div class="wrap"><p>inner</p></div></my-thing></my-thing>')
  })

  it('should keep the contents a slot has of its own only when the invocation gives nothing to that slot', () => {
    const slots = '<template id="my-thing"><div><slot name="extra">no extra</slot><slot>no text</slot></div></template>'
    const fallback = children => enhance(`<my-thing>${children}</my-thing>`, slots, plain).match(/<div slot="pewc-fallback">(.*?)<\/div>/)[1]
    assert.strictEqual(fallback(''), 'no extrano text')
    assert.strictEqual(fallback('<i slot="extra">e</i>'), 'no text')
    assert.strictEqual(fallback('text'), 'no extra')
    assert.strictEqual(fallback('<if admin><i slot="extra">e</i></if>text'), '')
    assert.strictEqual(fallback('\n  '), 'no extrano text', 'white space was taken for content')
    assert.strictEqual(fallback('\u00a0'), 'no extra', 'a non-breaking space was taken for white space')
  })

  it('should hold the fallback of light mode out of a default slot, which would show it a second time once the component upgrades', () => {
    assert.strictEqual(enhance('<my-thing>text</my-thing>', '<template id="my-thing"><b>x</b><slot></slot></template>', plain), '<my-thing data-enhanced><b slot="pewc-fallback">x</b>text</my-thing>')
    assert.strictEqual(enhance('<my-thing>text</my-thing>', '<template id="my-thing"><b>x</b><slot name="extra"></slot></template>', plain), '<my-thing data-enhanced><b>x</b>text</my-thing>')
  })
})

describe('choosing how to enhance', () => {
  const styled = '<template id="my-thing"><style>p{color:red}</style><div class="wrap"><p>${label}</p><slot name="extra"></slot></div></template>'

  it('should write both a shadow root and fallback markup by default', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' })
    assert.strictEqual(squash(out['page.html']), '<my-thing label="hi" data-enhanced><template shadowrootmode="open"><div class="wrap"><p>hi</p></div></template><div class="wrap" slot="pewc-fallback"><p>hi</p></div></my-thing>')
  })

  it('should write a declarative shadow root instead of fallback markup in shadow mode', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'shadow' })
    assert.strictEqual(squash(out['page.html']), '<my-thing label="hi" data-enhanced><template shadowrootmode="open"><div class="wrap"><p>hi</p></div></template></my-thing>')
  })

  it('should keep the style, script and slot elements a shadow root can use', () => {
    const out = preprocess({ 'def.html': styled, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'shadow' })
    const result = out['page.html']
    assert.ok(result.includes('<style'), 'the style element was stripped from the shadow root')
    assert.ok(result.includes('<slot'), 'the slot element was stripped from the shadow root')
    assert.ok(result.includes('<p>hi</p>'), 'the template literal was not filled in')
  })

  it('should leave the children of the invocation alone in shadow mode, the slots of the shadow root being what projects them', () => {
    const out = preprocess({ 'def.html': styled, 'page.html': '<my-thing label="hi"><p slot="extra">slotted</p><p>not slotted</p></my-thing>' }, { mode: 'shadow' })
    const result = squash(out['page.html'])
    assert.ok(result.endsWith('</template><p slot="extra">slotted</p><p>not slotted</p></my-thing>'), result)
  })

  it('should write both a shadow root and fallback markup in both mode', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'both' })
    const result = squash(out['page.html'])
    assert.ok(result.includes('<template shadowrootmode="open"><div class="wrap"><p>hi</p></div></template>'), result)
    assert.ok(result.includes(`<div class="wrap" slot="${'pewc-fallback'}"><p>hi</p></div>`), result)
  })

  it('should hold every top level node of the fallback out of the slots of the component', () => {
    // a default slot projects every child that does not name another slot
    const out = preprocess({
      'def.html': '<template id="my-thing"><div class="wrap"><slot></slot></div><p>tail</p></template>',
      'page.html': '<my-thing></my-thing>'
    }, { mode: 'both' })
    const fallback = squash(out['page.html']).split('</template>')[1].replace('</my-thing>', '')
    assert.strictEqual(fallback, '<div class="wrap" slot="pewc-fallback"></div><p slot="pewc-fallback">tail</p>')
  })

  it('should give text at the root of the fallback something that can carry the slot attribute', () => {
    const out = preprocess({ 'def.html': '<template id="my-thing">bare text</template>', 'page.html': '<my-thing></my-thing>' }, { mode: 'both' })
    const fallback = squash(out['page.html']).split('</template>')[1]
    assert.ok(fallback.includes('<span slot="pewc-fallback">bare text</span>'), fallback)
  })

  it('should still strip the style, script and slot elements from the fallback half of both mode', () => {
    const out = preprocess({ 'def.html': styled, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'both' })
    const fallback = out['page.html'].split('</template>')[1]
    assert.ok(!fallback.includes('<style'), 'a style element was left in the fallback')
    assert.ok(!fallback.includes('<slot'), 'a slot element was left in the fallback')
  })

  it('should let a definition ask for a mode of its own', () => {
    const out = preprocess({
      'def.html': '<template id="thing-one" mode="shadow"><p>one</p></template><template id="thing-two" mode="light"><p>two</p></template>',
      'page.html': '<thing-one></thing-one><thing-two></thing-two>'
    })
    const result = squash(out['page.html'])
    assert.ok(result.includes('<thing-one data-enhanced><template shadowrootmode="open"><p>one</p></template></thing-one>'), result)
    assert.ok(result.includes('<thing-two data-enhanced><p>two</p></thing-two>'), result)
  })

  it('should let a definition opt out of a mode asked for everywhere else', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing" mode="light"><p>${label}</p></template>',
      'page.html': '<my-thing label="hi"></my-thing>'
    }, { mode: 'shadow' })
    assert.strictEqual(squash(out['page.html']), '<my-thing label="hi" data-enhanced><p>hi</p></my-thing>')
  })

  it('should refuse a mode it does not have', () => {
    assert.throws(() => preprocess({ 'def.html': definition, 'page.html': '<my-thing></my-thing>' }, { mode: 'shadowroot' }), /mode must be one of light, shadow, both/)
  })

  it('should refuse a mode a definition asks for that it does not have', () => {
    assert.throws(() => preprocess({
      'def.html': '<template id="my-thing" mode="open"><p>hi</p></template>',
      'page.html': '<my-thing></my-thing>'
    }), /asks for mode "open"/)
  })
})

describe('leaving what is enhanced already alone', () => {
  const styled = '<template id="my-thing"><style>p{color:red}</style><div class="wrap"><p>${label}</p></div></template>'

  for (const mode of ['light', 'shadow', 'both']) {
    it(`should leave an invocation it enhanced already untouched in ${mode} mode`, () => {
      const first = preprocess({ 'def.html': styled, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode })['page.html']
      const again = preprocess({ 'def.html': styled, 'page.html': first }, { mode })
      assert.deepStrictEqual(again, {}, `a second pass changed the markup:\n${again['page.html']}`)
    })
  }

  it('should mark every element it enhances', () => {
    for (const mode of ['light', 'shadow', 'both']) {
      const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode })
      assert.ok(/<my-thing label="hi" data-enhanced>/.test(out['page.html']), `${mode} mode did not mark the element: ${out['page.html']}`)
    }
  })

  it('should leave an invocation a developer marked for themselves exactly as it was written', () => {
    const page = '<my-thing label="hi" data-enhanced><div class="mine">hand written</div></my-thing>'
    assert.deepStrictEqual(preprocess({ 'def.html': definition, 'page.html': page }), {})
  })

  // a browser only builds the first declarative shadow root of an element
  it('should leave an invocation carrying a declarative shadow root alone, marked or not', () => {
    const page = '<my-thing label="hi"><template shadowrootmode="open"><p>hand written</p></template></my-thing>'
    assert.deepStrictEqual(preprocess({ 'def.html': definition, 'page.html': page }), {})
  })

  it('should still enhance an invocation holding a plain template that is not a shadow root', () => {
    const page = '<my-thing label="hi"><template id="something-else"><p>not a shadow root</p></template></my-thing>'
    const out = preprocess({ 'def.html': definition, 'page.html': page }, { mode: 'shadow' })
    assert.ok(out['page.html'], 'the invocation was skipped when it should have been enhanced')
    assert.ok(squash(out['page.html']).includes('<template shadowrootmode="open">'), out['page.html'])
  })
})

describe('how the markup is laid out', () => {
  it('should put the shadow root, the fallback and the light dom on lines of their own', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing"><div class="wrap"><p>${label}</p></div></template>',
      'page.html': '<my-thing label="hi"><p slot="d">slotted</p></my-thing>'
    }, { mode: 'both' })
    const lines = out['page.html'].split('\n').map(line => line.trim()).filter(Boolean)
    assert.strictEqual(lines[0], '<my-thing label="hi" data-enhanced>', out['page.html'])
    assert.strictEqual(lines[1], '<template shadowrootmode="open">', out['page.html'])
    assert.ok(lines.includes('<div class="wrap" slot="pewc-fallback">'), out['page.html'])
    assert.ok(lines.includes('<p slot="d">slotted</p>'), out['page.html'])
  })

  it('should leave the pieces joined as they were when asked not to beautify', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'both', disableBeautify: true })
    assert.ok(!out['page.html'].includes('\n'), `a newline was added anyway: ${JSON.stringify(out['page.html'])}`)
  })

  it('should be indented as far as the line the invocation is on', () => {
    const page = '<main>\n  <section>\n    <my-thing label="hi">\n      <i slot="a">b</i>\n    </my-thing>\n  </section>\n</main>'
    assert.strictEqual(enhance(page, definition, { mode: 'light' }), '<main>\n  <section>\n    <my-thing label="hi" data-enhanced>\n      <div class="wrap">\n        <p>hi</p>\n      </div>\n      <i slot="a">b</i>\n    </my-thing>\n  </section>\n</main>')
  })
})

// white space is visible between inline elements, and counts as content in a default slot
describe('white space', () => {
  const inline = '<template id="my-thing"><b>${label}</b><slot></slot></template>'

  for (const mode of ['both', 'shadow', 'light']) {
    it(`should not be added around or inside a component used in a sentence in ${mode} mode`, () => {
      for (const page of ['<p>the (<my-thing label="x">word</my-thing>) is here</p>', '<p>the (<my-thing label="x"></my-thing>)</p>', '<p><my-thing label="x"><i>a</i><i>b</i></my-thing>, and</p>']) {
        // these pages have no white space, so beautifying should only change the shadow root
        const [laidOut, asIs] = [{ mode }, { mode, disableBeautify: true }].map(params => enhance(page, inline, params).replace(/<template[\s\S]*<\/template>/, ''))
        assert.strictEqual(laidOut, asIs)
      }
    })

    it(`should not be given to a default slot that has contents of its own to show in ${mode} mode`, () => {
      const out = enhance('<div>\n  <my-thing></my-thing>\n</div>', '<template id="my-thing">\n  <!-- c -->\n  <div>a</div>\n  <p>b</p>\n  <slot>nothing yet</slot>\n</template>', { mode })
      const host = new JSDOM(out).window.document.querySelector('my-thing')
      assert.ok(host.childNodes.length, out)
      assert.deepStrictEqual([...host.childNodes].filter(node => node.nodeType === 3), [], out)
    })
  }
})

// the parser closes a <p> at a block element, and an <a> or <button> at another of the same, along with any component inside it
describe('components inside an element the parser would close early', () => {
  const link = '<template id="my-thing"><a href="/${label}">${label}</a></template>'
  const button = '<template id="my-thing"><b><button>${label}</button></b></template>'

  for (const [name, page, definitions, selector] of [
    ['a paragraph', '<p>only <my-thing label="5"></my-thing> left</p>', definition, 'p'],
    ['a paragraph, some way up', '<p><b>only <i><my-thing label="5"></my-thing></i> left</b></p>', definition, 'p'],
    ['a paragraph with no closing tag', '<div><p>only <my-thing label="5"></my-thing> left</div>', definition, 'p'],
    ['a link', '<a href="/">only <my-thing label="5"></my-thing> left</a>', link, 'a'],
    ['a button', '<button>only <my-thing label="5"></my-thing> left</button>', button, 'button'],
    ['the children of another component in a paragraph', '<p><other-thing><my-thing label="5"></my-thing></other-thing> left</p>', definition + '<template id="other-thing"><i>x</i></template>', 'p'],
    ['the definition of another component in a paragraph', '<p>only <other-thing></other-thing> left</p>', definition + '<template id="other-thing"><i>x</i><my-thing label="5"></my-thing></template>', 'p']
  ]) {
    it(`should keep the fallback in place in ${name}`, () => {
      for (const mode of ['both', 'light']) {
        for (const disableBeautify of [true, false]) {
          const out = enhance(page, definitions, { mode, disableBeautify })
          const { document } = new JSDOM(out).window
          const around = document.querySelector(selector)
          assert.ok(around.textContent.includes('left'), out)
          const host = around.querySelector(selector === 'p' && page.includes('<other-thing></other-thing>') ? 'other-thing' : 'my-thing')
          assert.ok(host.textContent.includes('5'), out)
          // chromium hides children of an <object> that have a slot attribute
          assert.strictEqual(document.querySelector('object > [slot]'), null, out)
        }
      }
    })
  }

  it('should only write an <object> where there is something to keep in place', () => {
    const inline = '<template id="my-thing"><b>${label}</b></template>'
    for (const [page, definitions] of [
      ['<div>only <my-thing label="5"></my-thing> left</div>', definition],
      ['<p>only <my-thing label="5"></my-thing> left</p>', inline],
      ['<p>only</p><my-thing label="5"></my-thing>', definition],
      ['<p>only<div><my-thing label="5"></my-thing></div>', definition],
      ['<a href="/"><my-thing label="5"></my-thing></a>', definition],
      ['<button><my-thing label="5"></my-thing></button>', link]
    ]) assert.ok(!enhance(page, definitions).includes('<object'), page)
    assert.ok(!enhance('<p><my-thing label="5"></my-thing></p>', definition, { mode: 'shadow' }).includes('<object'), 'a shadow root is not something the parser closes')
  })
})

// a form does not submit controls that are inside a shadow root
describe('form controls in a definition', () => {
  const page = '<my-thing></my-thing><my-thing></my-thing>'

  for (const control of ['<input name="a">', '<select name="a"></select>', '<textarea name="${b}"></textarea>', '<div><button name="a">b</button></div>']) {
    it(`should be warned about once: ${control}`, t => {
      const messages = warnings(t, page, `<template id="my-thing">${control}</template>`)
      assert.strictEqual(messages.length, 1, JSON.stringify(messages))
      assert.match(messages[0], new RegExp(`<my-thing> has a <${control.match(/<(\w+)[^>]* name/)[1]}> with a name.*put a <slot> there instead.*add form="" to it`))
    })
  }

  it('should not be warned about where nothing is lost', t => {
    assert.deepStrictEqual(warnings(t, page, '<template id="my-thing"><input name="a"></template>', { mode: 'light' }), [], 'there is no shadow root in light mode')
    assert.deepStrictEqual(warnings(t, page, '<template id="my-thing"><form><input name="a"></form></template>'), [], 'the form is in the same tree as the control')
    assert.deepStrictEqual(warnings(t, page, '<template id="my-thing"><button>b</button><input></template>'), [], 'a control with no name is not submitted')
    assert.deepStrictEqual(warnings(t, page, '<template id="my-thing"><button type="button" name="a">b</button><input type="RESET" name="b"></template>'), [], 'nor is a button that does something else')
    assert.deepStrictEqual(warnings(t, page, '<template id="my-thing"><input type="radio" name="tab" form=""></template>'), [], 'nor is a control that says it belongs to no form')
  })
})

// the tags around a block in each template language, and the one between its branches
const blocks = {
  handlebars: ['{{#if a}}', '{{/if}}', '{{else}}'],
  nunjucks: ['{% if a %}', '{% endif %}', '{% else %}'],
  ejs: ['<% if (a) { %>', '<% } %>', '<% } else { %>']
}

// components are filled in before a template language runs, so they cannot follow its conditions
describe('a condition around an attribute', () => {
  const uses = '<template id="my-thing"><p>${label}</p></template>'

  for (const [language, [open, close, otherwise]] of Object.entries(blocks)) {
    it(`should be warned about once for each page where a component uses that attribute, in ${language}`, t => {
      for (const attributes of [
        `${open} label="1" ${otherwise} label="2" ${close}`,
        `${open}label="1"${otherwise}label="2"${close}`,
        `${open} label="1" ${close}`,
        `${open} class="c" ${otherwise} label="2" ${close} id="i"`,
        `${open} ${open} hidden ${close} label="1" ${close}`
      ]) {
        const messages = warnings(t, `<my-thing ${attributes}></my-thing>`.repeat(2), uses)
        assert.strictEqual(messages.length, 1, `${attributes}: ${JSON.stringify(messages)}`)
        assert.match(messages[0], /<my-thing> in .*page\.html has a condition around its label attribute/)
      }
    })

    it(`should not be warned about where the component comes out right, in ${language}`, t => {
      for (const attributes of [
        `label="${open}1${otherwise}2${close}"`,
        `${open} hidden ${close} label="1" ${open} class="c" ${close}`,
        `label="1" ${open} label="2" ${close}`,
        `label="1" ${open}label="2"${close}`
      ]) assert.deepStrictEqual(warnings(t, `<my-thing ${attributes}></my-thing>`, uses), [], attributes)
      assert.deepStrictEqual(warnings(t, `${open}<my-thing label="1"></my-thing>${close}`, uses), [], 'around the whole element')
    })

    it(`should be warned about in a definition that loses an attribute to it, in ${language}`, t => {
      const messages = warnings(t, '<my-thing></my-thing>', `<template id="my-thing"><p ${open} class="a" ${otherwise} class="b" ${close}>x</p></template>`)
      assert.strictEqual(messages.length, 1, JSON.stringify(messages))
      assert.match(messages[0], /the <template> of <my-thing> has a <p> with two class attributes/)
      assert.deepStrictEqual(warnings(t, '<my-thing></my-thing>', `<template id="my-thing"><p ${open} class="a" ${close} id="class">x</p></template>`), [])
    })
  }

  it('should be warned about where teddy has it on one line', t => {
    assert.match(warnings(t, '<my-thing if-a true="label=\'1\'" false="label=\'2\'"></my-thing>', uses).join(), /has a condition around its label attribute/)
    assert.deepStrictEqual(warnings(t, '<my-thing label="1" if-a true="class=\'c\'"></my-thing>', uses), [])
  })

  it('should be warned about by the name of the file it is in, for a component used in a definition', t => {
    const messages = warnings(t, '<outer-thing></outer-thing>', `${uses}<template id="outer-thing"><my-thing {{#if a}} label="1" {{/if}}></my-thing></template>`)
    assert.strictEqual(messages.length, 1, JSON.stringify(messages))
    assert.match(messages[0], /<my-thing> in .*def\.html has/)
  })
})

describe('a template language tag that html does not allow where it is in a definition', () => {
  const logged = (t, markup) => warnings(t, '<my-thing></my-thing>'.repeat(2), `<template id="my-thing">${markup}</template>`)
  const everyBlock = { ...blocks, teddy: ['<loop through="a" val="b">', '</loop>'] }

  for (const [language, [open, close]] of Object.entries(everyBlock)) {
    it(`should be warned about once in a table, in ${language}`, t => {
      for (const table of [
        `<table>${open}<tr><td>1</td></tr>${close}</table>`,
        `<table><tbody>${open}<tr><td>${open}1${close}</td></tr>${close}</tbody></table>`,
        `<table><tr>${open}<td>1</td>${close}</tr></table>`,
        `<table><tr><td><table>${open}<tr><td>1</td></tr>${close}</table></td></tr></table>`
      ]) {
        const messages = logged(t, table)
        assert.strictEqual(messages.length, 1, `${table}: ${JSON.stringify(messages)}`)
        assert.ok(messages[0].includes(`the <template> of <my-thing> has ${open.replace(/ through.*/, '>')} in a <table> but outside its cells`), messages[0])
      }
    })

    it(`should not be warned about where it stays in its place, in ${language}`, t => {
      for (const markup of [
        `<table><tr><td>${open}1${close}</td></tr></table>`,
        `<table><caption>${open}1${close}</caption></table>`,
        `${open}<table><tr><td>1</td></tr></table>${close}`,
        `<table><!-- ${open}<tr></tr>${close} --><tr title='${open}1${close}'><td>1</td></tr></table>`,
        `<ul>${open}<li>1</li>${close}</ul>`
      ]) assert.deepStrictEqual(logged(t, markup), [], markup)
    })
  }

  it('should be warned about in a select, which leaves out elements but not text', t => {
    const messages = logged(t, '<select><loop through="a" val="b"><option>{b}</option></loop></select>')
    assert.strictEqual(messages.length, 1, JSON.stringify(messages))
    assert.match(messages[0], /the <template> of <my-thing> has <loop> in a <select>, which html does not allow/)
    for (const [open, close] of Object.values(blocks)) assert.deepStrictEqual(logged(t, `<select>${open}<option>1</option>${close}</select>`), [])
  })

  it('should not be mistaken for an element of html that is in the wrong place', t => {
    for (const markup of ['<table><div>1</div><tr><td>2</td></tr></table>', '<select><b>1</b><option>2</option></select>']) assert.deepStrictEqual(logged(t, markup), [], markup)
  })

  it('should not be warned about in a component that is not used', t => {
    assert.deepStrictEqual(warnings(t, '<other-thing></other-thing>', '<template id="my-thing"><table>{{a}}</table></template><template id="other-thing"><p>x</p></template>'), [])
  })
})

describe('markup it cannot make sense of', () => {
  it('should leave an element whose name only begins the same way alone', () => {
    const out = preprocess({
      'def.html': definition,
      'page.html': '<my-thing-else label="a"></my-thing-else><my-thing label="b"></my-thing>'
    }, { mode: 'light' })
    assert.ok(out['page.html'].includes('<my-thing-else label="a"></my-thing-else>'), out['page.html'])
    assert.ok(squash(out['page.html']).includes('<my-thing label="b" data-enhanced><div class="wrap"><p>b</p></div></my-thing>'))
  })

  it('should leave an invocation that is never closed alone', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<p>before</p><my-thing label="hi">' })
    assert.deepStrictEqual(out, {})
  })

  it('should leave an opening tag that is never finished alone', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<p>before</p><my-thing label="hi"' })
    assert.deepStrictEqual(out, {})
  })

  it('should leave markup that stops part of the way through a tag, a comment or a value alone', () => {
    for (const page of [
      '<!-- never closed <my-thing label="a"></my-thing>',
      '<my-thing label="a"></my-thing',
      '<my-thing label="a"><my-thing label="b',
      '<my-thing label="a"><p>b</p',
      '<title>a</titles><my-thing label="a"></my-thing></title>',
      '<plaintext><my-thing label="a"></my-thing>'
    ]) assert.strictEqual(enhance(page, definition), undefined, page)
  })

  it('should enhance an invocation that closes itself, there being no closing tag to look for', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi" />' })
    assert.ok(squash(out['page.html'] || '').includes('<p>hi</p>'), JSON.stringify(out['page.html']))
  })
})

describe('beautifying', () => {
  it('should indent by two spaces by default', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'light' })
    assert.ok(out['page.html'].includes('\n  <div class="wrap">'), out['page.html'])
  })

  it('should indent by whatever beautifyOptions asks for', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { mode: 'light', beautifyOptions: { indent_size: 4 } })
    assert.ok(out['page.html'].includes('\n    <div class="wrap">'), out['page.html'])
  })

  it('should leave the markup unbeautified when asked not to beautify it', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' }, { disableBeautify: true })
    assert.ok(!/\n\s+</.test(out['page.html']), `expected no added indentation, got: ${JSON.stringify(out['page.html'])}`)
  })
})

describe('files it should not read as templates', () => {
  it('should skip a binary file', () => {
    const dir = templatesDir({ 'def.html': definition, 'page.html': '<my-thing label="hi"></my-thing>' })
    fs.writeFileSync(path.join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03]))
    const edited = pewc({ templatesDir: dir })
    assert.deepStrictEqual(Object.keys(edited).map(f => path.basename(f)), ['page.html'])
  })

  it('should skip a hidden file', () => {
    const out = preprocess({ 'def.html': definition, '.hidden.html': '<my-thing label="hi"></my-thing>' })
    assert.deepStrictEqual(out, {})
  })

  it('should return nothing rather than throwing when the templates directory is not there, and say so', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const missing = path.join(os.tmpdir(), 'pewc-does-not-exist-' + Date.now())
    assert.deepStrictEqual(pewc({ templatesDir: missing }), {})
    assert.strictEqual(warn.mock.callCount(), 1)
    assert.ok(warn.mock.calls[0].arguments[0].includes(`${missing} could not be read (ENOENT)`), warn.mock.calls[0].arguments[0])
  })

  it('should leave scripts, stylesheets and json alone', () => {
    const files = Object.fromEntries(['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'tsx', 'css', 'scss', 'less', 'json', 'JS', 'min.js', 'js.map'].map(extension => [`thing.${extension}`, "x = '<my-thing label=\"hi\"></my-thing>'"]))
    assert.deepStrictEqual(preprocess({ 'def.html': definition, ...files }), {})
  })

  it('should read anything else as a template, whatever it is called', () => {
    const names = ['page', 'page.ejs', 'page.hbs', 'page.js.html', 'page.php', 'page.teddy', 'page.txt', 'page.vue']
    const out = preprocess({ 'def.html': definition, ...Object.fromEntries(names.map(name => [name, '<my-thing label="hi"></my-thing>'])) })
    assert.deepStrictEqual(Object.keys(out), names)
  })
})

describe('leaving the host application alone', () => {
  it('should not print jsdom complaints about css it cannot parse', t => {
    const error = t.mock.method(console, 'error', () => {})
    preprocess({
      'layout.html': '<style>p{color:@@@}</style><template id="my-thing"><style>p{color:@@@}</style><p>${label}</p></template>',
      'page.html': '<style>q{color:@@@}</style><my-thing label="hi"></my-thing>'
    })
    assert.strictEqual(error.mock.callCount(), 0, JSON.stringify(error.mock.calls.map(c => c.arguments)))
  })

  // the module is loaded again after console.error is replaced, so that anything it does to console.error on load is seen
  it('should not keep console.error to itself once it is done', () => {
    const seen = []
    const original = console.error
    const modulePath = require.resolve('../progressively-enhance-web-components')
    try {
      console.error = (...args) => seen.push(args.join(' '))
      delete require.cache[modulePath]
      const fresh = require(modulePath)
      const dir = templatesDir({
        'def.html': '<template id="my-thing"><style>p{color:@@@}</style><p>${label}</p></template>',
        'page.html': '<my-thing label="hi"></my-thing>'
      })
      fresh({ templatesDir: dir })
      console.error('Error: Could not parse CSS stylesheet')
    } finally {
      console.error = original
      delete require.cache[modulePath]
    }
    assert.ok(seen.includes('Error: Could not parse CSS stylesheet'), 'the host application no longer sees its own errors')
  })

  it('should still let an error through that is nothing to do with jsdom css', () => {
    const seen = []
    const original = console.error
    try {
      console.error = (...args) => seen.push(args.join(' '))
      // the definition holds css that jsdom cannot parse, which the module silences
      const dir = templatesDir({
        'def.html': '<template id="my-thing"><style>p{color:@@@}</style><p>${label}</p></template>',
        'page.html': '<my-thing label="hi"></my-thing>'
      })
      const noisy = { toString: () => { console.error('something else went wrong'); return 'hi' } }
      pewc({ templatesDir: dir, beautifyOptions: { indent_size: noisy } })
    } catch (err) {
      // it does not matter whether js-beautify accepts that indent_size
    } finally {
      console.error = original
    }
    assert.ok(seen.includes('something else went wrong'), 'an unrelated error was silenced too')
  })
})

describe('reading files', () => {
  it('should read a template holding characters outside ascii, rather than taking it for a binary file', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<p>Café “quoted” 🎧</p><my-thing label="hi"></my-thing>' })
    assert.ok(out['page.html'], 'a file holding non-ascii text was skipped')
    assert.ok(out['page.html'].includes('Café “quoted” 🎧'), 'the non-ascii text did not survive')
  })

  it('should skip a file that is not valid utf-8', () => {
    const dir = templatesDir({ 'def.html': definition })
    fs.writeFileSync(path.join(dir, 'latin1.html'), Buffer.concat([Buffer.from('<p>caf'), Buffer.from([0xe9]), Buffer.from('</p><my-thing label="hi"></my-thing>')]))
    assert.deepStrictEqual(pewc({ templatesDir: dir }), {})
  })

  it('should keep a byte order mark at the start of a file', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '﻿<my-thing label="hi"></my-thing>' })
    assert.ok(out['page.html'].startsWith('﻿'))
  })

  it('should skip a hidden directory', () => {
    const out = preprocess({ 'def.html': definition, '.cache/page.html': '<my-thing label="hi"></my-thing>' })
    assert.deepStrictEqual(out, {})
  })

  it('should throw a clear error when no templates directory is given', () => {
    assert.throws(() => pewc(), /templatesDir param is required/)
    assert.throws(() => pewc({}), /templatesDir param is required/)
  })
})

describe('symbolic links', () => {
  const invocation = '<my-thing label="hi"></my-thing>'

  // creates symbolic links, or skips the test where the system does not allow it
  function link (t, links) {
    try {
      for (const [target, at] of links) fs.symlinkSync(target, at, fs.existsSync(target) && fs.statSync(target).isDirectory() ? 'dir' : 'file')
      return true
    } catch {
      t.skip('symbolic links cannot be made here')
      return false
    }
  }

  const edited = dir => Object.keys(pewc({ templatesDir: dir })).map(file => path.relative(dir, file))

  it('should be followed, without looping forever on one pointing back up the tree', t => {
    const elsewhere = templatesDir({ 'page.html': invocation })
    const dir = templatesDir({ 'def.html': definition })
    if (!link(t, [[elsewhere, path.join(dir, 'linked')], [path.join(elsewhere, 'page.html'), path.join(dir, 'linked.html')], [dir, path.join(dir, 'loop')]])) return
    assert.deepStrictEqual(edited(dir), [path.join('linked', 'page.html'), 'linked.html'])
  })

  it('should not stop the folder one points to from being read in its own place', t => {
    const dir = templatesDir({ 'def.html': definition, 'real/page.html': invocation })
    if (!link(t, [[path.join(dir, 'real'), path.join(dir, 'linked')]])) return
    assert.deepStrictEqual(edited(dir), [path.join('linked', 'page.html'), path.join('real', 'page.html')])
  })

  it('should read a templates directory that is itself a link', t => {
    const dir = templatesDir({ 'def.html': definition, 'page.html': invocation })
    const at = path.join(templatesDir({}), 'views')
    if (!link(t, [[dir, at]])) return
    assert.deepStrictEqual(edited(at), ['page.html'])
  })

  it('should pass over a link that leads nowhere', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const dir = templatesDir({ 'def.html': definition, 'page.html': invocation })
    if (!link(t, [[path.join(dir, 'gone.html'), path.join(dir, 'broken.html')]])) return
    assert.deepStrictEqual(edited(dir), ['page.html'])
    assert.strictEqual(warn.mock.callCount(), 0)
  })

  it('should not call a definition a duplicate of itself when a link leads to the file it is in', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const dir = templatesDir({ 'def.html': definition, 'page.html': invocation })
    if (!link(t, [[path.join(dir, 'def.html'), path.join(dir, 'same.html')]])) return
    assert.deepStrictEqual(edited(dir), ['page.html'])
    assert.strictEqual(warn.mock.callCount(), 0, JSON.stringify(warn.mock.calls.map(call => call.arguments)))
  })
})

describe('what counts as a component definition', () => {
  it('should ignore a template whose id is not a custom element name', () => {
    const out = preprocess({ 'def.html': '<template id="header"><nav>menu</nav></template>', 'page.html': '<header><h1>Site</h1></header>' })
    assert.deepStrictEqual(out, {})
  })

  it('should ignore a template whose id holds upper case letters, which customElements.define would refuse', () => {
    const out = preprocess({ 'def.html': '<template id="My-Thing"><p>x</p></template>', 'page.html': '<my-thing></my-thing>' })
    assert.deepStrictEqual(out, {})
  })

  it('should ignore a template whose id is one of the hyphenated names svg and mathml already use', () => {
    const out = preprocess({ 'def.html': '<template id="font-face"><p>x</p></template>', 'page.html': '<font-face></font-face>' })
    assert.deepStrictEqual(out, {})
  })

  it('should warn when an id is defined twice, and use the one in the file that comes last', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const out = preprocess({
      'a.html': '<template id="my-thing"><p>from a</p></template>',
      'b.html': '<template id="my-thing"><p>from b</p></template>',
      'page.html': '<my-thing></my-thing>'
    })
    assert.ok(out['page.html'].includes('from b'))
    assert.strictEqual(warn.mock.callCount(), 1)
    assert.match(warn.mock.calls[0].arguments[0], /my-thing.*more than once/)
  })
})

describe('putting attribute values into the markup', () => {
  it('should escape a value holding quotes and angle brackets, in text and in attributes alike', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing"><p title="${label}">${label}</p></template>',
      'page.html': '<my-thing label="say &quot;hi&quot; &lt;b&gt;bold&lt;/b&gt;"></my-thing>'
    }, { mode: 'light', disableBeautify: true })
    // compared after parsing, because serializers differ on whether to escape < and > in attribute values
    const { document } = new JSDOM(out['page.html']).window
    const p = document.querySelector('my-thing p')
    assert.ok(p, out['page.html'])
    assert.strictEqual(p.getAttribute('title'), 'say "hi" <b>bold</b>', 'the attribute value was not written as text')
    assert.strictEqual(p.textContent, 'say "hi" <b>bold</b>', 'the text was not written as text')
    assert.strictEqual(document.querySelector('my-thing b'), null, 'the value was parsed as markup')
  })

  it('should not expand a value holding a replacement pattern such as $&', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="cost $&amp; $1 more"></my-thing>' }, { mode: 'light', disableBeautify: true })
    assert.ok(out['page.html'].includes('<p>cost $&amp; $1 more</p>'), out['page.html'])
  })

  it('should match an attribute whose name holds a character that means something in a regular expression only to its own literal', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing"><p>${a.b}|${axb}</p></template>',
      'page.html': '<my-thing a.b="dot" axb="cross"></my-thing>'
    }, { mode: 'light', disableBeautify: true })
    assert.ok(out['page.html'].includes('<p>dot|cross</p>'), out['page.html'])
  })

  it('should not fill in a literal written inside another attribute value', () => {
    const out = preprocess({
      'def.html': '<template id="my-thing"><p>${first}</p></template>',
      'page.html': '<my-thing first="${second}" second="oops"></my-thing>'
    }, { mode: 'light', disableBeautify: true })
    assert.ok(out['page.html'].includes('<p>${second}</p>'), out['page.html'])
  })

  it('should fill in the literals of a template inside the definition', () => {
    assert.strictEqual(enhance('<my-thing label="hi"></my-thing>', '<template id="my-thing"><template id="row"><i title="${label}">${label}</i></template></template>', plain), '<my-thing label="hi" data-enhanced><template id="row"><i title="hi">hi</i></template></my-thing>')
  })

  it('should not let a value end the comment it is written into', () => {
    const out = enhance('<my-thing label="--> <b>out</b>"></my-thing>', '<template id="my-thing"><!-- ${label} --><p>x</p></template>', plain)
    assert.strictEqual(out.slice(out.indexOf('data-enhanced>') + 14), '<!-- --&gt; <b&gt;out</b&gt; --><p>x</p></my-thing>')
    assert.strictEqual(new JSDOM(out).window.document.querySelector('my-thing b'), null, out)
  })
})

describe('filling in the names of elements and attributes', () => {
  const named = '<template id="my-thing"><h${level} class="c"><i>${label}</i></h${level}><details ${state}>d</details></template>'

  it('should fill in the name of an element, keeping its attributes and what is in it', () => {
    assert.strictEqual(enhance('<my-thing level="2" label="hi" state="open"></my-thing>', named, plain), '<my-thing level="2" label="hi" state="open" data-enhanced><h2 class="c"><i>hi</i></h2><details open="">d</details></my-thing>')
  })

  it('should fill in the name of an attribute with one name, several, or none', () => {
    const attributes = state => enhance(`<my-thing state="${state}"></my-thing>`, named, plain).match(/<details(.*?)>/)[1]
    assert.strictEqual(attributes('open'), ' open=""')
    assert.strictEqual(attributes(' open  hidden '), ' open="" hidden=""')
    assert.strictEqual(attributes(''), '')
  })

  it('should fill in a name that a template language will write', () => {
    for (const level of ['{n}', '{{ page.level }}', '<%= level %>']) {
      assert.ok(enhance(`<my-thing level="${level}"></my-thing>`, named, plain).includes(`<h${level} class="c"><i>\${label}</i></h${level}>`), level)
    }
  })

  // these values would be parsed as markup if they were written into a name
  it('should leave the literal where the value could not be a name', () => {
    for (const value of ['1 onclick=alert(1)', '1&gt;&lt;script&gt;alert(1)&lt;/script&gt;', 'a/b', "a'b", 'a=b']) {
      const out = enhance(`<my-thing level="${value}" state="${value}"></my-thing>`, named, plain)
      const { document } = new JSDOM(out).window
      assert.ok(out.includes('<h${level} class="c"><i>${label}</i></h${level}>'), out)
      assert.strictEqual(document.querySelector('details').attributes.length, 1, out)
      assert.strictEqual(document.querySelector('script, [onclick]'), null, out)
    }
    // the parser drops an <html> element written inside another
    assert.ok(enhance('<my-thing level="tml" label="hi"></my-thing>', named, plain).includes('<h${level} class="c"><i>hi</i></h${level}>'))
  })
})

// template language tags are still in the templates when they are preprocessed, and have to come out unchanged
describe('the syntax of a template language', () => {
  const tags = ['{{#if a}}', '{{ "a" > b && c }}', '{{{ raw }}}', '{{! a <template> note }}', '{{!-- a <title> {{note}} --}}', '{% if a > "b" %}', '{# a "note" & more #}', '{! the <template> of this !}', '<% if (a > "b") { %>', '{single}']
  const page = '<my-thing label="hi"></my-thing>'
  const places = {
    'between the attributes of an invocation': tag => ({ 'def.html': definition, 'page.html': `<my-thing ${tag} label="hi"></my-thing>` }),
    'after the attributes of an invocation': tag => ({ 'def.html': definition, 'page.html': `<my-thing label="hi" ${tag}></my-thing>` }),
    'in the value of an attribute': tag => ({ 'def.html': definition, 'page.html': `<my-thing label="hi ${tag}"></my-thing>` }),
    'in the children of an invocation': tag => ({ 'def.html': definition, 'page.html': `<my-thing label="hi"><i slot="a">${tag}</i></my-thing>` }),
    'around the rows of a table in the children': tag => ({ 'def.html': definition, 'page.html': `<my-thing label="hi"><table slot="a">${tag}<tr><td>1</td></tr></table></my-thing>` }),
    'ahead of an invocation': tag => ({ 'def.html': definition, 'page.html': `<p>${tag}</p><my-thing label="hi"></my-thing>` }),
    'in the text of a definition': tag => ({ 'def.html': `<template id="my-thing"><p>a ${tag} \${label}</p></template>`, 'page.html': page }),
    'around an element of a definition': tag => ({ 'def.html': `<template id="my-thing"><div>${tag}<p>\${label}</p></div></template>`, 'page.html': page }),
    'between the attributes of an element of a definition': tag => ({ 'def.html': `<template id="my-thing"><p ${tag} class="c">\${label}</p></template>`, 'page.html': page }),
    'in an attribute value of a definition': tag => ({ 'def.html': `<template id="my-thing"><p class="c ${tag}">\${label}</p></template>`, 'page.html': page })
  }
  for (const [place, files] of Object.entries(places)) {
    it(`should come out as it was written ${place}`, () => {
      for (const mode of ['both', 'light']) {
        for (const disableBeautify of [true, false]) {
          const without = preprocess(files(''), { mode, disableBeautify })['page.html']
          for (const tag of tags) {
            const out = preprocess(files(tag), { mode, disableBeautify })['page.html']
            assert.ok(out.includes(tag), `${tag} was changed:\n${out}`)
            assert.strictEqual(squash(out.replaceAll(tag, '')), squash(without), `${tag} changed what is around it`)
          }
        }
      }
    })
  }

  // js-beautify also formats css and javascript, and reads the braces of a template tag as part of them
  it('should come out as it was written in a stylesheet or a script of a definition', () => {
    for (const tag of tags) {
      const [css, js] = [`p{color:${tag};top:0}`, `go(${tag});go("a")`]
      const out = enhance(page, `<template id="my-thing"><style>${css}</style><p>x</p><script>${js}</script></template>`, { mode: 'shadow' })
      assert.ok(out.includes(css) && out.includes(js), out)
    }
    const without = enhance(page, '<template id="my-thing"><style>p{color:red;top:0}</style><p>x</p></template>', { mode: 'shadow' })
    assert.match(without, /p {\n +color: red;\n +top: 0\n +}/, 'css with none of it in it was not laid out')
  })

  it('should have the literals inside it filled in', () => {
    assert.strictEqual(enhance('<my-thing key="user"></my-thing>', '<template id="my-thing"><p title="{{ ${key}.id }}">{{ ${key}.name }}</p></template>', plain), '<my-thing key="user" data-enhanced><p title="{{ user.id }}">{{ user.name }}</p></my-thing>')
  })

  it('should decide a value when it is written inside that value', () => {
    assert.strictEqual(enhance('<my-thing label="{{#if a}}1{{else}}2{{/if}}"></my-thing>', '<template id="my-thing"><p>${label}</p></template>', plain), '<my-thing label="{{#if a}}1{{else}}2{{/if}}" data-enhanced><p>{{#if a}}1{{else}}2{{/if}}</p></my-thing>')
  })
})

describe('where an invocation is not one', () => {
  const page = inner => preprocess({ 'def.html': definition, 'page.html': inner })['page.html']

  it('should leave an invocation inside a comment alone', () => {
    assert.strictEqual(page('<!-- <my-thing label="a"></my-thing> -->'), undefined)
  })

  for (const element of ['script', 'style', 'textarea', 'title']) {
    it(`should leave an invocation inside a <${element}> alone`, () => {
      assert.strictEqual(page(`<${element}>x = "<my-thing label=1></my-thing>"</${element}>`), undefined)
    })
  }

  it('should leave an invocation inside a plain template alone, such as one in the definition of another component', () => {
    const out = preprocess({ 'def.html': definition, 'other.html': '<template id="other-thing"><my-thing label="a"></my-thing></template>' })
    assert.deepStrictEqual(out, {})
  })

  it('should leave an invocation in a plain template alone when it comes after another template inside the same one', () => {
    assert.strictEqual(page('<template><template><p>a</p></template><my-thing label="a"></my-thing></template>'), undefined)
    assert.strictEqual(page('<template><template shadowrootmode="open"><p>a</p></template><my-thing label="a"></my-thing></template>'), undefined)
  })

  it('should enhance an invocation inside a declarative shadow root, the browser rendering what is in one', () => {
    const out = page('<div><template shadowrootmode="open"><my-thing label="a"></my-thing></template></div>')
    assert.ok(out && squash(out).includes('<my-thing label="a" data-enhanced>'), out)
  })

  it('should still enhance an invocation after a comment or script that holds one', () => {
    const out = page('<!-- <my-thing> --><script>"<my-thing>"</script><my-thing label="b"></my-thing>')
    assert.ok(out.startsWith('<!-- <my-thing> --><script>"<my-thing>"</script>'), out)
    assert.ok(squash(out).includes('<my-thing label="b" data-enhanced>'), out)
  })

  it('should leave an invocation inside an attribute value alone', () => {
    assert.strictEqual(page('<p title="<my-thing label=1></my-thing>">text</p>'), undefined)
    assert.strictEqual(page("<p title='a > b <my-thing label=1></my-thing>'>text</p>"), undefined)
  })

  // markup that mentions an element or a tag without opening one
  for (const mention of ['<!-- the <template> is in layouts/main -->', '{! the <template> is in layouts/main !}', '{{! see <title> }}', '{{!-- <script> --}}', '{# <textarea> #}', '<%# <style> %>', '<svg><title/><style/></svg>', '<p>every page needs a <title></p>', '<p>a <template> is not shown</p>', '<p>write {{ to begin</p>', '<p title="<!--">a</p>', '<!-->']) {
    it(`should still enhance an invocation after ${mention}`, () => {
      const rest = '<p>and }} to end</p>'
      assert.strictEqual(enhance(`${mention}<my-thing label="hi"></my-thing>${rest}`, definition, plain), `${mention}<my-thing label="hi" data-enhanced><div class="wrap"><p>hi</p></div></my-thing>${rest}`)
    })
  }
})

describe('components that invoke other components', () => {
  // files are read in alphabetical order, so these names cover both orders
  for (const [outerFile, innerFile] of [['a.html', 'b.html'], ['b.html', 'a.html']]) {
    it(`should enhance the inner component whichever is defined first (${outerFile} holding the outer one)`, () => {
      const out = preprocess({
        [outerFile]: '<template id="outer-thing"><inner-thing x="1"></inner-thing></template>',
        [innerFile]: '<template id="inner-thing"><b>${x}</b></template>',
        'page.html': '<outer-thing></outer-thing>'
      }, { mode: 'light', disableBeautify: true })
      assert.strictEqual(out['page.html'], '<outer-thing data-enhanced><inner-thing x="1" data-enhanced><b>1</b></inner-thing></outer-thing>')
      assert.deepStrictEqual(Object.keys(out), ['page.html'], 'a definition file was rewritten')
    })
  }

  it('should enhance an invocation nested in the light dom of another of the same kind', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="outer"><my-thing label="inner"></my-thing></my-thing>' }, { mode: 'shadow', disableBeautify: true })
    assert.ok(out['page.html'].includes('<my-thing label="inner" data-enhanced><template shadowrootmode="open"><div class="wrap"><p>inner</p></div></template></my-thing>'), out['page.html'])
  })

  it('should stop a component that invokes itself after one level, leaving the inner one for its javascript, rather than expanding it forever', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const out = preprocess({
      'def.html': '<template id="my-thing"><p>${label}</p><my-thing label="inner"></my-thing></template>',
      'page.html': '<my-thing label="outer"></my-thing>'
    }, { mode: 'shadow', disableBeautify: true })
    assert.strictEqual(out['page.html'], '<my-thing label="outer" data-enhanced><template shadowrootmode="open"><p>outer</p><my-thing data-enhanced label="inner"></my-thing></template></my-thing>')
    assert.strictEqual(warn.mock.callCount(), 1)
    assert.match(warn.mock.calls[0].arguments[0], /invokes itself \(my-thing > my-thing\)/)
  })

  it('should enhance what is given to the inner one all the same', t => {
    t.mock.method(console, 'warn', () => {})
    const out = enhance('<outer-thing></outer-thing>', '<template id="outer-thing"><outer-thing><inner-thing x="1"></inner-thing></outer-thing></template><template id="inner-thing"><b>${x}</b></template>', plain)
    assert.strictEqual(out, '<outer-thing data-enhanced><outer-thing data-enhanced><inner-thing x="1" data-enhanced><b>1</b></inner-thing></outer-thing></outer-thing>')
  })

  it('should not warn about a component that invokes itself when the inner one is marked by hand', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const out = enhance('<my-thing label="outer"></my-thing>', '<template id="my-thing"><p>${label}</p><my-thing data-enhanced label="inner"></my-thing></template>', plain)
    assert.strictEqual(out, '<my-thing label="outer" data-enhanced><p>outer</p><my-thing data-enhanced="" label="inner"></my-thing></my-thing>')
    assert.strictEqual(warn.mock.callCount(), 0)
  })

  it('should stop components that invoke each other in the same way', t => {
    t.mock.method(console, 'warn', () => {})
    const out = preprocess({
      'def.html': '<template id="ping-thing"><pong-thing></pong-thing></template><template id="pong-thing"><ping-thing></ping-thing></template>',
      'page.html': '<ping-thing></ping-thing>'
    }, { mode: 'light', disableBeautify: true })
    assert.strictEqual(out['page.html'], '<ping-thing data-enhanced><pong-thing data-enhanced><ping-thing data-enhanced></ping-thing></pong-thing></ping-thing>')
  })

  // a component nested in the shadow root needs no fallback, and one nested in the fallback needs no shadow root
  it('should write a nested component once for each half of the one around it, however deep it is', () => {
    const depth = 6
    const definitions = Array.from({ length: depth }, (_, level) => `<template id="level-${level}"><div>${level === depth - 1 ? 'innermost' : `<level-${level + 1}></level-${level + 1}>`}</div></template>`).join('')
    const out = enhance('<level-0></level-0>', definitions, { disableBeautify: true })
    assert.strictEqual(out.split('innermost').length - 1, 2)
    assert.strictEqual(out.split('shadowrootmode').length - 1, depth)
    const fallback = out.slice(out.lastIndexOf('</template>'))
    assert.strictEqual(fallback.split('<div slot="pewc-fallback">').length - 1, depth, fallback)
  })

  it('should still give a component in the children of another both halves of its own', () => {
    const out = enhance('<my-thing label="outer"><my-thing label="inner" slot="a"></my-thing></my-thing>', definition, { disableBeautify: true })
    assert.ok(out.endsWith('<my-thing label="inner" slot="a" data-enhanced><template shadowrootmode="open"><div class="wrap"><p>inner</p></div></template><div class="wrap" slot="pewc-fallback"><p>inner</p></div></my-thing></my-thing>'), out)
  })

  for (const mode of ['both', 'shadow', 'light']) {
    it(`should change nothing when run again over what it wrote with nested components in ${mode} mode`, t => {
      t.mock.method(console, 'warn', () => {})
      const files = {
        'def.html': '<template id="outer-thing"><div><inner-thing x="1"></inner-thing><outer-thing></outer-thing></div></template><template id="inner-thing"><b>${x}</b></template>',
        'page.html': '<outer-thing><outer-thing></outer-thing><span slot="s"><inner-thing x="2"></inner-thing></span></outer-thing>'
      }
      const once = preprocess(files, { mode })
      const twice = preprocess({ ...files, 'page.html': once['page.html'] }, { mode })
      assert.deepStrictEqual(twice, {})
    })
  }
})

describe('finding where an invocation ends', () => {
  it('should still enhance the invocations after one that is never closed', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="a"><my-thing label="b"></my-thing>' }, { mode: 'light', disableBeautify: true })
    assert.ok(out['page.html'].includes('<my-thing label="b" data-enhanced><div class="wrap"><p>b</p></div></my-thing>'), out['page.html'])
  })

  it('should not take the closing tag of an element whose name only begins the same way for its own', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="a"><p slot="s"><my-thing-two></my-thing-two></p></my-thing><p>after</p>' }, { mode: 'light', disableBeautify: true })
    assert.strictEqual(out['page.html'], '<my-thing label="a" data-enhanced><div class="wrap"><p>a</p></div><p slot="s"><my-thing-two></my-thing-two></p></my-thing><p>after</p>')
  })

  it('should write out the closing tag of a nested invocation that closes itself, which html would otherwise put everything after it inside', () => {
    const out = enhance('<my-thing label="a"><my-thing label="b" /><p>beside it</p></my-thing><p>after</p>', definition, plain)
    assert.strictEqual(out, '<my-thing label="a" data-enhanced><div class="wrap"><p>a</p></div><my-thing label="b" data-enhanced><div class="wrap"><p>b</p></div></my-thing><p>beside it</p></my-thing><p>after</p>')
  })

  it('should do the same for one in a definition, and say that a browser reading the definition will not', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const definitions = '<template id="outer-thing"><section><inner-thing /><p>beside it</p></section></template><template id="inner-thing"><b>in</b></template>'
    const out = enhance('<outer-thing></outer-thing><outer-thing></outer-thing>', definitions, plain)
    const once = '<outer-thing data-enhanced><section><inner-thing data-enhanced><b>in</b></inner-thing><p>beside it</p></section></outer-thing>'
    assert.strictEqual(out, once + once)
    assert.strictEqual(warn.mock.callCount(), 1)
    assert.match(warn.mock.calls[0].arguments[0], /<outer-thing> holds a <inner-thing \/> that closes itself/)
  })

  it('should take a slash at the end of a value without quotes as part of the value', () => {
    assert.strictEqual(enhance('<my-thing label=/about/>in</my-thing><p>after</p>', definition, plain), '<my-thing label=/about/ data-enhanced><div class="wrap"><p>/about/</p></div>in</my-thing><p>after</p>')
  })

  it('should not take an apostrophe in an unquoted attribute for the start of a value', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': "<my-thing label=hi don't></my-thing>" }, { mode: 'light', disableBeautify: true })
    assert.ok(out['page.html'].includes('<p>hi</p>'), out['page.html'])
  })

  it('should not be thrown off by a character that becomes longer when lower cased', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<p>İstanbul İzmir</p><my-thing label="hi"></my-thing><p>after</p>' }, { mode: 'light', disableBeautify: true })
    assert.strictEqual(out['page.html'], '<p>İstanbul İzmir</p><my-thing label="hi" data-enhanced><div class="wrap"><p>hi</p></div></my-thing><p>after</p>')
  })
})

describe('the children of an invocation', () => {
  // markup that an html parser would alter
  const children = [
    '<svg viewBox="0 0 1 1"><linearGradient id=a></linearGradient></svg>',
    '<table><loop through="rows" val="row"><tr><td>{row}</td></tr></loop></table>',
    '<if a><tr><td>b</td></tr></if>',
    "<p title='a \"quoted\" word' hidden>a &amp; b &copy;</p></b>",
    '<other-thing><span slot="theirs">x</span></other-thing>',
    '<div slot="outer"><span slot="inner">x</span></div>',
    '<other-thing /><p>after it</p>'
  ]
  for (const mode of ['both', 'shadow', 'light']) {
    it(`should be left exactly as they were written in ${mode} mode`, () => {
      for (const child of children) {
        for (const disableBeautify of [true, false]) {
          const out = enhance(`<my-thing label="a">${child}</my-thing>`, definition, { mode, disableBeautify })
          assert.strictEqual(out.split(child).length - 1, 1, out)
          assert.ok(out.trimEnd().endsWith('</my-thing>'), out)
        }
      }
    })
  }
})

describe('the data-enhanced attribute', () => {
  it('should be written bare on the enhanced element without touching the same text inside it', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': '<my-thing label="a"><p data-enhanced="">kept</p></my-thing>' }, { mode: 'shadow', disableBeautify: true })
    assert.ok(out['page.html'].startsWith('<my-thing label="a" data-enhanced>'), out['page.html'])
    assert.ok(out['page.html'].includes('<p data-enhanced="">kept</p>'), out['page.html'])
  })
})

// checks that the examples in USAGE.md match what the preprocessor writes
describe('the examples in the documentation', () => {
  // git can check the file out with \r\n line endings on windows
  const usage = fs.readFileSync(path.join(__dirname, '..', 'USAGE.md'), 'utf8').replace(/\r\n/g, '\n')

  // the example invocation, its <template> and its class, as written in USAGE.md
  const example = (language, start) => usage.slice(usage.indexOf(`\`\`\`${language}\n${start}`) + language.length + 4).split('\n```')[0]
  const invocation = example('html', '<word-count')
  const definition = example('html', '<template id="word-count">')
  const javascript = example('javascript', 'class WordCount')

  // the output shown for a mode, which is the last markup block under its heading
  function documented (mode) {
    const from = usage.indexOf(`#### \`${mode}\``)
    assert.notStrictEqual(from, -1, `USAGE.md has no section for ${mode} mode`)
    let to = usage.indexOf('\n#### ', from + 5)
    if (to === -1) to = usage.indexOf('\n### ', from + 5)
    const blocks = [...usage.slice(from, to).matchAll(/```html\n(<word-count[\s\S]*?)\n```/g)]
    assert.ok(blocks.length, `USAGE.md shows no output for ${mode} mode`)
    return blocks[blocks.length - 1][1]
  }

  for (const mode of ['both', 'light']) {
    it(`should show what ${mode} mode really writes`, () => {
      const out = preprocess({ 'def.html': definition, 'page.html': invocation }, { mode })
      assert.strictEqual(documented(mode), out['page.html'].replace(/\r\n/g, '\n').trim(), `the ${mode} example in USAGE.md is not what the preprocessor writes`)
    })
  }

  it('should be right that shadow mode writes the same as both without the fallback', () => {
    const out = preprocess({ 'def.html': definition, 'page.html': invocation }, { mode: 'shadow' })
    assert.ok(usage.includes('the same output without the `<div slot="pewc-fallback">`'))
    assert.strictEqual(out['page.html'].replace(/\r\n/g, '\n').trim(), documented('both').replace(/\n {2}<div slot="pewc-fallback">[\s\S]*?\n {2}<\/div>/, ''))
  })

  it('should put the control in the page rather than in the component, so that a form can submit it', () => {
    assert.ok(invocation.includes('<textarea slot="field"') && definition.includes('<slot name="field">') && !definition.includes('<textarea'), definition)
  })

  it('should be the component that the sample app has', () => {
    const app = path.join(__dirname, '..', 'sampleApps', 'express')
    const read = file => fs.readFileSync(path.join(app, file), 'utf8').replace(/\r\n/g, '\n')
    assert.ok(squash(read('mvc/views/layouts/main.html')).includes(squash(definition)), 'the definition is not the same in both')
    assert.ok(squash(read('mvc/views/pageWithForm.html')).includes(squash(invocation)), 'the invocation is not the same in both')
    assert.strictEqual(read('browser.js').trim(), javascript.trim())
  })
})

describe('the express sample app', () => {
  // preprocesses the views of the sample app and returns the page holding the invocation
  const samplePage = () => {
    const views = path.join(__dirname, '..', 'sampleApps', 'express', 'mvc', 'views')
    const edited = pewc({ templatesDir: views })
    const page = edited[path.join(views, 'pageWithForm.html')]
    assert.ok(page, 'the sample app page holding the invocation was not edited')
    return page
  }

  it('should build a shadow root for the <word-count> invocation in the sample app', () => {
    const page = squash(samplePage())
    assert.ok(page.includes('<word-count goal="100" data-enhanced><template shadowrootmode="open">'), page)
    assert.ok(page.includes('<slot name="field"></slot><slot name="description"></slot><p>Aim for 100 words.</p>'), page)
    assert.ok(page.includes('<style>'), 'the shadow root was built without the styles of the component')
  })

  it('should carry fallback markup for it as well, held out of the slots of the component', () => {
    const page = squash(samplePage())
    assert.ok(page.includes('</template><div slot="pewc-fallback"><p>Aim for 100 words.</p>'), page)
  })

  it('should have one <textarea>, and nothing for the preprocessor to warn about', t => {
    const warn = t.mock.method(console, 'warn', () => {})
    assert.strictEqual(samplePage().split('<textarea').length - 1, 1)
    assert.strictEqual(warn.mock.callCount(), 0, JSON.stringify(warn.mock.calls.map(call => call.arguments)))
  })

  it('should leave the slotted children of the invocation where they were written', () => {
    const page = squash(samplePage())
    assert.ok(page.includes('</div><textarea slot="field" rows="10" cols="50" name="story" id="story">Once upon a time... </textarea><p slot="description">'), page)
    assert.ok(page.includes('<p slot="description">Type your story in the box above!</p></word-count>'), page)
  })
})
