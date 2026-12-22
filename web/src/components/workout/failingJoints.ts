// Which joints to mark when a form rule is failing (FR-16): the joints the rule is about, on the side of the body the
// camera sees best, with the rule's cue as the label.
import type { JointName, RuleId, RuleSeverity } from '@shared/exercises';
import { LM, VISIBILITY_MIN, type Pose } from '@/vision/core';

export interface ActiveRule {
  ruleId: RuleId;
  cue: string;
  severity: RuleSeverity;
}

export interface FailingJoint {
  ruleId: RuleId;
  label: string;
  point: { x: number; y: number };
}

type Target = JointName | 'nose' | 'primary';

const RULE_TARGET: Record<RuleId, Target> = {
  forward_lean: 'shoulder',
  heels_lifting: 'ankle',
  shallow_rep: 'knee',
  hips_sagging: 'hip',
  hips_piking: 'hip',
  head_dropping: 'nose',
  torso_leaning: 'shoulder',
  knee_past_toes: 'knee',
  over_arching: 'hip',
  hips_too_high: 'hip',
  jerky_movement: 'primary',
  knees_caving: 'knee',
  leaning_sideways: 'shoulder',
};

const SIDES: Record<JointName, [number, number]> = {
  shoulder: [LM.leftShoulder, LM.rightShoulder],
  elbow: [LM.leftElbow, LM.rightElbow],
  wrist: [LM.leftWrist, LM.rightWrist],
  hip: [LM.leftHip, LM.rightHip],
  knee: [LM.leftKnee, LM.rightKnee],
  ankle: [LM.leftAnkle, LM.rightAnkle],
};

export function failingJoints(
  pose: Pose | null,
  active: readonly ActiveRule[],
  opts: { primaryJoint?: JointName } = {},
): FailingJoint[] {
  if (!pose) return [];
  const out: FailingJoint[] = [];
  const seen = new Set<string>();
  for (const rule of active) {
    if (seen.has(rule.cue)) continue; // one label per cue
    const target = RULE_TARGET[rule.ruleId];
    const joint = target === 'primary' ? (opts.primaryJoint ?? 'knee') : target;
    const candidates = joint === 'nose' ? [LM.nose] : SIDES[joint];
    const best = candidates
      .map((i) => pose[i])
      .filter((l): l is NonNullable<typeof l> => !!l && l.visibility >= VISIBILITY_MIN)
      .sort((a, b) => b.visibility - a.visibility)[0];
    if (!best) continue;
    seen.add(rule.cue);
    out.push({ ruleId: rule.ruleId, label: rule.cue, point: { x: best.x, y: best.y } });
  }
  return out;
}
