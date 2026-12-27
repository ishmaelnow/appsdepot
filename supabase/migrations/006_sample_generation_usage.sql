-- Record external provider token usage and estimated cost after draft creation.
-- This is source-only until the project owner reviews and applies it.

ALTER TABLE public.wish_sample_events
  DROP CONSTRAINT IF EXISTS wish_sample_events_action_check;
ALTER TABLE public.wish_sample_events
  ADD CONSTRAINT wish_sample_events_action_check CHECK (action IN (
    'created', 'qa_approved', 'published', 'renewed', 'revoked',
    'revision_requested', 'accepted', 'usage_recorded'
  ));

CREATE OR REPLACE FUNCTION public.prevent_wish_sample_artifact_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.wish_id IS DISTINCT FROM OLD.wish_id
    OR NEW.generation_job_id IS DISTINCT FROM OLD.generation_job_id
    OR NEW.generation_instructions IS DISTINCT FROM OLD.generation_instructions
    OR NEW.version_number IS DISTINCT FROM OLD.version_number
    OR NEW.artifact_html IS DISTINCT FROM OLD.artifact_html
    OR NEW.artifact_sha256 IS DISTINCT FROM OLD.artifact_sha256
    OR NEW.provider IS DISTINCT FROM OLD.provider
    OR NEW.model IS DISTINCT FROM OLD.model
    OR NEW.generation_started_at IS DISTINCT FROM OLD.generation_started_at
    OR NEW.generation_completed_at IS DISTINCT FROM OLD.generation_completed_at
    OR NEW.generation_duration_ms IS DISTINCT FROM OLD.generation_duration_ms
    OR NEW.generation_outcome IS DISTINCT FROM OLD.generation_outcome
    OR NEW.instruction_revision IS DISTINCT FROM OLD.instruction_revision
    OR (NEW.usage_metadata IS DISTINCT FROM OLD.usage_metadata AND
      (OLD.usage_metadata IS NOT NULL OR NEW.usage_metadata IS NULL OR
       current_setting('appsdepot.allow_sample_usage_update', true) IS DISTINCT FROM 'on'))
    OR (NEW.estimated_cost IS DISTINCT FROM OLD.estimated_cost AND
      (OLD.estimated_cost IS NOT NULL OR current_setting('appsdepot.allow_sample_usage_update', true) IS DISTINCT FROM 'on'))
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'sample artifact and generation provenance are immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_wish_sample_generation_usage(
  p_sample_id UUID,
  p_usage_metadata JSONB,
  p_estimated_cost NUMERIC,
  p_actor_user_id UUID,
  p_external_processing_authorized BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sample_row public.wish_sample_versions;
  actor_role public.user_role;
BEGIN
  SELECT role INTO actor_role FROM public.profiles WHERE id = p_actor_user_id;
  IF actor_role IS DISTINCT FROM 'admin'::public.user_role THEN
    RAISE EXCEPTION 'admin staff access required' USING ERRCODE = '42501';
  END IF;
  IF p_usage_metadata IS NULL OR jsonb_typeof(p_usage_metadata) <> 'object'
    OR p_external_processing_authorized IS DISTINCT FROM TRUE
    OR p_usage_metadata->>'external_processing_authorized' IS DISTINCT FROM 'true'
    OR (p_usage_metadata ? 'input_tokens' AND jsonb_typeof(p_usage_metadata->'input_tokens') IS DISTINCT FROM 'number')
    OR (p_usage_metadata ? 'output_tokens' AND jsonb_typeof(p_usage_metadata->'output_tokens') IS DISTINCT FROM 'number')
    OR (p_usage_metadata ? 'total_tokens' AND jsonb_typeof(p_usage_metadata->'total_tokens') IS DISTINCT FROM 'number')
    OR (p_usage_metadata ? 'input_tokens' AND (p_usage_metadata->>'input_tokens')::NUMERIC < 0)
    OR (p_usage_metadata ? 'output_tokens' AND (p_usage_metadata->>'output_tokens')::NUMERIC < 0)
    OR (p_usage_metadata ? 'total_tokens' AND (p_usage_metadata->>'total_tokens')::NUMERIC < 0)
    OR (p_estimated_cost IS NOT NULL AND (p_estimated_cost < 0 OR p_estimated_cost > 1000)) THEN
    RAISE EXCEPTION 'invalid generation usage metadata' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO sample_row FROM public.wish_sample_versions WHERE id = p_sample_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'internal sample version not found' USING ERRCODE = 'P0001';
  END IF;
  IF sample_row.status <> 'internal_testing' OR sample_row.provider NOT IN ('openai', 'mistral') THEN
    RAISE EXCEPTION 'internal sample version not found' USING ERRCODE = 'P0001';
  END IF;
  IF sample_row.usage_metadata IS NOT NULL THEN
    IF sample_row.usage_metadata = p_usage_metadata AND sample_row.estimated_cost IS NOT DISTINCT FROM p_estimated_cost THEN
      RETURN jsonb_build_object('id', sample_row.id, 'recorded', true);
    END IF;
    RAISE EXCEPTION 'generation usage is already recorded' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('appsdepot.allow_sample_usage_update', 'on', true);
  UPDATE public.wish_sample_versions
  SET usage_metadata = p_usage_metadata, estimated_cost = p_estimated_cost
  WHERE id = p_sample_id
  RETURNING * INTO sample_row;
  INSERT INTO public.wish_sample_events (wish_id, sample_id, actor_user_id, action, details)
  VALUES (sample_row.wish_id, sample_row.id, p_actor_user_id, 'usage_recorded',
    jsonb_build_object('provider', sample_row.provider, 'external_processing_authorized', p_external_processing_authorized,
      'usage_metadata', p_usage_metadata, 'estimated_cost', p_estimated_cost));
  RETURN jsonb_build_object('id', sample_row.id, 'recorded', true);
END;
$$;

REVOKE ALL ON FUNCTION public.record_wish_sample_generation_usage(UUID, JSONB, NUMERIC, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_wish_sample_generation_usage(UUID, JSONB, NUMERIC, UUID, BOOLEAN) TO service_role;
