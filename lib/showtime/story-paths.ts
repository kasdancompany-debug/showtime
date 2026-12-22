export type PathBeat = {
  node_key: string;
  title: string;
  video_url: string;
  question: string | null;
  option_a_label: string | null;
  option_b_label: string | null;
  option_a_next_node_key: string | null;
  option_b_next_node_key: string | null;
  is_ending: boolean;
  sort_order: number;
};

/** Walks every route an audience could take and reports anything that would stop the show. */
export function checkStoryPaths(beats: PathBeat[]): { problems: string[]; paths: number; endings: number } {
  const problems = new Set<string>();
  const byKey = new Map(beats.map((b) => [b.node_key.trim(), b]));
  const opening = [...beats].sort((a, b) => a.sort_order - b.sort_order || a.node_key.localeCompare(b.node_key))[0];
  if (!opening) return { problems: ["This show has no clips yet."], paths: 0, endings: 0 };

  const name = (b: PathBeat) => b.title.trim() || b.node_key;
  const endings = new Set<string>();
  /** Routes to an ending from each beat. Remembered, because branches can share later clips. */
  const routes = new Map<string, number>();

  const walk = (beat: PathBeat, trail: string[]): number => {
    if (trail.includes(beat.node_key)) {
      problems.add(`“${name(beat)}” leads back to itself, so the show could go round forever.`);
      return 0;
    }
    const known = routes.get(beat.node_key);
    if (known !== undefined) return known;
    if (!beat.video_url.trim()) problems.add(`“${name(beat)}” has no clip.`);
    let count = 0;
    if (beat.is_ending) {
      endings.add(beat.node_key);
      count = 1;
    } else {
      if (!beat.question?.trim()) problems.add(`“${name(beat)}” has no question.`);
      for (const side of ["A", "B"] as const) {
        const label = side === "A" ? beat.option_a_label : beat.option_b_label;
        const key = (side === "A" ? beat.option_a_next_node_key : beat.option_b_next_node_key)?.trim();
        if (!label?.trim()) problems.add(`“${name(beat)}” has no wording for option ${side}.`);
        const next = key ? byKey.get(key) : undefined;
        if (next) count += walk(next, [...trail, beat.node_key]);
        else problems.add(`Option ${side} in “${name(beat)}” doesn’t lead to a clip.`);
      }
    }
    routes.set(beat.node_key, count);
    return count;
  };

  const paths = walk(opening, []);
  return { problems: [...problems], paths, endings: endings.size };
}
