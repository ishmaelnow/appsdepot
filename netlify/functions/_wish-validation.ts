export function isValidWishBody(value: unknown): value is {
  title: string
  description: string
  name: string
  email: string
  features: string[]
  categoryName?: string
  targetUsers?: string
  inspiration?: string
  budgetRange?: string
  timeline?: string
  company?: string
} {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const body = value as Record<string, unknown>
  for (const field of ['title', 'description', 'name']) {
    if (typeof body[field] !== 'string' || !body[field].trim()) return false
  }
  if (typeof body.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return false
  if (!Array.isArray(body.features) || !body.features.every(feature => typeof feature === 'string')) return false
  return ['categoryName', 'targetUsers', 'inspiration', 'budgetRange', 'timeline', 'company']
    .every(field => body[field] === undefined || typeof body[field] === 'string')
}
