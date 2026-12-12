import type { EffortRange, EffortWeights, Finding, Severity } from "./model.js";
import { SEVERITIES } from "./model.js";
import { RULES } from "./rules/index.js";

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
   * Multiplier for every finding but the most expensive one of the same rule
   * and target in one object. One fix establishes the pattern; the rest are
   * copies.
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

const TOP_KEYS = ["hoursPerFinding", "hoursByRule", "repeatFactor", "objectOverheadHours", "sizeFactors", "range"] as const;

function fail(path: string, expected: string, value: unknown): never {
  throw new Error(`Effort config, ${path}: expected ${expected}, got ${JSON.stringify(value) ?? String(value)}`);
}

function record(value: unknown, path: string, allowed: readonly string[], what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "an object", value);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`Effort config, ${path}: unknown ${what} "${key}". Known: ${allowed.join(", ")}`);
  }
  return value as Record<string, unknown>;
}

function number(value: unknown, path: string, min: number, max = Number.POSITIVE_INFINITY): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    fail(path, max === Number.POSITIVE_INFINITY ? `a number of at least ${min}` : `a number from ${min} to ${max}`, value);
  }
  return value;
}

function severityHours(value: unknown, path: string): Partial<Record<Severity, number>> {
  const out: Partial<Record<Severity, number>> = {};
  for (const [severity, hours] of Object.entries(record(value, path, SEVERITIES, "severity"))) {
    out[severity as Severity] = number(hours, `${path}.${severity}`, 0);
  }
  return out;
}

function sizeFactors(value: unknown): EffortConfig["sizeFactors"] {
  const path = "sizeFactors";
  if (!Array.isArray(value) || value.length === 0) fail(path, "a list with at least one entry", value);
  const out: EffortConfig["sizeFactors"] = [];
  value.forEach((entry: unknown, index: number) => {
    const at = `${path}[${index}]`;
    const fields = record(entry, at, ["maxStatements", "factor"], "field");
    const open = fields.maxStatements === null || fields.maxStatements === Number.POSITIVE_INFINITY;
    const maxStatements = open ? Number.POSITIVE_INFINITY : number(fields.maxStatements, `${at}.maxStatements`, 1);
    const previous = out.at(-1)?.maxStatements ?? 0;
    if (maxStatements <= previous) throw new Error(`Effort config, ${at}.maxStatements: limits must rise from one entry to the next`);
    const factor = number(fields.factor, `${at}.factor`, 0);
    if (factor === 0) fail(`${at}.factor`, "a number above 0", factor);
    out.push({ maxStatements, factor });
  });
  if (out.at(-1)?.maxStatements !== Number.POSITIVE_INFINITY) {
    throw new Error(`Effort config, ${path}: the last entry needs "maxStatements": null so that objects of any size get a factor`);
  }
  return out;
}

/**
 * Checks user-supplied weights and merges them into the defaults. Anything it
 * does not understand is an error: a typo that is silently ignored, or a
 * number written as text, would change the estimate without anyone noticing.
 */
export function mergeEffortConfig(overrides: unknown): EffortConfig {
  if (overrides === undefined) return DEFAULT_EFFORT;
  const input = record(overrides, "top level", TOP_KEYS, "setting");
  const config: EffortConfig = {
    ...DEFAULT_EFFORT,
    hoursPerFinding: { ...DEFAULT_EFFORT.hoursPerFinding },
    hoursByRule: Object.fromEntries(Object.entries(DEFAULT_EFFORT.hoursByRule).map(([rule, hours]) => [rule, { ...hours }])),
    range: { ...DEFAULT_EFFORT.range },
  };

  if (input.hoursPerFinding !== undefined) Object.assign(config.hoursPerFinding, severityHours(input.hoursPerFinding, "hoursPerFinding"));
  if (input.hoursByRule !== undefined) {
    const ruleIds = RULES.map((rule) => rule.id);
    for (const [rule, hours] of Object.entries(record(input.hoursByRule, "hoursByRule", ruleIds, "rule"))) {
      // Merged per rule, so overriding one severity keeps the built-in values of the others.
      config.hoursByRule[rule] = { ...config.hoursByRule[rule], ...severityHours(hours, `hoursByRule.${rule}`) };
    }
  }
  if (input.repeatFactor !== undefined) config.repeatFactor = number(input.repeatFactor, "repeatFactor", 0, 1);
  if (input.objectOverheadHours !== undefined) config.objectOverheadHours = number(input.objectOverheadHours, "objectOverheadHours", 0);
  if (input.sizeFactors !== undefined) config.sizeFactors = sizeFactors(input.sizeFactors);
  if (input.range !== undefined) {
    const range = record(input.range, "range", ["low", "high"], "field");
    if (range.low !== undefined) config.range.low = number(range.low, "range.low", 0, 1);
    if (range.high !== undefined) config.range.high = number(range.high, "range.high", 1);
  }
  return config;
}

/** The weights in the form they are written to the report: an open size limit is `null`, as in a config file. */
export function effortWeights(config: EffortConfig): EffortWeights {
  return {
    hoursPerFinding: { ...config.hoursPerFinding },
    hoursByRule: Object.fromEntries(Object.entries(config.hoursByRule).map(([rule, hours]) => [rule, { ...hours }])),
    repeatFactor: config.repeatFactor,
    objectOverheadHours: config.objectOverheadHours,
    sizeFactors: config.sizeFactors.map((s) => ({ maxStatements: Number.isFinite(s.maxStatements) ? s.maxStatements : null, factor: s.factor })),
    range: { ...config.range },
  };
}

export function isDefaultEffort(config: EffortConfig): boolean {
  return JSON.stringify(effortWeights(config)) === JSON.stringify(effortWeights(DEFAULT_EFFORT));
}

export function addEffort(a: EffortRange, b: EffortRange): EffortRange {
  return { low: a.low + b.low, likely: a.likely + b.likely, high: a.high + b.high };
}

function round(hours: number): number {
  return Math.round(hours * 10) / 10;
}

export function estimateObject(findings: readonly Finding[], statements: number, config: EffortConfig): EffortRange {
  const sizeFactor = config.sizeFactors.find((s) => statements <= s.maxStatements)?.factor ?? 1;
  // Per rule and target: the sum of all findings and the most expensive one.
  // That one is charged in full and the rest at the repeat factor, so the
  // result does not depend on the order of the statements in the source.
  const groups = new Map<string, { sum: number; max: number }>();
  for (const finding of findings) {
    const base = config.hoursByRule[finding.rule]?.[finding.severity] ?? config.hoursPerFinding[finding.severity];
    const key = `${finding.rule}:${finding.target ?? ""}`;
    const group = groups.get(key);
    if (group) {
      group.sum += base;
      group.max = Math.max(group.max, base);
    } else groups.set(key, { sum: base, max: base });
  }
  let hours = 0;
  for (const { sum, max } of groups.values()) hours += max + (sum - max) * config.repeatFactor;
  if (hours === 0) return ZERO;
  const likely = hours * sizeFactor + config.objectOverheadHours;
  return { low: round(likely * config.range.low), likely: round(likely), high: round(likely * config.range.high) };
}
