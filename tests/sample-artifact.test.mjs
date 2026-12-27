import test from 'node:test'
import assert from 'node:assert/strict'
import { assembleSample } from '../local/sample-core.mjs'
import { DEFAULT_PREVIEW_DAYS, previewContentSecurityPolicy, previewDurationMs, validateSampleArtifact } from '../netlify/functions/_sample-artifact.ts'

const generated = {
  html: '<button id="go">Go</button><p id="status">Ready</p>',
  css: 'body { font-family: system-ui }',
  javascript: "document.querySelector('#go').addEventListener('click',()=>document.querySelector('#status').textContent='Done')",
}

test('portable sample validation recomputes its integrity hash and preserves the restricted runtime', () => {
  const artifact = assembleSample(generated, 'Booking')
  const validated = validateSampleArtifact(artifact)
  assert.equal(validated.html, artifact)
  assert.match(validated.sha256, /^[a-f0-9]{64}$/)
  assert.match(artifact, /APPSDEPOT_SAMPLE_V1/)
  assert.match(previewContentSecurityPolicy(), /sandbox allow-scripts allow-forms/)
  assert.doesNotMatch(previewContentSecurityPolicy(), /allow-same-origin/)
  assert.equal(DEFAULT_PREVIEW_DAYS, 14)
})

test('publication validator rejects malformed, oversized, external-frame and inline-handler artifacts', () => {
  const artifact = assembleSample(generated, 'Booking')
  assert.throws(() => validateSampleArtifact('not an AppsDepot artifact'), /supported AppsDepot format/)
  assert.throws(() => validateSampleArtifact(artifact.replace('APPSDEPOT_SAMPLE_V1', 'OTHER')), /safety marker/)
  assert.throws(() => validateSampleArtifact(artifact.replace('<button id="go">', '<iframe src="https://example.test"></iframe><button id="go">')), /unsupported or unsafe markup/)
  assert.throws(() => validateSampleArtifact(artifact.replace('<button id="go">', '<button onclick="go()" id="go">')), /unsupported or unsafe markup/)
  assert.throws(() => validateSampleArtifact(artifact + ' '.repeat(250_001)), /missing or too large/)
})

test('preview duration defaults to fourteen days and accepts a bounded configuration', () => {
  const original = process.env.WISH_SAMPLE_PREVIEW_DAYS
  try {
    delete process.env.WISH_SAMPLE_PREVIEW_DAYS
    assert.equal(previewDurationMs(), 14 * 24 * 60 * 60 * 1000)
    process.env.WISH_SAMPLE_PREVIEW_DAYS = '7'
    assert.equal(previewDurationMs(), 7 * 24 * 60 * 60 * 1000)
    process.env.WISH_SAMPLE_PREVIEW_DAYS = '180'
    assert.equal(previewDurationMs(), 14 * 24 * 60 * 60 * 1000)
  } finally {
    if (original === undefined) delete process.env.WISH_SAMPLE_PREVIEW_DAYS
    else process.env.WISH_SAMPLE_PREVIEW_DAYS = original
  }
})
