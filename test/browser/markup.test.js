// loads markup that the sample app does not have in a browser, and checks what is shown
/* eslint-disable no-template-curly-in-string */ // ${templateLiteral} in a string is the syntax of a definition
const { test, expect } = require('@playwright/test')
const fs = require('fs')
const os = require('os')
const path = require('path')
const pewc = require('../../progressively-enhance-web-components')

// preprocesses some markup and opens it as a page along with its definitions
//
// `builds: false` renames the shadowrootmode attribute, so that the page is parsed as it would be in a browser that does not build declarative shadow roots
async function open (page, definitions, markup, { builds = true, ...params } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pewc-browser-'))
  try {
    fs.writeFileSync(path.join(dir, 'definitions.html'), definitions)
    fs.writeFileSync(path.join(dir, 'page.html'), markup)
    const enhanced = pewc({ templatesDir: dir, ...params })[path.join(dir, 'page.html')]
    const body = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>t</title><style>* { font: 16px monospace }</style></head><body>${builds ? enhanced : enhanced.replaceAll('shadowrootmode', 'data-ignored')}${definitions}</body></html>`
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body }))
    await page.goto('/')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// the ways a page can be rendered before a component's javascript runs
const ways = [
  { mode: 'both', builds: true },
  { mode: 'both', builds: false },
  { mode: 'light', builds: true },
  { mode: 'shadow', builds: true }
]
const describeWay = ({ mode, builds }) => `in ${mode} mode${builds ? '' : ' where shadow roots are not built'}`

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'with javascript' : 'without javascript', () => {
    test.use({ javaScriptEnabled })

    for (const way of ways) {
      // the parser closes a <p> when it meets a <div>
      test(`should show a block component used in a paragraph once, and in its place, ${describeWay(way)}`, async ({ page }) => {
        await open(page, '<template id="x-stock"><div>${n} left</div></template>', '<p>hurry, <x-stock n="5"></x-stock> <b>today</b></p>', way)
        await expect(page.getByText('5 left', { exact: true }).filter({ visible: true })).toHaveCount(1)
        const order = await page.evaluate(() => {
          const top = el => el.getBoundingClientRect().top
          const paragraph = document.querySelector('p')
          return { host: paragraph.contains(document.querySelector('x-stock')), rest: paragraph.contains(document.querySelector('b')), after: top(document.querySelector('b')) > top(paragraph) }
        })
        expect(order, 'the paragraph was closed early').toEqual({ host: true, rest: true, after: true })
      })

      test(`should show what is given to a default slot, ${describeWay(way)}`, async ({ page }) => {
        await open(page, '<template id="x-note"><b>note:</b> <slot>nothing</slot></template>', '<div><x-note>remember the milk</x-note></div><div><x-note></x-note></div>', way)
        const seen = await page.evaluate(() => {
          // the visible text of a node, including shadow roots and slotted content
          const read = node => {
            if (node.nodeType === 3) { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().width ? node.data : '' }
            if (node.nodeName === 'SLOT' && node.assignedNodes().length) return node.assignedNodes().map(read).join('')
            return [...(node.shadowRoot || node).childNodes].map(read).join('')
          }
          return [...document.querySelectorAll('div')].map(div => read(div).replace(/\s+/g, ' ').trim())
        })
        expect(seen).toEqual(['note: remember the milk', 'note: nothing'])
      })

      test(`should add no space beside or inside a component used in a sentence, ${describeWay(way)}`, async ({ page }) => {
        const width = async disableBeautify => {
          await page.unrouteAll()
          await open(page, '<template id="x-term"><i>${t}</i><slot></slot></template>', '<p><span id="measured">(<x-term t="a">bc</x-term>)<x-term t="d"></x-term>.</span></p>', { ...way, disableBeautify })
          return page.locator('#measured').evaluate(el => el.getBoundingClientRect().width)
        }
        expect(Math.abs(await width(false) - await width(true))).toBeLessThan(0.5)
      })
    }
  })
}

// in light mode the fallback is still in the element when its class builds a shadow root
test('should not project the fallback of light mode into the component once it upgrades', async ({ page }) => {
  await open(page, '<template id="x-note"><b>note</b><slot></slot></template>', '<x-note>milk</x-note>', { mode: 'light' })
  await expect(page.getByText('note', { exact: true }).filter({ visible: true })).toHaveCount(1)
  await page.evaluate(() => window.customElements.define('x-note', class extends window.HTMLElement {
    connectedCallback () {
      this.attachShadow({ mode: 'open' }).append(document.getElementById('x-note').content.cloneNode(true))
    }
  }))
  await expect(page.getByText('note', { exact: true }).filter({ visible: true })).toHaveCount(1)
})
