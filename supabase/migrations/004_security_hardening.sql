-- Tighten client ownership and keep staff-only fields outside client privileges.
-- This migration is additive to repository source only until an owner applies it.

-- New profiles always start as customers. Auth user metadata is client-editable
-- and must not assign vendor or admin privileges.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''),
    'customer'::public.user_role
  )
  ON CONFLICT (id) DO UPDATE
  SET
    email = EXCLUDED.email,
    full_name = COALESCE(public.profiles.full_name, EXCLUDED.full_name),
    updated_at = NOW();

  RETURN NEW;
END;
$$;

-- Profile creation belongs to the auth trigger. A user can update only
-- contact/profile fields on their own row; role remains server-managed.
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
REVOKE INSERT, UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
REVOKE SELECT ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, email, full_name, avatar_url, created_at, updated_at)
  ON public.profiles TO authenticated;
GRANT UPDATE (email, full_name, avatar_url) ON public.profiles TO authenticated;

-- Customer-facing intake remains available, but clients cannot set lifecycle
-- state or internal notes and cannot claim another account's owner UUID.
DROP POLICY IF EXISTS "Anyone can submit build requests" ON public.build_requests;
CREATE POLICY "Anyone can submit build requests"
  ON public.build_requests FOR INSERT
  WITH CHECK (
    (customer_user_id IS NULL AND auth.uid() IS NULL)
    OR customer_user_id = auth.uid()
  );

DROP POLICY IF EXISTS "Clients can view their own build requests" ON public.build_requests;
CREATE POLICY "Clients can view their own build requests"
  ON public.build_requests FOR SELECT
  USING (auth.uid() = customer_user_id);

DROP POLICY IF EXISTS "Anyone can submit app wishes" ON public.app_wishes;
CREATE POLICY "Anyone can submit app wishes"
  ON public.app_wishes FOR INSERT
  WITH CHECK (
    (customer_user_id IS NULL AND auth.uid() IS NULL)
    OR customer_user_id = auth.uid()
  );

DROP POLICY IF EXISTS "Clients can view their own wishes" ON public.app_wishes;
CREATE POLICY "Clients can view their own wishes"
  ON public.app_wishes FOR SELECT
  USING (auth.uid() = customer_user_id);

-- Request apps are only visible to the owner of their parent request.
DROP POLICY IF EXISTS "Clients can view apps for their own requests" ON public.build_request_apps;
CREATE POLICY "Clients can view apps for their own requests"
  ON public.build_request_apps FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.build_requests AS request
      WHERE request.id = build_request_id
        AND request.customer_user_id = auth.uid()
    )
  );

-- This security-definer helper exposes only a boolean and lets anonymous
-- guest intake attach app rows to its just-created guest request without
-- making guest request records selectable through RLS.
CREATE OR REPLACE FUNCTION public.can_submit_build_request_app(request_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.build_requests AS request
    WHERE request.id = request_id
      AND (
        request.customer_user_id = auth.uid()
        OR (request.customer_user_id IS NULL AND auth.uid() IS NULL)
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_submit_build_request_app(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_submit_build_request_app(UUID) TO anon, authenticated;

DROP POLICY IF EXISTS "Anyone can submit requested apps" ON public.build_request_apps;
CREATE POLICY "Clients can submit apps for their own requests"
  ON public.build_request_apps FOR INSERT
  WITH CHECK (public.can_submit_build_request_app(build_request_id));

-- Revoke table-wide client SELECT first, then re-grant only client-safe
-- columns. This makes internal_notes inaccessible even through select=*.
REVOKE SELECT ON public.build_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, request_number, customer_user_id, customer_name, customer_email,
  customer_phone, company, requirements, budget_range, timeline,
  preferred_stack, status, quoted_price, estimated_delivery, delivered_url,
  created_at, updated_at
) ON public.build_requests TO anon, authenticated;

REVOKE SELECT ON public.app_wishes FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, wish_number, customer_user_id, title, category_name, description,
  target_users, features, inspiration, budget_range, timeline, name, email,
  company, status, created_at, updated_at
) ON public.app_wishes TO anon, authenticated;

REVOKE SELECT ON public.build_request_apps FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, build_request_id, app_slug, app_name, category, starting_price,
  build_time, created_at
) ON public.build_request_apps TO anon, authenticated;

-- Keep client inserts limited to intake fields. Defaults generate IDs and
-- status values; staff-only notes/status columns cannot be submitted by clients.
REVOKE INSERT ON public.build_requests FROM PUBLIC, anon, authenticated;
GRANT INSERT (
  customer_user_id, customer_name, customer_email, customer_phone, company,
  requirements, budget_range, timeline, preferred_stack, source
) ON public.build_requests TO anon, authenticated;

REVOKE INSERT ON public.app_wishes FROM PUBLIC, anon, authenticated;
GRANT INSERT (
  customer_user_id, title, category_name, description, target_users, features,
  inspiration, budget_range, timeline, name, email, company
) ON public.app_wishes TO anon, authenticated;

REVOKE INSERT ON public.build_request_apps FROM PUBLIC, anon, authenticated;
GRANT INSERT (
  build_request_id, app_slug, app_name, category, starting_price, build_time
) ON public.build_request_apps TO anon, authenticated;

-- No customer-facing edit/delete endpoints exist for intake records. Keep
-- lifecycle and staff fields server-managed until explicit workflows are added.
REVOKE UPDATE, DELETE ON public.build_requests, public.app_wishes, public.build_request_apps
  FROM PUBLIC, anon, authenticated;
