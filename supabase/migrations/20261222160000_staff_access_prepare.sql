-- STEP 1 of 2 — ADDITIVE ONLY. Safe to run while the current site is live.
-- Adds a list of browser sessions that have passed the /gate passcode, and ties each
-- audience seat to the phone that created it. No existing access rule changes here.

CREATE TABLE IF NOT EXISTS public.staff_sessions (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

COMMENT ON TABLE public.staff_sessions IS
  'Browser sessions that passed the /gate passcode. Written only by /api/staff/session (service role).';

-- RLS on with no policies: browsers can neither read nor write this table.
ALTER TABLE public.staff_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_sessions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_sessions TO service_role;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_sessions s
    WHERE s.user_id = (SELECT auth.uid()) AND s.expires_at > now()
  );
$$;

REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_staff() TO anon, authenticated, service_role;

ALTER TABLE public.audience_members
  ADD COLUMN IF NOT EXISTS user_id uuid DEFAULT auth.uid()
  REFERENCES auth.users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS audience_members_user_id_idx ON public.audience_members (user_id);
