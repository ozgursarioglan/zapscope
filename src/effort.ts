import type { EffortRange, Finding, Severity } from "./model.js";

/**
 * Turns findings into hours.
 *
 * The defaults are starting assumptions, not measurements. They have not been
 * calibrated against finished conversion projects. Override them with
 * `--config` once you have your own numbers.
 */
export interface EffortConfig {
  /** Hours to fix and unit-test one finding, by severity. */
  hoursPerFinding: Record<Severity, number>;
  /** Overrides of `hoursPerFinding` for single rules, by rule id. */
  hoursByRule: Record<string, Partial<Record<Severity, number>>>;
  /**
   * Multiplier for the 2nd, 3rd, ... finding of the same rule and target in
   * one object. The first fix establishes the pattern; the rest are copies.
   */
  repeatFactor: number;
  /** Hours added once per object that needs any change: retest, review, transport. */
  objectOverheadHours: number;
  /** Larger objects are harder to change safely. First entry whose limit is not exceeded wins. */
  sizeFactors: { maxStatements: number; factor: number }[];
  /** The estimate is reported as a range: likely × low … likely × high. */
  range: { low: number; high: number };
}

export const DEFAULT_EFFORT: EffortConfig = {
  hoursPerFinding: { high: 4, medium: 2, low: 0.5, info: 0 },
  // Batch input against a replaced transaction is rewritten against an API, not patched.
  hoursByRule: { "obsolete-transaction": { high: 16 } },
  repeatFactor: 0.25,
  objectOverheadHours: 1,
  sizeFactors: [
    { maxStatements: 200, factor: 1 },
    { maxStatements: 1000, factor: 1.25 },
    { maxStatements: Number.POSITIVE_INFINITY, factor: 1.5 },
  ],
  range: { low: 0.6, high: 1.6 },
};

export const ZERO: EffortRange = { low: 0, likely: 0, high: 0 };

export function mergeEffortConfig(overrides: Partial<EffortConfig> | undefined): EffortConfig {
  if (!overrides) return DEFAULT_EFFORT;
  return {
    ...DEFAULT_EFFORT,
    ...overrides,
    hoursPerFinding: { ...DEFAULT_EFFORT.hoursPerFinding, ...overrides.hoursPerFinding },
    hoursByRule: { ...DEFAULT_EFFORT.hoursByRule, ...overrides.hoursByRule },
    range: { ...DEFAULT_EFFORT.range, ...overrides.range },
  };
}

export function addEffort(a: EffortRange, b: EffortRange): EffortRange {
  return { low: a.low + b.low, likely: a.likely + b.likely, high: a.high + b.high };
}

function round(hours: number): number {
  return Math.round(hours * 10) / 10;
}

export function estimateObject(findings: readonly Finding[], statements: number, config: EffortConfig): EffortRange {
  const sizeFactor = config.sizeFactors.find((s) => statements <= s.maxStatements)?.factor ?? 1;
  const seen = new Set<string>();
  let hours = 0;
  for (const finding of findings) {
    const base = config.hoursByRule[finding.rule]?.[finding.severity] ?? config.hoursPerFinding[finding.severity];
    const group = `${finding.rule}:${finding.target ?? ""}`;
    hours += seen.has(group) ? base * config.repeatFactor : base;
    seen.add(group);
  }
  if (hours === 0) return ZERO;
  const likely = hours * sizeFactor + config.objectOverheadHours;
  return { low: round(likely * config.range.low), likely: round(likely), high: round(likely * config.range.high) };
}
