-- ADDITIVE. Safe to run before the matching site code is deployed.

-- Autopilot is part of the room, so the projector can carry on if the operator desk disappears.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS autopilot boolean NOT NULL DEFAULT true;

-- How the current winner was decided. 'coin' = a tie or an empty ballot.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS winner_source text;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_winner_source_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_winner_source_check CHECK (winner_source IN ('vote', 'coin', 'operator'));

-- One vote per phone per question, however many times that phone leaves and rejoins.
ALTER TABLE public.votes
  ADD COLUMN IF NOT EXISTS user_id uuid DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS votes_one_per_user_per_node_uidx
  ON public.votes (event_id, node_id, user_id) WHERE user_id IS NOT NULL;

DROP POLICY IF EXISTS votes_insert_own_seat ON public.votes;
CREATE POLICY votes_insert_own_seat ON public.votes FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.audience_members am
      WHERE am.event_id = votes.event_id AND am.session_id = votes.session_id
        AND am.user_id = (SELECT auth.uid())
    )
    AND EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = votes.event_id AND e.status::text = 'voting_open' AND e.current_node_id = votes.node_id
    )
  );

-- Counts the ballots and sets the winner in one step, so two devices can't disagree.
-- Runs as the caller: only staff may update events, so guests get 'none'.
CREATE OR REPLACE FUNCTION public.reveal_vote_winner(p_event_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  e record;
  votes_a integer;
  votes_b integer;
  picked public.vote_ab;
  source text;
BEGIN
  SELECT id, current_node_id, winner INTO e
  FROM public.events
  WHERE id = p_event_id AND status::text = 'voting_closed'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'none';
  END IF;

  IF e.winner IS NOT NULL THEN
    picked := e.winner;
    source := 'operator';
  ELSE
    SELECT count(*) FILTER (WHERE ballot_option = 'A'), count(*) FILTER (WHERE ballot_option = 'B')
      INTO votes_a, votes_b
    FROM public.votes
    WHERE event_id = e.id AND node_id = e.current_node_id;
    IF votes_a > votes_b THEN picked := 'A'; source := 'vote';
    ELSIF votes_b > votes_a THEN picked := 'B'; source := 'vote';
    ELSE
      picked := CASE WHEN random() < 0.5 THEN 'A' ELSE 'B' END;
      source := 'coin';
    END IF;
  END IF;

  UPDATE public.events
  SET status = 'winner_revealed', winner = picked, winner_source = source
  WHERE id = e.id;
  RETURN source;
END;
$$;

REVOKE ALL ON FUNCTION public.reveal_vote_winner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_vote_winner(uuid) TO authenticated, service_role;

-- Room for full-length clips. The project-wide limit in Storage settings still applies.
UPDATE storage.buckets SET file_size_limit = 2147483648 WHERE id = 'showtime-media';
