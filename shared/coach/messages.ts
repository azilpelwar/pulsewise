/** Fixed coaching text for the rules provider. Plain, encouraging, no medical claims beyond the pain stop. */

/** FR-31: pain ends the exercise for today. Used verbatim. */
export const PAIN_STOP_MESSAGE =
  'Stop this exercise for today and rest. If the pain continues, please talk to a doctor or physiotherapist.';

export const NEXT_SET_MESSAGES = {
  increase: 'Nice work, that felt manageable. Add a little next set.',
  hold: 'Good set. Keep the same target and focus on smooth form.',
  decrease: 'That looked tough. Take it a bit easier next set and breathe.',
  discomfort: 'Thanks for telling me. Keep the same effort and stop if anything feels sharp.',
  last_set: 'Last set done. Great effort, take a good rest.',
} as const;

/** Decrease message when a form rule fired on most reps; unknown ids use the plain `decrease` text. */
export const DECREASE_BY_ISSUE: Record<string, string> = {
  shallow_rep: 'Ease off a little next set and focus on depth, only as far as feels okay.',
  forward_lean: 'Ease off a little next set and focus on keeping your chest up.',
  knees_caving: 'Ease off a little next set and focus on keeping your knees over your feet.',
};

/** Focus line per form issue id; unknown ids use `default`. */
export const FOCUS_BY_ISSUE: Record<string, string> = {
  shallow_rep: 'Focus next time on a little more depth, only as far as feels okay.',
  forward_lean: 'Focus next time on keeping your chest up.',
  knees_caving: 'Focus next time on keeping your knees over your feet.',
  default: 'Focus next time on smooth, controlled reps.',
};
