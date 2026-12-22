-- ADDITIVE. Safe to run before the matching site code is deployed.
-- How long each beat's vote stays open, and a shared clock so every device counts down together.

ALTER TABLE public.story_nodes
  ADD COLUMN IF NOT EXISTS vote_duration_seconds integer NOT NULL DEFAULT 30;

ALTER TABLE public.story_nodes DROP CONSTRAINT IF EXISTS story_nodes_vote_duration_range;
ALTER TABLE public.story_nodes
  ADD CONSTRAINT story_nodes_vote_duration_range CHECK (vote_duration_seconds BETWEEN 5 AND 600);

CREATE OR REPLACE FUNCTION public.showtime_now()
RETURNS timestamptz
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT clock_timestamp() $$;

REVOKE ALL ON FUNCTION public.showtime_now() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.showtime_now() TO anon, authenticated, service_role;
