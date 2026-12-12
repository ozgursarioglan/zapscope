#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyze, type SourceFile } from "./analyze.js";
import { parseCatalog } from "./catalog/index.js";
import { mergeEffortConfig } from "./effort.js";
import type { EffortRange, SkippedFile } from "./model.js";
import { renderCsv } from "./report/csv.js";
import { renderHtml } from "./report/html.js";
import { parseUsage } from "./usage.js";
import { TOOL_NAME, TOOL_VERSION } from "./version.js";

const HELP = `${TOOL_NAME} ${TOOL_VERSION}

Scans ABAP custom code for a known set of changes that a move to S/4HANA
requires, and prices fixing the flagged lines. Prototype: read the limits in
the report before using any number from it.

Usage:
  ${TOOL_NAME} <source-dir> [options]

  <source-dir>      Folder with ABAP source (*.abap) as abapGit or the zapscope
                    extractor writes it, searched recursively.

Options:
  --usage <file>    Usage data: an SCMON or SUSG list saved as text, a CSV with the
                    columns type,name,executions, or JSON.
  --usage-days <n>  How many days the usage data covers, when the file does not say.
  --catalog <file>  More SAP objects to look for: a CSV with the columns
                    object_type,object_name and optionally note,severity,text.
  --config <file>   JSON file overriding the effort weights.
  --out <dir>       Where to write the report. Default: ./${TOOL_NAME}-report
  --version         Show the version.
  --help            Show this text.
`;

const SKIP_DIRS = new Set(["node_modules", ".git"]);
const TRANSACTIONS_FILE = "zapscope-transactions.tsv";

/** A problem with what the user passed in. Reported in one line, without a stack trace. */
class InputError extends Error {}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** abapGit writes a transaction as `<code>.tran.xml`; the program it starts is in PGMNA. */
function transactionOf(xml: string): [string, string] | undefined {
  const code = /<TCODE>([^<]+)<\/TCODE>/.exec(xml)?.[1]?.trim().toUpperCase();
  const program = /<PGMNA>([^<]+)<\/PGMNA>/.exec(xml)?.[1]?.trim().toUpperCase();
  return code && program ? [code, program] : undefined;
}

function collect(dir: string, root: string, files: SourceFile[], skipped: SkippedFile[], transactions: Map<string, string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const path = join(dir, entry.name);
    const shown = relative(root, path);
    const isAbap = entry.name.toLowerCase().endsWith(".abap");
    if (entry.isSymbolicLink()) {
      // Following links can leave the folder or loop. Say so instead of dropping what is behind them.
      if (isAbap || statSync(path, { throwIfNoEntry: false })?.isDirectory()) skipped.push({ file: shown, reason: "symbolic link, not followed" });
    } else if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      try {
        collect(path, root, files, skipped, transactions);
      } catch (error) {
        skipped.push({ file: shown, reason: `folder could not be read: ${describe(error)}` });
      }
    } else if (entry.isFile() && isAbap) {
      try {
        files.push({ filename: shown, raw: readFileSync(path, "utf8") });
      } catch (error) {
        skipped.push({ file: shown, reason: `could not be read: ${describe(error)}` });
      }
    } else if (entry.isFile() && entry.name.toLowerCase() === TRANSACTIONS_FILE) {
      // Written by the zapscope extractor: transaction code, tab, program.
      try {
        for (const line of readFileSync(path, "utf8").split(/\r?\n/).slice(1)) {
          const [code, program] = line.split("\t").map((cell) => cell.trim().toUpperCase());
          if (code && program) transactions.set(code, program);
        }
      } catch {
        // As below: the transactions stay unmatched, which the report states.
      }
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".tran.xml")) {
      // Only used to tie usage rows that name a transaction to its program. Not source, so not counted as a file.
      try {
        const found = transactionOf(readFileSync(path, "utf8"));
        if (found) transactions.set(found[0], found[1]);
      } catch {
        // Without the definition the transaction stays unmatched, which the report states.
      }
    }
  }
}

function readInput(path: string, what: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new InputError(`Cannot read the ${what} ${path}: ${describe(error)}`);
  }
}

function range(effort: EffortRange): string {
  return `${Math.round(effort.low)}–${Math.round(effort.high)} h`;
}

function main(): number {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        usage: { type: "string" },
        "usage-days": { type: "string" },
        catalog: { type: "string" },
        config: { type: "string" },
        out: { type: "string" },
        version: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new InputError(`${describe(error)}\nRun ${TOOL_NAME} --help for the options.`);
  }
  const { values, positionals } = parsed;

  if (values.version) {
    process.stdout.write(`${TOOL_NAME} ${TOOL_VERSION}\n`);
    return 0;
  }
  if (values.help || positionals.length !== 1) {
    process.stdout.write(HELP);
    return values.help ? 0 : 2;
  }

  const source = resolve(positionals[0] as string);
  if (!statSync(source, { throwIfNoEntry: false })?.isDirectory()) throw new InputError(`Not a directory: ${source}`);

  // Read the usage and config files first: a mistake in them should stop the run before the long part.
  let usage;
  let effort;
  let catalog;
  try {
    catalog = values.catalog ? parseCatalog(readInput(values.catalog, "catalog file"), values.catalog) : undefined;
    usage = values.usage ? parseUsage(readInput(values.usage, "usage file"), values.usage) : undefined;
    const days = values["usage-days"];
    if (days !== undefined) {
      if (!usage) throw new Error("--usage-days needs --usage");
      if (!/^[1-9]\d*$/.test(days)) throw new Error(`--usage-days: expected a whole number of days above 0, got "${days}"`);
      usage.windowDays = Number(days);
    }
    if (values.config) {
      let json: unknown;
      try {
        json = JSON.parse(readInput(values.config, "config file"));
      } catch (error) {
        if (error instanceof InputError) throw error;
        throw new Error(`Effort config ${values.config}: not valid JSON (${describe(error)})`);
      }
      effort = mergeEffortConfig(json);
    }
  } catch (error) {
    throw new InputError(describe(error));
  }

  const files: SourceFile[] = [];
  const skipped: SkippedFile[] = [];
  const transactions = new Map<string, string>();
  collect(source, source, files, skipped, transactions);
  if (files.length === 0) throw new InputError(`No .abap files found under ${source}`);

  // The folder name only: the report is shared, and the full path says who ran it and where.
  const result = analyze(files, { usage, effort, input: basename(source), skipped, transactions, catalog });

  const outDir = resolve(values.out ?? `${TOOL_NAME}-report`);
  try {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "report.html"), renderHtml(result));
    writeFileSync(join(outDir, "report.json"), JSON.stringify(result, null, 2));
    writeFileSync(join(outDir, "findings.csv"), renderCsv(result));
  } catch (error) {
    throw new InputError(`Cannot write the report to ${outDir}: ${describe(error)}`);
  }

  const s = result.summary;
  const lines = [
    `${s.files.found} source files found: ${s.files.analysed} analysed, ${s.files.skipped} not analysed`,
    `${s.objects} objects, ${s.lines} lines`,
    `${s.findings} findings in ${s.objectsWithFindings} objects: ${s.bySeverity.high} high, ${s.bySeverity.medium} medium, ${s.bySeverity.low} low, ${s.bySeverity.info} info`,
    `Code-fix effort for the flagged lines, all scanned code: ${range(s.effortAll)}`,
    `  Lower bound, not a project estimate: a catalog of ${result.meta.catalog.tables} tables, ${result.meta.catalog.transactions} transaction codes and ${result.meta.catalog.functions} function modules, no testing or redesign.`,
  ];
  if (s.usage?.split) {
    lines.push(`Code-fix effort, code seen running: ${range(s.usage.effortUsed)} (${s.usage.usedObjects} of ${s.objects} objects)`);
    lines.push(`  Usage file: ${s.usage.rows} rows, ${s.usage.matchedKeys} of ${s.usage.keys} names match a scanned object.`);
  }
  if (s.unparsedStatements > 0) lines.push(`${s.unparsedStatements} of ${s.statements} statements could not be parsed`);
  lines.push(`Report: ${join(outDir, "report.html")}`);
  process.stdout.write(`${lines.join("\n")}\n`);
  for (const warning of result.warnings) process.stderr.write(`WARNING: ${warning}\n`);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (!(error instanceof InputError)) throw error;
  process.stderr.write(`${TOOL_NAME}: ${error.message}\n`);
  process.exitCode = 2;
}
