import { createHash } from 'node:crypto'

const MAX_ARTIFACT_BYTES = 250_000
const ARTIFACT_MARKER = '<!-- APPSDEPOT_SAMPLE_V1 -->'

export class InvalidSampleArtifactError extends Error {}

/** Validate the portable output again at the production publication boundary. */
export function validateSampleArtifact(html: unknown) {
  if (typeof html !== 'string' || Buffer.byteLength(html, 'utf8') > MAX_ARTIFACT_BYTES) {
    throw new InvalidSampleArtifactError('The sample artifact is missing or too large.')
  }
  if (!html.startsWith('<!doctype html><html lang="en"><head>') || !html.endsWith(`</body></html>`)) {
    throw new InvalidSampleArtifactError('The sample artifact is not in the supported AppsDepot format.')
  }
  if (!html.includes(ARTIFACT_MARKER) || !html.includes('AppsDepot sample · Fictional data')) {
    throw new InvalidSampleArtifactError('The sample is missing its AppsDepot safety marker.')
  }
  const scriptStart = html.indexOf('<script>')
  const scriptEnd = html.indexOf('</script>')
  if (scriptStart < 0 || scriptEnd <= scriptStart || html.indexOf('<script', scriptStart + 1) !== -1 || html.indexOf('</script>', scriptEnd + 1) !== -1) {
    throw new InvalidSampleArtifactError('The sample must contain one inline application script.')
  }
  const markup = html.slice(0, scriptStart)
  if (/<\s*\/?\s*(iframe|object|embed|base|link)\b/i.test(markup) || /\son[a-z]+\s*=/i.test(markup) || /javascript\s*:/i.test(html)) {
    throw new InvalidSampleArtifactError('The sample contains unsupported or unsafe markup.')
  }
  if (!html.includes("connect-src 'none'") || !html.includes("form-action 'none'") || !html.includes("object-src 'none'") || !html.includes("script-src-attr 'none'") || !html.includes("navigate-to 'none'")) {
    throw new InvalidSampleArtifactError('The sample is missing required network and embedding restrictions.')
  }
  return {
    html,
    sha256: createHash('sha256').update(html, 'utf8').digest('hex'),
  }
}

export function previewContentSecurityPolicy() {
  return [
    "sandbox allow-scripts allow-forms",
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "script-src-attr 'none'",
    "style-src 'unsafe-inline'",
    "img-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "navigate-to 'none'",
  ].join('; ')
}

export const DEFAULT_PREVIEW_DAYS = 14

export function previewDurationMs() {
  const configured = Number(process.env.WISH_SAMPLE_PREVIEW_DAYS)
  const days = Number.isFinite(configured) && configured >= 1 && configured <= 90
    ? Math.floor(configured)
    : DEFAULT_PREVIEW_DAYS
  return days * 24 * 60 * 60 * 1000
}
