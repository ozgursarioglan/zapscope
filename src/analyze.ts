import * as abaplint from "@abaplint/core";
import { BUILT_IN, mergeCatalog, type Catalog, type UserCatalog } from "./catalog/index.js";
import type { Verified } from "./catalog/source.js";
import { addEffort, DEFAULT_EFFORT, effortWeights, estimateObject, isDefaultEffort, ZERO, type EffortConfig } from "./effort.js";
import type { AnalysisResult, EffortRange, Finding, ObjectResult, Severity, SkippedFile, Summary, UsageData } from "./model.js";
import { RULES } from "./rules/index.js";
import { literalContext } from "./rules/literals.js";
import { matchUsage, objectKey, type ObjectIndex, type UsageMatch } from "./usage-match.js";
import { TOOL_NAME, TOOL_VERSION } from "./version.js";

export interface SourceFile {
  /** Path relative to the scanned folder, ending in an abapGit style name such as `zcl_foo.clas.abap`. A plain `zfoo.abap` is treated as a program. */
  filename: string;
  raw: string;
}

export interface AnalyzeOptions {
  usage?: UsageData;
  effort?: EffortConfig;
  /** Shown in the report header. */
  input?: string;
  now?: Date;
  /** Files the caller found but could not hand over (unreadable, symbolic links). They are counted and listed. */
  skipped?: readonly SkippedFile[];
  /** Entries to check for in addition to the built-in catalog, from `parseCatalog`. */
  catalog?: UserCatalog;
  /** Transaction code → the program it starts, both upper case. Lets usage rows that name a transaction be matched. */
  transactions?: ReadonlyMap<string, string>;
}

const SNIPPET_LENGTH = 160;

/** Usage in a short window says little about code that runs once a year. */
const FULL_YEAR_WINDOW_DAYS = 396;

/** Below this share of matching custom names, the usage file probably uses another name format. */
const LOW_MATCH_RATE = 0.5;

/** abapGit object types whose `.abap` files the parser builds into objects itself. */
const NATIVE_TYPES = new Set(["prog", "clas", "intf", "fugr", "type"]);

/** Object types usage data is recorded for. */
const MEASURED_TYPES = new Set(["PROG", "CLAS", "FUGR"]);

/**
 * Why usage data has nothing to say about an object of this type. Without
 * this, a Smart Form or an enhancement would always count as not running.
 */
function unmeasuredReason(type: string): string | undefined {
  if (MEASURED_TYPES.has(type)) return undefined;
  if (type === "INTF") return "an interface is never executed itself";
  if (type === "TYPE") return "a type pool is never executed itself";
  if (type === "SSFO") return "a Smart Form runs as a generated function module, which usage data lists under another name";
  if (type === "ENHO") return "an enhancement runs inside the program it enhances and has no usage record of its own";
  return "usage data is not recorded for this object type";
}

/**
 * Where the code of one input file goes.
 *
 * `native`: the parser understands the abapGit name and builds the object.
 * `fragment`: ABAP that abapGit stores next to another object type (Smart
 * Forms, enhancement implementations, ...) or a file whose name is not an
 * abapGit name. It is parsed as a stand-alone piece of code under the object
 * named in `type` and `name`.
 */
type Placement = { type: string; name: string } & ({ kind: "native"; registryName: string } | { kind: "fragment" });

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function place(path: string): Placement {
  const base = basename(path).toLowerCase();
  const segments = base.split(".");
  // abapGit writes "/" in names as "#".
  const objectName = (segments[0] ?? "").replaceAll("#", "/").toUpperCase();
  if (segments.length === 2) return { kind: "native", type: "PROG", name: objectName, registryName: `${segments[0]}.prog.abap` };
  const type = segments[1] ?? "";
  if (NATIVE_TYPES.has(type)) return { kind: "native", type: type.toUpperCase(), name: objectName, registryName: base };
  if (/^[a-z0-9]{4}$/.test(type)) return { kind: "fragment", type: type.toUpperCase(), name: objectName };
  // Not an abapGit name, e.g. `zreport.v2.abap`: a program named after the whole file.
  return { kind: "fragment", type: "PROG", name: base.replace(/\.abap$/, "").toUpperCase() };
}

function isCode(st: abaplint.Nodes.StatementNode): boolean {
  const type = st.get();
  return !(type instanceof abaplint.Comment || type instanceof abaplint.Empty);
}

/** The code that is analysed and reported as one object. */
interface Unit {
  type: string;
  name: string;
  files: { path: string; abap: abaplint.ABAPFile }[];
}

interface Analyzed {
  result: ObjectResult;
  /** Names of the programs this object pulls in with INCLUDE, upper case. */
  includes: Set<string>;
  /** Function modules defined in the object, upper case. */
  functionModules: string[];
  /** True when the code starts with REPORT, PROGRAM or FUNCTION-POOL, so it can run on its own. */
  standalone: boolean;
}

function analyzeUnit(unit: Unit, effort: EffortConfig, catalog: Catalog): Analyzed {
  const findings: Finding[] = [];
  const includes = new Set<string>();
  const functionModules: string[] = [];
  let standalone = false;
  const files: string[] = [];
  let lines = 0;
  let statements = 0;
  let unparsedStatements = 0;
  // Constants are often declared in one include and used in another, so names
  // are resolved across all files of the object.
  const context = { ...literalContext(unit.files.flatMap(({ abap }) => abap.getStatements())), catalog };

  for (const { path, abap } of unit.files) {
    files.push(path);
    lines += abap.getRawRows().length;
    const all = abap.getStatements();
    for (const st of all) {
      if (!isCode(st)) continue;
      statements++;
      if (st.get() instanceof abaplint.Unknown) unparsedStatements++;
      const kind = st.get();
      if (kind instanceof abaplint.Statements.Include) {
        const name = st.findFirstExpression(abaplint.Expressions.IncludeName)?.concatTokens();
        if (name) includes.add(name.toUpperCase());
      } else if (kind instanceof abaplint.Statements.FunctionModule) {
        const name = /^FUNCTION\s+(\S+?)\.?$/i.exec(st.concatTokens())?.[1];
        if (name) functionModules.push(name.toUpperCase());
      } else if (kind instanceof abaplint.Statements.Report || kind instanceof abaplint.Statements.Program || kind instanceof abaplint.Statements.FunctionPool) {
        standalone = true;
      }
    }
    for (const rule of RULES) {
      rule.run(all, (r) => {
        const text = r.statement.concatTokens();
        findings.push({
          rule: rule.id,
          severity: r.severity,
          confidence: r.confidence ?? "high",
          objectType: unit.type,
          objectName: unit.name,
          file: path,
          line: r.statement.getStart().getRow(),
          message: r.message,
          target: r.target,
          area: r.area,
          note: r.note,
          verified: r.verified,
          snippet: text.length > SNIPPET_LENGTH ? `${text.slice(0, SNIPPET_LENGTH)}…` : text,
        });
      }, context);
    }
  }

  files.sort(compare);
  findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line);
  const result: ObjectResult = {
    type: unit.type,
    name: unit.name,
    files,
    lines,
    statements,
    unparsedStatements,
    findings,
    effort: estimateObject(findings, statements, effort),
  };
  return { result, includes, functionModules, standalone };
}

function catalogSize(catalog: Catalog): Omit<AnalysisResult["meta"]["catalog"], "user"> {
  const all: { verified: Verified }[] = [...Object.values(catalog.tables), ...Object.values(catalog.transactions), ...Object.values(catalog.functions)];
  const count = (verified: Verified): number => all.filter((entry) => entry.verified === verified).length;
  return {
    tables: Object.keys(catalog.tables).length,
    transactions: Object.keys(catalog.transactions).length,
    functions: Object.keys(catalog.functions).length,
    checked: count("checked"),
    partly: count("partly"),
    unchecked: count("unchecked"),
  };
}

/** Plain code-point order, so that results do not depend on the machine's locale. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** What matching usage names needs to know about the scanned code. */
function objectIndex(analyzed: readonly Analyzed[], transactions: ReadonlyMap<string, string> | undefined): ObjectIndex {
  const objects = new Set<string>();
  const types = new Map<string, string[]>();
  const groups = new Map<string, string>();
  for (const { result, functionModules } of analyzed) {
    objects.add(objectKey(result.type, result.name));
    const list = types.get(result.name) ?? [];
    list.push(result.type);
    types.set(result.name, list);
    if (result.type === "FUGR") for (const name of functionModules) groups.set(name, result.name);
  }
  return {
    has: (type, name) => objects.has(objectKey(type, name)),
    typesOf: (name) => types.get(name) ?? [],
    functionGroupOf: (name) => groups.get(name),
    programOf: (code) => transactions?.get(code),
  };
}

/**
 * Usage is recorded for the program that ran, not for the includes it is built
 * from. An include counts as used when any program that includes it, directly
 * or through other includes, was seen running.
 */
function applyUsage(analyzed: readonly Analyzed[], match: UsageMatch): void {
  const includers = new Map<string, ObjectResult[]>();
  for (const { result, includes } of analyzed) {
    for (const name of includes) {
      const list = includers.get(name) ?? [];
      list.push(result);
      includers.set(name, list);
    }
  }
  const direct = new Map<ObjectResult, number>();
  for (const { result } of analyzed) direct.set(result, match.executions.get(objectKey(result.type, result.name)) ?? 0);

  for (const { result, standalone } of analyzed) {
    const executions = direct.get(result) ?? 0;
    result.usage = { executions, used: executions > 0 };
    if (executions > 0) continue;
    const unmeasured = unmeasuredReason(result.type);
    if (unmeasured) {
      result.usage.unmeasured = unmeasured;
      continue;
    }
    if (result.type !== "PROG") continue;

    const via = new Set<string>();
    const visited = new Set<ObjectResult>([result]);
    const queue = [...(includers.get(result.name) ?? [])];
    const included = queue.length > 0;
    for (let parent = queue.shift(); parent; parent = queue.shift()) {
      if (visited.has(parent)) continue;
      visited.add(parent);
      if ((direct.get(parent) ?? 0) > 0) via.add(parent.name);
      if (parent.type === "PROG") queue.push(...(includers.get(parent.name) ?? []));
    }
    if (via.size > 0) {
      result.usage = { executions: 0, used: true, via: [...via].sort(compare) };
    } else if (!standalone && !included) {
      // An include runs inside another program. When that program is not in
      // the export, such as the SAP program around a user exit, nothing in the
      // usage data can be tied to the include.
      result.usage.unmeasured = "an include whose including program is not in the export";
    }
  }
}

function usageWarnings(usage: UsageData, match: UsageMatch): string[] {
  const warnings: string[] = [];
  const format = match.hints.length > 0 ? ` Of the unmatched custom names, ${match.hints.join("; ")}.` : "";
  if (match.matchedKeys === 0) {
    warnings.push(
      `The usage file was ignored: none of its ${match.keys} names matches a scanned object, so there is no split into code seen running and code not seen. ` +
        `Check that the usage file and the source export come from the same system.${format}`,
    );
    return warnings;
  }
  const rate = match.matchedKeys / (match.matchedKeys + match.unmatchedCustomKeys);
  if (rate < LOW_MATCH_RATE) {
    warnings.push(
      `Only ${match.matchedKeys} of the ${match.matchedKeys + match.unmatchedCustomKeys} custom names in the usage file match a scanned object. ` +
        `Code listed as not seen running may simply be missing from the export or named differently in the usage file.${format}`,
    );
  } else if (format) {
    warnings.push(`${match.unmatchedCustomKeys} custom names in the usage file match no scanned object.${format}`);
  }
  if (usage.windowDays === undefined) {
    warnings.push("The usage file does not state how long usage was collected. Code that runs once a year is missing from a window shorter than 13 months.");
  } else if (usage.windowDays < FULL_YEAR_WINDOW_DAYS) {
    warnings.push(`Usage was collected for ${usage.windowDays} days. That is shorter than 13 months, so year-end and other rarely run code can be missing from it.`);
  }
  return warnings;
}

function summarize(objects: readonly ObjectResult[], usage: UsageData | undefined, match: UsageMatch | undefined, files: Summary["files"]): Summary {
  const bySeverity: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  const byRule: Record<string, number> = {};
  let effortAll: EffortRange = ZERO;
  let effortUsed: EffortRange = ZERO;
  let effortUnused: EffortRange = ZERO;
  let effortUnmeasured: EffortRange = ZERO;
  let usedObjects = 0;
  let unmeasuredObjects = 0;

  for (const obj of objects) {
    for (const finding of obj.findings) {
      bySeverity[finding.severity]++;
      byRule[finding.rule] = (byRule[finding.rule] ?? 0) + 1;
    }
    effortAll = addEffort(effortAll, obj.effort);
    if (!obj.usage) continue;
    if (obj.usage.used) {
      usedObjects++;
      effortUsed = addEffort(effortUsed, obj.effort);
    } else if (obj.usage.unmeasured) {
      unmeasuredObjects++;
      effortUnmeasured = addEffort(effortUnmeasured, obj.effort);
    } else {
      effortUnused = addEffort(effortUnused, obj.effort);
    }
  }

  const sum = (pick: (o: ObjectResult) => number) => objects.reduce((total, o) => total + pick(o), 0);
  const summary: Summary = {
    files,
    objects: objects.length,
    objectsWithFindings: objects.filter((o) => o.findings.length > 0).length,
    objectsWithEffort: objects.filter((o) => o.effort.likely > 0).length,
    lines: sum((o) => o.lines),
    statements: sum((o) => o.statements),
    unparsedStatements: sum((o) => o.unparsedStatements),
    findings: sum((o) => o.findings.length),
    bySeverity,
    byRule,
    effortAll: roundRange(effortAll),
  };
  if (usage && match) {
    const split = match.matchedKeys > 0;
    summary.usage = {
      source: usage.source,
      windowDays: usage.windowDays,
      rows: usage.rows,
      keys: match.keys,
      matchedKeys: match.matchedKeys,
      unmatchedCustomKeys: match.unmatchedCustomKeys,
      unmatchedExamples: match.unmatchedExamples,
      matchedBy: match.byKind,
      split,
      usedObjects,
      unusedObjects: split ? objects.length - usedObjects - unmeasuredObjects : 0,
      unmeasuredObjects,
      effortUsed: roundRange(effortUsed),
      effortUnused: roundRange(effortUnused),
      effortUnmeasured: roundRange(effortUnmeasured),
    };
  }
  return summary;
}

function roundRange(range: EffortRange): EffortRange {
  const r = (n: number) => Math.round(n * 10) / 10;
  return { low: r(range.low), likely: r(range.likely), high: r(range.high) };
}

/**
 * Hands the files to the parser and groups the parsed code into units.
 *
 * Every input file ends up in exactly one of two places: in a unit, or in
 * `skipped` with the reason. Nothing is dropped silently.
 */
function load(files: readonly SourceFile[], skipped: SkippedFile[]): Unit[] {
  const registry = new abaplint.Registry(abaplint.Config.getDefault());
  /** Name the file has in the parser's registry → the path the user knows it by. */
  const pathOf = new Map<string, string>();
  /** Stand-in program name → the object a fragment belongs to. */
  const fragments = new Map<string, { type: string; name: string }>();
  /** Object → the folder its files were first seen in. */
  const folderOf = new Map<string, string>();

  const ordered = [...files].sort((a, b) => compare(a.filename, b.filename));
  for (const file of ordered) {
    const path = file.filename.replaceAll("\\", "/");
    const base = basename(path).toLowerCase();
    if (!base.endsWith(".abap")) {
      skipped.push({ file: path, reason: "not an .abap file" });
      continue;
    }
    if (file.raw.includes("\u0000")) {
      skipped.push({ file: path, reason: "not UTF-8 text (it looks like UTF-16); save it as UTF-8" });
      continue;
    }
    const placement = place(path);
    // abapGit keeps all files of an object in one folder, and an object name is
    // unique in a system. The same object in a second folder is therefore
    // another system or another copy. Mixing the two would report code that
    // exists nowhere, so only the first folder is analysed.
    const folder = path.slice(0, path.length - basename(path).length).replace(/\/$/, "");
    const object = `${placement.type}:${placement.name}`;
    const owner = folderOf.get(object);
    if (owner === undefined) {
      folderOf.set(object, folder);
    } else if (owner !== folder) {
      skipped.push({
        file: path,
        reason: `another copy of ${placement.type} ${placement.name} is in ${owner === "" ? "the top folder" : owner} and was analysed; scan each system or copy on its own`,
      });
      continue;
    }
    let registryName: string;
    if (placement.kind === "native") {
      registryName = placement.registryName;
    } else {
      const standIn = `zapscope_fragment_${fragments.size + 1}`;
      fragments.set(standIn.toUpperCase(), { type: placement.type, name: placement.name });
      registryName = `${standIn}.prog.abap`;
    }
    const clash = pathOf.get(registryName);
    if (clash !== undefined) {
      // `zfoo.abap` and `zfoo.prog.abap` are the same program to the parser.
      skipped.push({ file: path, reason: `names the same object as ${clash}, which was analysed` });
      continue;
    }
    try {
      registry.addFile(new abaplint.MemoryFile(registryName, file.raw.replace(/^﻿/, "")));
      pathOf.set(registryName, path);
    } catch (error) {
      skipped.push({ file: path, reason: `the parser rejected it: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  registry.parse();

  const units = new Map<string, Unit>();
  const placed = new Set<string>();
  for (const obj of registry.getObjects()) {
    if (!(obj instanceof abaplint.ABAPObject)) continue;
    const fragment = obj.getType() === "PROG" ? fragments.get(obj.getName().toUpperCase()) : undefined;
    const type = fragment?.type ?? obj.getType();
    const name = fragment?.name ?? obj.getName().toUpperCase();
    // A fragment of type PROG must not be merged into a real program of the same name.
    const key = `${fragment ? "fragment" : "native"}:${type}:${name}`;
    for (const abap of obj.getABAPFiles()) {
      const path = pathOf.get(abap.getFilename());
      if (path === undefined || placed.has(path)) continue;
      placed.add(path);
      const unit = units.get(key) ?? { type, name, files: [] };
      unit.files.push({ path, abap });
      units.set(key, unit);
    }
  }
  for (const path of pathOf.values()) {
    if (!placed.has(path)) skipped.push({ file: path, reason: "the parser did not recognise it as ABAP source of a known object type" });
  }
  for (const unit of units.values()) unit.files.sort((a, b) => compare(a.path, b.path));
  return [...units.values()];
}

export function analyze(files: readonly SourceFile[], options: AnalyzeOptions = {}): AnalysisResult {
  const skippedFiles: SkippedFile[] = [...(options.skipped ?? [])];
  const units = load(files, skippedFiles);
  skippedFiles.sort((a, b) => compare(a.file, b.file));

  const effort = options.effort ?? DEFAULT_EFFORT;
  const merged = options.catalog ? mergeCatalog(options.catalog) : undefined;
  const catalog = merged?.catalog ?? BUILT_IN;
  const analyzed = units.map((unit) => analyzeUnit(unit, effort, catalog));
  const objects = analyzed.map((a) => a.result);
  const warnings: string[] = [];

  const found = files.length + (options.skipped?.length ?? 0);
  const analysed = objects.reduce((total, o) => total + o.files.length, 0);
  if (found !== analysed + skippedFiles.length) {
    warnings.push(`File accounting does not add up: ${found} found, ${analysed} analysed, ${skippedFiles.length} skipped. This is a bug in ${TOOL_NAME}; do not rely on this report.`);
  }
  if (skippedFiles.length > 0) {
    warnings.push(`${skippedFiles.length} of ${found} source files were not analysed. Findings in them are missing from this report. The files and reasons are listed under “Files that were not analysed”.`);
  }

  let match: UsageMatch | undefined;
  if (options.usage) {
    match = matchUsage(options.usage, objectIndex(analyzed, options.transactions));
    // A usage file in which nothing matches says nothing about this code. Splitting by it would mark everything as not running.
    if (match.matchedKeys > 0) applyUsage(analyzed, match);
    warnings.push(...usageWarnings(options.usage, match));
  }
  objects.sort((a, b) => b.effort.likely - a.effort.likely || compare(a.name, b.name) || compare(a.type, b.type));

  return {
    meta: {
      tool: TOOL_NAME,
      toolVersion: TOOL_VERSION,
      parserVersion: abaplint.Registry.abaplintVersion(),
      generatedAt: (options.now ?? new Date()).toISOString(),
      input: options.input ?? "",
      catalog: {
        ...catalogSize(catalog),
        ...(options.catalog && merged
          ? { user: { file: options.catalog.file, rows: options.catalog.rows, added: merged.added, alreadyKnown: merged.alreadyKnown, unsupported: options.catalog.unsupported } }
          : {}),
      },
      effort: effortWeights(effort),
      effortIsDefault: isDefaultEffort(effort),
    },
    summary: summarize(objects, options.usage, match, { found, analysed, skipped: skippedFiles.length }),
    objects,
    skippedFiles,
    warnings,
  };
}
