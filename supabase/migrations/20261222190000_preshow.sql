-- ADDITIVE. Safe to run before the matching site code is deployed.
-- The pre-show playlist and the opening (countdown, Feature Presentation, logos) that lead into the film.

-- Built with the show, then copied to the room at launch.
ALTER TABLE public.experiences ADD COLUMN IF NOT EXISTS preshow jsonb;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS preshow jsonb;

-- Where the room is before the film. Only counts while the room's status is 'ready', so phones can
-- keep joining and voting is untouched.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS preshow_stage text NOT NULL DEFAULT 'off';
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_preshow_stage_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_preshow_stage_check CHECK (preshow_stage IN ('off', 'running', 'opening'));

-- Names this run of the pre-show, so a reloaded projector can carry on from the same spot.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS preshow_run_id uuid;
-- Goes up by one each time the desk skips a clip.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS preshow_skips integer NOT NULL DEFAULT 0;
-- True while the desk holds the pre-show on its filler loop.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS preshow_held boolean NOT NULL DEFAULT false;
-- Whether the pre-show may start itself at its set time.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS preshow_auto boolean NOT NULL DEFAULT true;
