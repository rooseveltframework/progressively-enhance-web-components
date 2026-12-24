// loads the sample app in a browser and checks what jsdom cannot: shadow roots built by the parser, slots, what is rendered, and the component's class
const { test, expect } = require('@playwright/test')

const PAGE = '/pageWithForm'

// whether an element is rendered. a child that is not assigned to a slot has no box
const rendered = async (locator) => (await locator.evaluate(el => {
  const box = el.getBoundingClientRect()
  return box.width > 0 || box.height > 0
}))

// presses the first button of the form and returns the data the browser sends
const submit = async (page) => {
  const [request] = await Promise.all([
    page.waitForRequest(request => request.method() === 'POST'),
    page.locator('button[name="button1"]').click()
  ])
  return Object.fromEntries(new URLSearchParams(request.postData()))
}

test.describe('with javascript, as the component upgrades', () => {
  test('should upgrade the element the parser already gave a shadow root, without an error', async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto(PAGE)

    const upgraded = await page.locator('word-count').evaluate(el => el.constructor.name !== 'HTMLElement' && !!el.shadowRoot)
    expect(upgraded, 'the component did not upgrade').toBe(true)
    // a second declarative shadow root on an element would be reported as an error
    expect(errors, 'the page reported errors').toEqual([])
  })

  // marks a node in the shadow root before the component is defined, and checks that the mark survives the upgrade. attachShadow would empty the shadow root
  test('should keep the shadow dom the server rendered rather than building it again', async ({ page }) => {
    await page.route('**/bundle.js', route => route.abort())
    await page.goto(PAGE)

    const stamped = await page.locator('word-count').evaluate(el => {
      if (!el.shadowRoot) return false
      el.shadowRoot.querySelector('span.word-count').dataset.fromTheServer = 'yes'
      return true
    })
    expect(stamped, 'the parser did not build a shadow root to mark').toBe(true)

    // load the component's script, which upgrades the element already on the page
    await page.unroute('**/bundle.js')
    await page.addScriptTag({ url: '/bundle.js' })
    await page.locator('word-count').evaluate(el => window.customElements.whenDefined('word-count'))

    const survived = await page.locator('word-count').evaluate(el => el.shadowRoot.querySelector('span.word-count')?.dataset.fromTheServer === 'yes')
    expect(survived, 'the class replaced the shadow dom the server rendered').toBe(true)
  })

  test('should mark the element it enhanced', async ({ page }) => {
    await page.goto(PAGE)
    await expect(page.locator('word-count')).toHaveAttribute('data-enhanced', '')
  })

  test('should keep the styles of the component inside its shadow root', async ({ page }) => {
    await page.goto(PAGE)
    const position = await page.locator('word-count').evaluate(el => window.getComputedStyle(el.shadowRoot.querySelector('div')).position)
    expect(position).toBe('relative')

    // the same rule should not apply to a <div> outside the shadow root
    const leaked = await page.evaluate(() => {
      const div = document.createElement('div')
      document.body.append(div)
      return window.getComputedStyle(div).position
    })
    expect(leaked, 'the styles of the component leaked into the page').toBe('static')
  })

  test('should style the textarea it is given from inside its shadow root', async ({ page }) => {
    await page.goto(PAGE)
    expect(await page.locator('#story').evaluate(el => window.getComputedStyle(el).marginTop)).toBe('35px')
  })

  test('should count the words the server rendered into the textarea', async ({ page }) => {
    await page.goto(PAGE)
    const count = await page.locator('word-count').evaluate(el => el.shadowRoot.querySelector('span.word-count').textContent)
    expect(count).toBe('Words: 4')
  })

  test('should count again as the user types', async ({ page }) => {
    await page.goto(PAGE)
    await page.locator('#story').fill('one two three')
    const count = await page.locator('word-count').evaluate(el => el.shadowRoot.querySelector('span.word-count').textContent)
    expect(count).toBe('Words: 3')
  })

  test('should submit what the user types', async ({ page }) => {
    await page.goto(PAGE)
    await page.locator('#story').fill('what the user typed')
    expect(await submit(page)).toEqual({ your_name: '', story: 'what the user typed', button1: '' })
  })

  test('should let the label in the page focus the textarea', async ({ page }) => {
    await page.goto(PAGE)
    await page.getByText('Tell me a story:').click()
    await expect(page.locator('#story')).toBeFocused()
  })

  test('should project the slotted content the page wrote, and render it once', async ({ page }) => {
    await page.goto(PAGE)
    for (const name of ['field', 'description']) {
      const slotted = page.locator(`word-count > [slot="${name}"]`)
      expect(await slotted.evaluate(el => el.assignedSlot?.name)).toBe(name)
      expect(await rendered(slotted), `what was given to the ${name} slot was not rendered`).toBe(true)
    }
    await expect(page.getByText('Type your story in the box above!')).toHaveCount(1)
  })

  test('should leave the fallback markup unrendered where the shadow root was built', async ({ page }) => {
    await page.goto(PAGE)
    const fallback = page.locator('word-count > [slot="pewc-fallback"]')
    await expect(fallback).toHaveCount(1)
    expect(await fallback.evaluate(el => el.assignedSlot), 'the fallback was assigned to a slot').toBe(null)
    expect(await rendered(fallback), 'the fallback was rendered beside the component').toBe(false)
  })

  // playwright also searches shadow roots, so this finds both copies
  test('should show the markup of the component once, not the shadow copy and the fallback copy', async ({ page }) => {
    await page.goto(PAGE)
    const copies = page.locator('word-count').getByText('Aim for 100 words.')
    await expect(copies).toHaveCount(2)
    await expect(copies.filter({ visible: true })).toHaveCount(1)
  })

  test('should build a shadow root of its own for a component created in javascript', async ({ page }) => {
    await page.goto(PAGE)
    const made = await page.evaluate(() => {
      const el = document.createElement('word-count')
      el.setAttribute('goal', '<b>5</b>')
      const textarea = document.createElement('textarea')
      textarea.slot = 'field'
      textarea.value = 'a brand new story here'
      el.append(textarea)
      document.body.append(el)
      return {
        text: el.shadowRoot.querySelector('p').textContent, // the value is written as text
        leftoverLiterals: el.shadowRoot.innerHTML.includes('${'),
        assigned: textarea.assignedSlot?.name,
        count: el.shadowRoot.querySelector('span.word-count').textContent
      }
    })
    expect(made).toEqual({ text: 'Aim for <b>5</b> words.', leftoverLiterals: false, assigned: 'field', count: 'Words: 5' })
  })
})

test.describe('without javascript', () => {
  test.use({ javaScriptEnabled: false })

  // the parser builds the shadow root, so it does not need javascript
  test('should still render the component from its shadow root', async ({ page }) => {
    await page.goto(PAGE)
    await expect(page.locator('word-count').getByText('Aim for 100 words.').filter({ visible: true })).toHaveCount(1)
    await expect(page.locator('#story')).toHaveValue('Once upon a time... ')
    const position = await page.locator('word-count').evaluate(el => window.getComputedStyle(el.shadowRoot.querySelector('div')).position)
    expect(position, 'the styles of the component were not applied').toBe('relative')
  })

  test('should still show the slotted content the page wrote', async ({ page }) => {
    await page.goto(PAGE)
    await expect(page.locator('#story')).toBeVisible()
    await expect(page.getByText('Type your story in the box above!')).toBeVisible()
  })

  test('should keep the fallback markup inert, the shadow root having been built', async ({ page }) => {
    await page.goto(PAGE)
    const fallback = page.locator('word-count > [slot="pewc-fallback"]')
    expect(await rendered(fallback), 'the fallback rendered beside the shadow root').toBe(false)
  })

  test('should leave the word counter empty, that being the part javascript is there for', async ({ page }) => {
    await page.goto(PAGE)
    const count = await page.locator('word-count').evaluate(el => el.shadowRoot.querySelector('span.word-count').textContent)
    expect(count).toBe('')
  })

  test('should submit what the user types', async ({ page }) => {
    await page.goto(PAGE)
    await page.locator('#story').fill('typed without javascript')
    expect(await submit(page)).toEqual({ your_name: '', story: 'typed without javascript', button1: '' })
    await expect(page.locator('word-count')).toHaveCount(1)
  })
})

// every browser playwright supports builds declarative shadow roots, so this parses the page with innerHTML, which does not
test.describe('in a browser that does not build declarative shadow roots', () => {
  const parseWithoutShadowRoots = async (page) => {
    // block the component's script, because an element that is defined would build its own shadow root
    await page.route('**/bundle.js', route => route.abort())
    await page.goto(PAGE)
    return page.evaluate(async (url) => {
      const raw = await fetch(url).then(response => response.text())
      const holder = document.createElement('div')
      holder.innerHTML = raw.slice(raw.indexOf('<word-count'), raw.indexOf('</word-count>') + '</word-count>'.length)
      document.body.append(holder)
      const host = holder.querySelector('word-count')
      const box = el => { const rect = el.getBoundingClientRect(); return rect.width > 0 || rect.height > 0 }
      return {
        builtAShadowRoot: !!host.shadowRoot,
        templateRendered: box(host.querySelector('template')),
        fallbackRendered: box(host.querySelector('[slot="pewc-fallback"]')),
        fallbackText: host.querySelector('[slot="pewc-fallback"]').innerText.trim(),
        slottedRendered: box(host.querySelector('[slot="description"]')),
        textareas: [...host.querySelectorAll('textarea')].map(el => [box(el), el.value])
      }
    }, PAGE)
  }

  test('should render the fallback markup, filled in, and nothing twice', async ({ page }) => {
    expect(await parseWithoutShadowRoots(page)).toEqual({
      builtAShadowRoot: false,
      templateRendered: false,
      fallbackRendered: true,
      fallbackText: 'Aim for 100 words.',
      slottedRendered: true,
      textareas: [[true, 'Once upon a time... ']]
    })
  })
})
