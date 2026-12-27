import test from 'node:test'
import assert from 'node:assert/strict'
import { sendEmailSafely } from '../netlify/functions/_email.ts'

test('reports a successful Resend acceptance', async () => {
  const accepted = await sendEmailSafely('test notification', async () => ({
    data: { id: 'email-123' },
    error: null,
  }))
  assert.equal(accepted, true)
})

test('reports Resend API errors even when the request resolves', async () => {
  const accepted = await sendEmailSafely('test notification', async () => ({
    data: null,
    error: { message: 'Invalid sender' },
  }))
  assert.equal(accepted, false)
})

test('reports transport failures without throwing after intake was saved', async () => {
  const accepted = await sendEmailSafely('test notification', async () => {
    throw new Error('connection failed')
  })
  assert.equal(accepted, false)
})
