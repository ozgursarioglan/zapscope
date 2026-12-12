import * as abaplint from "@abaplint/core";
import { addEffort, DEFAULT_EFFORT, estimateObject, ZERO, type EffortConfig } from "./effort.js";
import type { AnalysisResult, EffortRange, Finding, ObjectResult, Severity, Summary, UsageData } from "./model.js";
import { RULES } from "./rules/index.js";
import { executionsOf } from "./usage.js";
import { TOOL_NAME, TOOL_VERSION } from "./version.js";

export interface SourceFile {
  /** abapGit style name, e.g. `zcl_foo.clas.abap`. A plain `zfoo.abap` is treated as a program. */
  filename: string;
  raw: string;
}

export interface AnalyzeOptions {
  usage?: UsageData;
  effort?: EffortConfig;
  /** Shown in the report header. */
  input?: string;
  now?: Date;
}

const SNIPPET_LENGTH = 160;

function abapGitName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  return /\.[a-z0-9]{4}\.(?:[^.]+\.)*abap$/i.test(base) ? base : base.replace(/\.abap$/i, ".prog.abap");
}

function isCode(st: abaplint.Nodes.StatementNode): boolean {
  const type = st.get();
  return !(type instanceof abaplint.Comment || type instanceof abaplint.Empty);
}

interface Analyzed {
  result: ObjectResult;
  /** Names of the programs this object pulls in with INCLUDE, upper case. */
  includes: Set<string>;
}

function analyzeObject(obj: abaplint.ABAPObject, effort: EffortConfig): Analyzed {
  const findings: Finding[] = [];
  const includes = new Set<string>();
  const files: string[] = [];
  let lines = 0;
  let statements = 0;
  let unparsedStatements = 0;

  for (const file of obj.getABAPFiles()) {
    files.push(file.getFilename());
    lines += file.getRawRows().length;
    const all = file.getStatements();
    for (const st of all) {
      if (!isCode(st)) continue;
      statements++;
      if (st.get() instanceof abaplint.Unknown) unparsedStatements++;
      if (st.get() instanceof abaplint.Statements.Include) {
        const name = st.findFirstExpression(abaplint.Expressions.IncludeName)?.concatTokens();
        if (name) includes.add(name.toUpperCase());
      }
    }
    for (const rule of RULES) {
      rule.run(all, (r) => {
        const text = r.statement.concatTokens();
        findings.push({
          rule: rule.id,
          severity: r.severity,
          confidence: r.confidence ?? "high",
          objectType: obj.getType(),
          objectName: obj.getName(),
          file: file.getFilename(),
          line: r.statement.getStart().getRow(),
          message: r.message,
          target: r.target,
          note: r.note,
          snippet: text.length > SNIPPET_LENGTH ? `${text.slice(0, SNIPPET_LENGTH)}…` : text,
        });
      });
    }
  }

  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const result: ObjectResult = {
    type: obj.getType(),
    name: obj.getName(),
    files,
    lines,
    statements,
    unparsedStatements,
    findings,
    effort: estimateObject(findings, statements, effort),
  };
  return { result, includes };
}

/**
 * Usage is recorded for the program that ran, not for the includes it is built
 * from. An include counts as used when any program that includes it, directly
 * or through other includes, was seen running.
 */
function applyUsage(analyzed: readonly Analyzed[], usage: UsageData): void {
  const includers = new Map<string, ObjectResult[]>();
  for (const { result, includes } of analyzed) {
    for (const name of includes) {
      const list = includers.get(name) ?? [];
      list.push(result);
      includers.set(name, list);
    }
  }
  const direct = new Map<ObjectResult, number>();
  for (const { result } of analyzed) direct.set(result, executionsOf(usage, result.type, result.name));

  for (const { result } of analyzed) {
    const executions = direct.get(result) ?? 0;
    result.usage = { executions, used: executions > 0 };
    if (executions > 0 || result.type !== "PROG") continue;

    const via = new Set<string>();
    const visited = new Set<ObjectResult>([result]);
    const queue = [...(includers.get(result.name) ?? [])];
    for (let parent = queue.shift(); parent; parent = queue.shift()) {
      if (visited.has(parent)) continue;
      visited.add(parent);
      if ((direct.get(parent) ?? 0) > 0) via.add(parent.name);
      if (parent.type === "PROG") queue.push(...(includers.get(parent.name) ?? []));
    }
    if (via.size > 0) result.usage = { executions: 0, used: true, via: [...via].sort() };
  }
}

function summarize(objects: readonly ObjectResult[], usage: UsageData | undefined): Summary {
  const bySeverity: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  const byRule: Record<string, number> = {};
  let effortAll: EffortRange = ZERO;
  let effortUsed: EffortRange = ZERO;
  let effortUnused: EffortRange = ZERO;
  let usedObjects = 0;

  for (const obj of objects) {
    for (const finding of obj.findings) {
      bySeverity[finding.severity]++;
      byRule[finding.rule] = (byRule[finding.rule] ?? 0) + 1;
    }
    effortAll = addEffort(effortAll, obj.effort);
    if (obj.usage?.used) {
      usedObjects++;
      effortUsed = addEffort(effortUsed, obj.effort);
    } else {
      effortUnused = addEffort(effortUnused, obj.effort);
    }
  }

  const sum = (pick: (o: ObjectResult) => number) => objects.reduce((total, o) => total + pick(o), 0);
  const summary: Summary = {
    objects: objects.length,
    objectsWithFindings: objects.filter((o) => o.findings.length > 0).length,
    lines: sum((o) => o.lines),
    statements: sum((o) => o.statements),
    unparsedStatements: sum((o) => o.unparsedStatements),
    findings: sum((o) => o.findings.length),
    bySeverity,
    byRule,
    effortAll: roundRange(effortAll),
  };
  if (usage) {
    summary.usage = {
      source: usage.source,
      windowDays: usage.windowDays,
      usedObjects,
      unusedObjects: objects.length - usedObjects,
      effortUsed: roundRange(effortUsed),
      effortUnused: roundRange(effortUnused),
    };
  }
  return summary;
}

function roundRange(range: EffortRange): EffortRange {
  const r = (n: number) => Math.round(n * 10) / 10;
  return { low: r(range.low), likely: r(range.likely), high: r(range.high) };
}

export function analyze(files: readonly SourceFile[], options: AnalyzeOptions = {}): AnalysisResult & { warnings: string[] } {
  const warnings: string[] = [];
  const registry = new abaplint.Registry(abaplint.Config.getDefault());
  for (const file of files) {
    try {
      registry.addFile(new abaplint.MemoryFile(abapGitName(file.filename), file.raw));
    } catch (error) {
      warnings.push(`Skipped ${file.filename}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  registry.parse();

  const effort = options.effort ?? DEFAULT_EFFORT;
  const analyzed: Analyzed[] = [];
  for (const obj of registry.getObjects()) {
    if (obj instanceof abaplint.ABAPObject) analyzed.push(analyzeObject(obj, effort));
  }
  if (options.usage) applyUsage(analyzed, options.usage);
  const objects = analyzed.map((a) => a.result);
  objects.sort((a, b) => b.effort.likely - a.effort.likely || a.name.localeCompare(b.name));

  return {
    meta: {
      tool: TOOL_NAME,
      toolVersion: TOOL_VERSION,
      parserVersion: abaplint.Registry.abaplintVersion(),
      generatedAt: (options.now ?? new Date()).toISOString(),
      input: options.input ?? "",
    },
    summary: summarize(objects, options.usage),
    objects,
    warnings,
  };
}
