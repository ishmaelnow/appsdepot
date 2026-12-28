import type { Handler } from '@netlify/functions'
import { requireStaffUser, StaffAuthorizationError } from './_staff-auth.ts'
import { createServiceRoleSupabase } from './_supabase.ts'
import { InvalidSampleArtifactError, validateSampleArtifact } from './_sample-artifact.ts'

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const handler: Handler = async event => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }

  let staffUserId: string
  try {
    staffUserId = await requireStaffUser(event.headers.authorization ?? event.headers.Authorization)
  } catch (error) {
    if (error instanceof StaffAuthorizationError) return { statusCode: error.statusCode, headers, body: JSON.stringify({ error: error.message }) }
    console.error('Sample upload authorization failed:', error)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Staff authorization is unavailable' }) }
  }

  let body: Record<string, unknown>
  try {
    if (!event.body || event.body.length > 350_000) throw new Error('invalid')
    const parsed: unknown = JSON.parse(event.body)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid')
    body = parsed as Record<string, unknown>
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid sample version request' }) }
  }

  const wishId = typeof body.wishId === 'string' ? body.wishId : ''
  const generationJobId = typeof body.jobId === 'string' ? body.jobId : ''
  const generationInstructions = typeof body.generationInstructions === 'string' ? body.generationInstructions.trim() : ''
  const provider = typeof body.provider === 'string' ? body.provider.trim() : ''
  const externalProvider = provider === 'openai' || provider === 'mistral'
  const externalTransmissionAuthorized = body.externalTransmissionAuthorized === true
  const model = typeof body.model === 'string' ? body.model.trim().slice(0, 120) : ''
  const durationMs = Number.isInteger(body.durationMs) && Number(body.durationMs) >= 0 ? Number(body.durationMs) : null
  const usage = body.usage && typeof body.usage === 'object' && !Array.isArray(body.usage)
    ? body.usage as Record<string, unknown>
    : null
  const inputTokens = usage && Number.isInteger(usage.input_tokens) && Number(usage.input_tokens) >= 0 ? Number(usage.input_tokens) : null
  const outputTokens = usage && Number.isInteger(usage.output_tokens) && Number(usage.output_tokens) >= 0 ? Number(usage.output_tokens) : null
  const totalTokens = usage && Number.isInteger(usage.total_tokens) && Number(usage.total_tokens) >= 0 ? Number(usage.total_tokens) : null
  const estimatedCostUsd = typeof body.estimatedCostUsd === 'number' && Number.isFinite(body.estimatedCostUsd) && body.estimatedCostUsd >= 0 && body.estimatedCostUsd <= 1000
    ? body.estimatedCostUsd
    : null
  const instructionRevision = Number.isInteger(body.instructionRevision) && Number(body.instructionRevision) > 0 ? Number(body.instructionRevision) : 1
  const startedAt = typeof body.startedAt === 'string' && Number.isFinite(Date.parse(body.startedAt)) ? new Date(body.startedAt).toISOString() : null
  const completedAt = typeof body.completedAt === 'string' && Number.isFinite(Date.parse(body.completedAt)) ? new Date(body.completedAt).toISOString() : null
  if (!uuid.test(wishId) || !uuid.test(generationJobId) || !generationInstructions || generationInstructions.length > 4000 || !model || !['ollama', 'openai', 'mistral', 'manual'].includes(provider) || (externalProvider && !externalTransmissionAuthorized) || body.outcome !== 'ready' || !startedAt || !completedAt || Date.parse(startedAt) > Date.parse(completedAt)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Valid wish, supported provider, model, and ready generation outcome are required' }) }
  }

  let artifact: ReturnType<typeof validateSampleArtifact>
  try { artifact = validateSampleArtifact(body.html) }
  catch (error) {
    const message = error instanceof InvalidSampleArtifactError ? error.message : 'Artifact validation failed.'
    return { statusCode: 400, headers, body: JSON.stringify({ error: message }) }
  }

  const supabase = createServiceRoleSupabase()
  if (!supabase) return { statusCode: 503, headers, body: JSON.stringify({ error: 'Private sample storage is not configured' }) }

  const { data: wish, error: wishError } = await supabase
    .from('app_wishes')
    .select('id, customer_user_id')
    .eq('id', wishId)
    .maybeSingle()
  if (wishError) {
    console.error('Sample wish lookup failed:', wishError.message)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Wish ownership could not be checked' }) }
  }
  if (!wish) return { statusCode: 404, headers, body: JSON.stringify({ error: 'Wish not found' }) }
  if (!wish.customer_user_id) return { statusCode: 409, headers, body: JSON.stringify({ error: 'Link this wish to its verified customer account before preparing a private sample' }) }

  const { data: sample, error } = await supabase.rpc('create_wish_sample_version', {
    p_wish_id: wishId,
    p_generation_job_id: generationJobId,
    p_generation_instructions: generationInstructions,
    p_artifact_html: artifact.html,
    p_artifact_sha256: artifact.sha256,
    p_provider: provider,
    p_model: model,
    p_generation_started_at: startedAt,
    p_generation_completed_at: completedAt,
    p_generation_duration_ms: durationMs,
    p_generation_outcome: 'ready',
    p_instruction_revision: instructionRevision,
    p_actor_user_id: staffUserId,
  })
  if (error || !sample) {
    if (error?.code === 'P0001') return { statusCode: 409, headers, body: JSON.stringify({ error: 'This wish is not linked to a customer account' }) }
    console.error('Private sample draft insert failed:', error?.message)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Internal sample version could not be saved; confirm migration 005 is applied' }) }
  }

  if (sample.id && externalProvider) {
    const { error: usageError } = await supabase.rpc('record_wish_sample_generation_usage', {
      p_sample_id: sample.id,
      p_usage_metadata: {
        external_processing_authorized: externalTransmissionAuthorized,
        ...(inputTokens !== null && outputTokens !== null && totalTokens !== null
          ? { input_tokens: inputTokens, output_tokens: outputTokens, total_tokens: totalTokens }
          : {}),
      },
      p_estimated_cost: estimatedCostUsd,
      p_actor_user_id: staffUserId,
      p_external_processing_authorized: externalTransmissionAuthorized,
    })
    if (usageError) {
      console.error('Sample usage metadata save failed:', usageError.message)
      return { statusCode: 503, headers, body: JSON.stringify({ error: 'Sample was saved for internal QA, but usage metadata could not be recorded; confirm migration 006 is applied' }) }
    }
  }

  return { statusCode: 201, headers, body: JSON.stringify({ sample }) }
}
