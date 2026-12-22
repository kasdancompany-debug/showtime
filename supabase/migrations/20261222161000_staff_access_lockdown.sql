-- STEP 2 of 2 — RUN ONLY AFTER the site code with /api/staff/session is deployed and
-- the builder shows no "admin access" warning. Guests keep: join, vote, read the live show.
-- Everything else needs a session that passed the passcode.

BEGIN;

-- Show data: staff-only writes; phones and the projector still read events + story_nodes.
DROP POLICY IF EXISTS events_insert_authenticated ON public.events;
DROP POLICY IF EXISTS events_update_authenticated ON public.events;
DROP POLICY IF EXISTS events_delete_authenticated ON public.events;
CREATE POLICY events_insert_staff ON public.events FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_staff()));
CREATE POLICY events_update_staff ON public.events FOR UPDATE TO authenticated USING ((SELECT public.is_staff())) WITH CHECK ((SELECT public.is_staff()));
CREATE POLICY events_delete_staff ON public.events FOR DELETE TO authenticated USING ((SELECT public.is_staff()));

DROP POLICY IF EXISTS story_nodes_insert_authenticated ON public.story_nodes;
DROP POLICY IF EXISTS story_nodes_update_authenticated ON public.story_nodes;
DROP POLICY IF EXISTS story_nodes_delete_authenticated ON public.story_nodes;
CREATE POLICY story_nodes_insert_staff ON public.story_nodes FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_staff()));
CREATE POLICY story_nodes_update_staff ON public.story_nodes FOR UPDATE TO authenticated USING ((SELECT public.is_staff())) WITH CHECK ((SELECT public.is_staff()));
CREATE POLICY story_nodes_delete_staff ON public.story_nodes FOR DELETE TO authenticated USING ((SELECT public.is_staff()));

-- Saved experiences and rooms: staff only, reading included (they contain every ending).
DO $$
DECLARE t text; a text;
BEGIN
  FOREACH t IN ARRAY ARRAY['experiences', 'experience_scenes', 'experience_vote_moments', 'live_rooms'] LOOP
    FOREACH a IN ARRAY ARRAY['select', 'insert', 'update', 'delete'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_' || a || '_public', t);
    END LOOP;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_staff_all', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING ((SELECT public.is_staff())) WITH CHECK ((SELECT public.is_staff()))',
      t || '_staff_all', t);
  END LOOP;
END $$;

-- Audience seats: each phone can only see and change its own.
DROP POLICY IF EXISTS audience_members_select_public ON public.audience_members;
DROP POLICY IF EXISTS audience_members_update_session ON public.audience_members;
DROP POLICY IF EXISTS audience_members_delete_authenticated ON public.audience_members;
DROP POLICY IF EXISTS audience_members_insert_join_window ON public.audience_members;
CREATE POLICY audience_members_select_own ON public.audience_members FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_staff()));
CREATE POLICY audience_members_insert_own ON public.audience_members FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = audience_members.event_id AND e.status::text NOT IN ('setup', 'ended')
    )
  );
CREATE POLICY audience_members_update_own ON public.audience_members FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY audience_members_delete_staff ON public.audience_members FOR DELETE TO authenticated
  USING ((SELECT public.is_staff()));

-- Votes: only from your own seat, only on the ballot that is open right now.
DROP POLICY IF EXISTS votes_insert_when_joined ON public.votes;
DROP POLICY IF EXISTS votes_delete_authenticated ON public.votes;
CREATE POLICY votes_insert_own_seat ON public.votes FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.audience_members am
      WHERE am.event_id = votes.event_id AND am.session_id = votes.session_id
        AND am.user_id = (SELECT auth.uid())
    )
    AND EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = votes.event_id AND e.status::text = 'voting_open' AND e.current_node_id = votes.node_id
    )
  );
CREATE POLICY votes_delete_staff ON public.votes FOR DELETE TO authenticated USING ((SELECT public.is_staff()));

-- Films and posters: anyone can watch, only staff can upload or replace.
DROP POLICY IF EXISTS "showtime_media_anon_insert" ON storage.objects;
DROP POLICY IF EXISTS "showtime_media_anon_update" ON storage.objects;
DROP POLICY IF EXISTS "showtime_media_staff_insert" ON storage.objects;
DROP POLICY IF EXISTS "showtime_media_staff_update" ON storage.objects;
CREATE POLICY "showtime_media_staff_insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'showtime-media' AND (SELECT public.is_staff()));
CREATE POLICY "showtime_media_staff_update" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'showtime-media' AND (SELECT public.is_staff()))
  WITH CHECK (bucket_id = 'showtime-media' AND (SELECT public.is_staff()));

-- create_show_for_builder bypassed every rule above. Run it as the caller instead, so the
-- staff policies apply (the service role still bypasses them).
ALTER FUNCTION public.create_show_for_builder(text, text) SECURITY INVOKER;
REVOKE ALL ON FUNCTION public.create_show_for_builder(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_show_for_builder(text, text) TO authenticated, service_role;

ALTER FUNCTION public.showtime_touch_updated_at() SET search_path = '';

-- Undo everything if any always-true write rule survived under another name.
DO $$
DECLARE leftover text;
BEGIN
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO leftover
  FROM pg_policies
  WHERE schemaname = 'public' AND cmd <> 'SELECT'
    AND (coalesce(qual, '') = 'true' OR coalesce(with_check, '') = 'true');
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION 'Open write rules remain: %', leftover;
  END IF;
END $$;

COMMIT;
