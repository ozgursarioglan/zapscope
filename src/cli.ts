#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyze, type SourceFile } from "./analyze.js";
import { mergeEffortConfig, type EffortConfig } from "./effort.js";
import type { EffortRange } from "./model.js";
import { renderCsv } from "./report/csv.js";
import { renderHtml } from "./report/html.js";
import { parseUsage } from "./usage.js";
import { TOOL_NAME, TOOL_VERSION } from "./version.js";

const HELP = `${TOOL_NAME} ${TOOL_VERSION}

Scans ABAP custom code for changes needed before a move to S/4HANA and
estimates the effort.

Usage:
  ${TOOL_NAME} <source-dir> [options]

  <source-dir>      Folder with ABAP source in abapGit layout (*.abap), searched recursively.

Options:
  --usage <file>    Usage data (JSON or CSV: type,name,executions).
  --config <file>   JSON file overriding the effort weights.
  --out <dir>       Where to write the report. Default: ./${TOOL_NAME}-report
  --help            Show this text.
`;

const SKIP_DIRS = new Set(["node_modules", ".git"]);

function collect(dir: string, root: string, out: SourceFile[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collect(path, root, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".abap")) {
      out.push({ filename: relative(root, path), raw: readFileSync(path, "utf8") });
    }
  }
}

function range(effort: EffortRange): string {
  return `${Math.round(effort.low)}–${Math.round(effort.high)} h`;
}

function main(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      usage: { type: "string" },
      config: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help || positionals.length !== 1) {
    process.stdout.write(HELP);
    return values.help ? 0 : 2;
  }

  const source = resolve(positionals[0] as string);
  if (!statSync(source, { throwIfNoEntry: false })?.isDirectory()) {
    process.stderr.write(`Not a directory: ${source}\n`);
    return 2;
  }

  const files: SourceFile[] = [];
  collect(source, source, files);
  if (files.length === 0) {
    process.stderr.write(`No .abap files found under ${source}\n`);
    return 2;
  }

  const usage = values.usage ? parseUsage(readFileSync(values.usage, "utf8"), values.usage) : undefined;
  const effort = mergeEffortConfig(values.config ? (JSON.parse(readFileSync(values.config, "utf8")) as Partial<EffortConfig>) : undefined);

  const { warnings, ...result } = analyze(files, { usage, effort, input: source });

  const outDir = resolve(values.out ?? `${TOOL_NAME}-report`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "report.html"), renderHtml(result, warnings));
  writeFileSync(join(outDir, "report.json"), JSON.stringify({ ...result, warnings }, null, 2));
  writeFileSync(join(outDir, "findings.csv"), renderCsv(result));

  const s = result.summary;
  const lines = [
    `${s.objects} objects, ${s.lines} lines, ${files.length} files`,
    `${s.findings} findings in ${s.objectsWithFindings} objects: ${s.bySeverity.high} high, ${s.bySeverity.medium} medium, ${s.bySeverity.low} low, ${s.bySeverity.info} info`,
    `Estimated effort, all code: ${range(s.effortAll)}`,
  ];
  if (s.usage) {
    lines.push(`Estimated effort, code seen running: ${range(s.usage.effortUsed)} (${s.usage.usedObjects} of ${s.objects} objects)`);
  }
  if (s.unparsedStatements > 0) lines.push(`${s.unparsedStatements} of ${s.statements} statements could not be parsed`);
  if (warnings.length > 0) lines.push(`${warnings.length} files skipped, see the report`);
  lines.push(`Report: ${join(outDir, "report.html")}`);
  process.stdout.write(`${lines.join("\n")}\n`);
  return 0;
}

process.exitCode = main();
