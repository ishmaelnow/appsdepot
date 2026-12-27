-- Keep request app visibility scoped to the signed-in owner while avoiding
-- a nested RLS policy reading build_requests with the client's restricted
-- table privileges.
CREATE OR REPLACE FUNCTION public.can_view_build_request_app(p_request_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.build_requests AS request
    WHERE request.id = p_request_id
      AND request.customer_user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.can_view_build_request_app(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_view_build_request_app(UUID)
  TO authenticated;

DROP POLICY IF EXISTS "Clients can view apps for their own requests"
  ON public.build_request_apps;
CREATE POLICY "Clients can view apps for their own requests"
  ON public.build_request_apps FOR SELECT
  USING (public.can_view_build_request_app(build_request_id));
