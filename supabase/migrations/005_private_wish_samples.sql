-- Private, versioned prototype artifacts for staff-managed app wishes.
-- This migration is source-only until the project owner applies it.

CREATE TABLE IF NOT EXISTS public.wish_sample_versions (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wish_id                  UUID NOT NULL REFERENCES public.app_wishes(id) ON DELETE CASCADE,
  generation_job_id        UUID NOT NULL,
  generation_instructions  TEXT NOT NULL CHECK (char_length(generation_instructions) BETWEEN 1 AND 4000),
  version_number           INTEGER NOT NULL CHECK (version_number > 0),
  artifact_html            TEXT NOT NULL,
  artifact_sha256          TEXT NOT NULL CHECK (artifact_sha256 ~ '^[a-f0-9]{64}$'),
  provider                 TEXT NOT NULL,
  model                    TEXT NOT NULL,
  generation_started_at    TIMESTAMPTZ,
  generation_completed_at  TIMESTAMPTZ NOT NULL,
  generation_duration_ms   INTEGER CHECK (generation_duration_ms IS NULL OR generation_duration_ms >= 0),
  generation_outcome       TEXT NOT NULL CHECK (generation_outcome = 'ready'),
  instruction_revision     INTEGER NOT NULL DEFAULT 1 CHECK (instruction_revision > 0),
  usage_metadata           JSONB,
  estimated_cost            NUMERIC(12, 6),
  status                   TEXT NOT NULL DEFAULT 'internal_testing'
    CHECK (status IN ('internal_testing', 'approved', 'published', 'superseded', 'revoked')),
  created_by               UUID NOT NULL REFERENCES auth.users(id),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by              UUID REFERENCES auth.users(id),
  approved_at              TIMESTAMPTZ,
  published_by             UUID REFERENCES auth.users(id),
  published_at             TIMESTAMPTZ,
  expires_at               TIMESTAMPTZ,
  revoked_by               UUID REFERENCES auth.users(id),
  revoked_at               TIMESTAMPTZ,
  UNIQUE (wish_id, version_number),
  UNIQUE (wish_id, generation_job_id),
  CHECK ((status <> 'approved') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK ((status <> 'published') OR (approved_at IS NOT NULL AND published_by IS NOT NULL AND published_at IS NOT NULL AND expires_at IS NOT NULL)),
  CHECK ((status <> 'revoked') OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_wish_sample_versions_wish_created
  ON public.wish_sample_versions (wish_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wish_sample_versions_client_lookup
  ON public.wish_sample_versions (wish_id, expires_at DESC)
  WHERE status = 'published';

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
    OR NEW.usage_metadata IS DISTINCT FROM OLD.usage_metadata
    OR NEW.estimated_cost IS DISTINCT FROM OLD.estimated_cost
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'sample artifact and generation provenance are immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_wish_sample_artifact ON public.wish_sample_versions;
CREATE TRIGGER protect_wish_sample_artifact
  BEFORE UPDATE ON public.wish_sample_versions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_wish_sample_artifact_mutation();

ALTER TABLE public.wish_sample_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wish_sample_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.wish_sample_versions TO service_role;

CREATE TABLE IF NOT EXISTS public.wish_sample_events (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wish_id        UUID NOT NULL REFERENCES public.app_wishes(id) ON DELETE CASCADE,
  sample_id      UUID REFERENCES public.wish_sample_versions(id) ON DELETE SET NULL,
  actor_user_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action         TEXT NOT NULL CHECK (action IN (
    'created', 'qa_approved', 'published', 'renewed', 'revoked',
    'revision_requested', 'accepted'
  )),
  details        JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wish_sample_events_wish_created
  ON public.wish_sample_events (wish_id, created_at DESC);

ALTER TABLE public.wish_sample_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wish_sample_events FROM PUBLIC, anon, authenticated;

-- Lifecycle transitions and audit writes happen atomically in Postgres.
CREATE OR REPLACE FUNCTION public.create_wish_sample_version(
  p_wish_id UUID,
  p_generation_job_id UUID,
  p_generation_instructions TEXT,
  p_artifact_html TEXT,
  p_artifact_sha256 TEXT,
  p_provider TEXT,
  p_model TEXT,
  p_generation_started_at TIMESTAMPTZ,
  p_generation_completed_at TIMESTAMPTZ,
  p_generation_duration_ms INTEGER,
  p_generation_outcome TEXT,
  p_instruction_revision INTEGER,
  p_actor_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  wish_row public.app_wishes;
  sample_row public.wish_sample_versions;
  existing_sample public.wish_sample_versions;
  next_version INTEGER;
BEGIN
  SELECT * INTO wish_row FROM public.app_wishes WHERE id = p_wish_id FOR UPDATE;
  IF NOT FOUND OR wish_row.customer_user_id IS NULL THEN
    RAISE EXCEPTION 'wish is missing or has no linked customer' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO existing_sample
  FROM public.wish_sample_versions
  WHERE wish_id = p_wish_id AND generation_job_id = p_generation_job_id;
  IF FOUND THEN
    IF existing_sample.artifact_sha256 <> p_artifact_sha256
      OR existing_sample.generation_instructions <> p_generation_instructions
      OR existing_sample.model <> p_model
      OR existing_sample.instruction_revision <> p_instruction_revision THEN
      RAISE EXCEPTION 'generation job already produced a different artifact' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object(
      'id', existing_sample.id,
      'wish_id', existing_sample.wish_id,
      'version_number', existing_sample.version_number,
      'provider', existing_sample.provider,
      'model', existing_sample.model,
      'generation_started_at', existing_sample.generation_started_at,
      'generation_completed_at', existing_sample.generation_completed_at,
      'generation_duration_ms', existing_sample.generation_duration_ms,
      'instruction_revision', existing_sample.instruction_revision,
      'status', existing_sample.status,
      'created_at', existing_sample.created_at
    );
  END IF;
  SELECT COALESCE(MAX(version_number), 0) + 1 INTO next_version
  FROM public.wish_sample_versions WHERE wish_id = p_wish_id;
  INSERT INTO public.wish_sample_versions (
    wish_id, generation_job_id, generation_instructions, version_number,
    artifact_html, artifact_sha256, provider, model, generation_started_at,
    generation_completed_at, generation_duration_ms,
    generation_outcome, instruction_revision, status, created_by
  ) VALUES (
    p_wish_id, p_generation_job_id, p_generation_instructions, next_version,
    p_artifact_html, p_artifact_sha256, p_provider, p_model,
    p_generation_started_at, p_generation_completed_at, p_generation_duration_ms,
    p_generation_outcome, p_instruction_revision, 'internal_testing', p_actor_user_id
  ) RETURNING * INTO sample_row;
  INSERT INTO public.wish_sample_events (wish_id, sample_id, actor_user_id, action, details)
  VALUES (p_wish_id, sample_row.id, p_actor_user_id, 'created', jsonb_build_object(
    'version', next_version, 'provider', p_provider, 'model', p_model,
    'duration_ms', p_generation_duration_ms, 'sha256', p_artifact_sha256
  ));
  RETURN jsonb_build_object(
    'id', sample_row.id,
    'wish_id', sample_row.wish_id,
    'version_number', sample_row.version_number,
    'provider', sample_row.provider,
    'model', sample_row.model,
    'generation_started_at', sample_row.generation_started_at,
    'generation_completed_at', sample_row.generation_completed_at,
    'generation_duration_ms', sample_row.generation_duration_ms,
    'instruction_revision', sample_row.instruction_revision,
    'status', sample_row.status,
    'created_at', sample_row.created_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_wish_sample(p_sample_id UUID, p_actor_user_id UUID)
RETURNS public.wish_sample_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sample_row public.wish_sample_versions;
BEGIN
  UPDATE public.wish_sample_versions
  SET status = 'approved', approved_by = p_actor_user_id, approved_at = NOW()
  WHERE id = p_sample_id AND status = 'internal_testing'
  RETURNING * INTO sample_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sample is not awaiting QA approval' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.wish_sample_events (wish_id, sample_id, actor_user_id, action, details)
  VALUES (sample_row.wish_id, sample_row.id, p_actor_user_id, 'qa_approved', jsonb_build_object('version', sample_row.version_number));
  RETURN sample_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_wish_sample(p_sample_id UUID, p_actor_user_id UUID, p_expires_at TIMESTAMPTZ)
RETURNS public.wish_sample_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sample_row public.wish_sample_versions;
BEGIN
  SELECT version.* INTO sample_row
  FROM public.wish_sample_versions AS version
  JOIN public.app_wishes AS wish ON wish.id = version.wish_id
  WHERE version.id = p_sample_id AND version.status = 'approved' AND wish.customer_user_id IS NOT NULL
  FOR UPDATE OF version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sample is not approved or has no linked customer' USING ERRCODE = 'P0001';
  END IF;
  IF p_expires_at <= NOW() OR p_expires_at > NOW() + INTERVAL '90 days' THEN
    RAISE EXCEPTION 'invalid preview expiration' USING ERRCODE = '22023';
  END IF;

  UPDATE public.wish_sample_versions
  SET status = 'superseded'
  WHERE wish_id = sample_row.wish_id AND status = 'published' AND id <> sample_row.id;
  UPDATE public.wish_sample_versions
  SET status = 'published', published_by = p_actor_user_id, published_at = NOW(), expires_at = p_expires_at
  WHERE id = sample_row.id
  RETURNING * INTO sample_row;
  INSERT INTO public.wish_sample_events (wish_id, sample_id, actor_user_id, action, details)
  VALUES (sample_row.wish_id, sample_row.id, p_actor_user_id, 'published', jsonb_build_object('version', sample_row.version_number, 'expires_at', p_expires_at));
  RETURN sample_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_wish_sample(p_sample_id UUID, p_actor_user_id UUID)
RETURNS public.wish_sample_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sample_row public.wish_sample_versions;
BEGIN
  UPDATE public.wish_sample_versions
  SET status = 'revoked', revoked_by = p_actor_user_id, revoked_at = NOW()
  WHERE id = p_sample_id AND status IN ('internal_testing', 'approved', 'published')
  RETURNING * INTO sample_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sample cannot be revoked' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.wish_sample_events (wish_id, sample_id, actor_user_id, action, details)
  VALUES (sample_row.wish_id, sample_row.id, p_actor_user_id, 'revoked', jsonb_build_object('version', sample_row.version_number));
  RETURN sample_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.renew_wish_sample(p_sample_id UUID, p_actor_user_id UUID, p_expires_at TIMESTAMPTZ)
RETURNS public.wish_sample_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sample_row public.wish_sample_versions;
BEGIN
  UPDATE public.wish_sample_versions AS version
  SET expires_at = p_expires_at
  FROM public.app_wishes AS wish
  WHERE version.id = p_sample_id AND version.status = 'published'
    AND wish.id = version.wish_id AND wish.customer_user_id = p_actor_user_id
    AND p_expires_at > NOW() AND p_expires_at <= NOW() + INTERVAL '90 days'
  RETURNING version.* INTO sample_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sample cannot be renewed for this account' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.wish_sample_events (wish_id, sample_id, actor_user_id, action, details)
  VALUES (sample_row.wish_id, sample_row.id, p_actor_user_id, 'renewed', jsonb_build_object('version', sample_row.version_number, 'expires_at', p_expires_at));
  RETURN sample_row;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_wish_sample(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_wish_sample_version(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, TEXT, INTEGER, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.publish_wish_sample(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_wish_sample(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.renew_wish_sample(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_wish_sample(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_wish_sample_version(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, TEXT, INTEGER, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.publish_wish_sample(UUID, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_wish_sample(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_wish_sample(UUID, UUID, TIMESTAMPTZ) TO service_role;
