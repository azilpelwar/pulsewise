// Form rule engine (SPEC FR-6). Thresholds, phases, durations, severities and cues come from the catalogue rules
// passed in (shared/exercises); nothing is duplicated here. Pure: time comes from the samples.
import type { FormRule, RuleId, RuleMetric, RuleSeverity } from '@shared/exercises';
import type { RepPhase } from './repCounter';

/** Metrics measured once per rep (or partial rep), not per frame: they ignore the rule's phase. */
const REP_METRICS: ReadonlySet<RuleMetric> = new Set<RuleMetric>(['min_knee_angle']);

export type MetricValues = Partial<Record<RuleMetric, number | null>>;

export interface RuleSample {
  tMs: number;
  /** Rep-counter phase (reps exercises). */
  phase: RepPhase;
  /** True in hold mode: rules with phase `hold` apply. */
  holding: boolean;
  /** Metrics measured on this frame; missing or null means "cannot tell", which never violates. */
  metrics: MetricValues;
}

export interface RuleFiring {
  ruleId: RuleId;
  severity: RuleSeverity;
  cue: string;
  metric: RuleMetric;
  value: number;
  tMs: number;
}

export interface RuleResult {
  /** Rules that became active on this frame (edge: once per violation). */
  fired: RuleFiring[];
  /** Rules whose violation is currently in force (duration satisfied). */
  active: RuleId[];
}

/** True when `value` violates the rule's condition (threshold ranges: `between` is inclusive). */
export function ruleViolated(rule: FormRule, value: number): boolean {
  switch (rule.op) {
    case '>':
      return value > rule.threshold;
    case '<':
      return value < rule.threshold;
    case 'between':
      return value >= rule.threshold && value <= (rule.thresholdMax ?? rule.threshold);
  }
}

function phaseApplies(rule: FormRule, phase: RepPhase, holding: boolean): boolean {
  if (REP_METRICS.has(rule.metric)) return true;
  switch (rule.phase) {
    case 'any':
      return true;
    case 'top':
      return phase === 'top';
    case 'bottom':
      return phase === 'bottom';
    case 'hold':
      return holding;
  }
}

interface RuleState {
  /** First frame of the current uninterrupted violation. */
  since: number | null;
  active: boolean;
}

export class FormRuleEngine {
  private readonly rules: readonly FormRule[];
  private readonly state: RuleState[];

  constructor(rules: readonly FormRule[]) {
    this.rules = rules;
    this.state = rules.map(() => ({ since: null, active: false }));
  }

  update(sample: RuleSample): RuleResult {
    const fired: RuleFiring[] = [];
    const active: RuleId[] = [];
    this.rules.forEach((rule, i) => {
      const st = this.state[i]!;
      const value = sample.metrics[rule.metric];
      const violating =
        value !== undefined &&
        value !== null &&
        phaseApplies(rule, sample.phase, sample.holding) &&
        ruleViolated(rule, value);
      if (!violating) {
        st.since = null;
        st.active = false;
        return;
      }
      st.since ??= sample.tMs;
      // "for > 1 s" (FR-6): strictly longer than the rule's duration; 0 means immediately.
      const satisfied = rule.minDurationMs === 0 || sample.tMs - st.since > rule.minDurationMs;
      if (!satisfied) return;
      active.push(rule.id);
      if (!st.active) {
        st.active = true;
        fired.push({
          ruleId: rule.id,
          severity: rule.severity,
          cue: rule.cue,
          metric: rule.metric,
          value: value!,
          tMs: sample.tMs,
        });
      }
    });
    return { fired, active };
  }

  reset(): void {
    for (const st of this.state) {
      st.since = null;
      st.active = false;
    }
  }
}
