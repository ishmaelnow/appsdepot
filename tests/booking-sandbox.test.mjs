import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const html = await readFile(new URL('./fixtures/booking/index.html', import.meta.url), 'utf8')

test('booking fixture requires all selections and dates', () => {
  for (const id of ['stylist', 'date', 'time', 'service']) {
    const field = html.match(new RegExp(`<(?:select|input)\\b[^>]*\\bid="${id}"[^>]*>`))?.[0]
    assert.ok(field, `${id} field exists`)
    assert.match(field, /\brequired\b/, `${id} is required`)
  }
})

test('booking fixture confirms the selected stylist, appointment, service price, and resets for another booking', () => {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script, 'booking fixture has its interaction script')

  const listeners = new Map()
  const hidden = new Set(['hidden'])
  const elements = new Map()
  const element = id => {
    if (elements.has(id)) return elements.get(id)
    let textContent = ''
    const result = {
      value: '',
      style: { display: '' },
      addEventListener: (type, callback) => listeners.set(`${id}:${type}`, callback),
      click: () => listeners.get(`${id}:click`)?.({ preventDefault() {} }),
      classList: {
        add: className => hidden.add(className),
        remove: className => hidden.delete(className),
        contains: className => hidden.has(className),
      },
    }
    Object.defineProperty(result, 'textContent', {
      get: () => textContent,
      set: value => { textContent = String(value) },
    })
    if (id === 'bookingForm') {
      result.reset = () => {
        for (const field of ['stylist', 'date', 'time', 'service']) element(field).value = ''
      }
    }
    if (id === 'stylist') {
      Object.defineProperty(result, 'selectedOptions', {
        get: () => [{ textContent: result.value === 'sarah' ? 'Sarah (Stylist)' : 'Alex (Barber)' }],
      })
    }
    elements.set(id, result)
    return result
  }
  const document = { getElementById: element }
  vm.runInNewContext(script, { document })

  element('stylist').value = 'sarah'
  element('date').value = '2026-12-26'
  element('time').value = '22:00'
  element('service').value = 'cut'
  let prevented = false
  listeners.get('bookingForm:submit')({ preventDefault: () => { prevented = true } })

  assert.equal(prevented, true)
  assert.equal(element('bookingForm').style.display, 'none')
  assert.equal(element('confirmation').classList.contains('hidden'), false)
  assert.equal(element('conf-stylist').textContent, 'Sarah (Stylist)')
  assert.equal(element('conf-date').textContent, '2026-12-26')
  assert.equal(element('conf-time').textContent, '22:00')
  assert.equal(element('conf-price').textContent, '35')

  element('resetBtn').click()
  assert.equal(element('bookingForm').style.display, '')
  assert.equal(element('confirmation').classList.contains('hidden'), true)
  for (const id of ['stylist', 'date', 'time', 'service']) assert.equal(element(id).value, '')
})
