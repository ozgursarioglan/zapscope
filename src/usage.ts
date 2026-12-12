import type { UsageData } from "./model.js";
import { dataLines, detectDelimiter, findHeader, heading, splitRows } from "./table.js";

/**
 * Usage data says how often each object ran in production.
 *
 * JSON:
 *   { "source": "SCMON", "windowDays": 365,
 *     "objects": [{ "type": "PROG", "name": "ZFOO", "executions": 12 }] }
 *
 * CSV with a header row naming the columns (any order, extra columns ignored):
 *   type,name,executions
 *   PROG,ZFOO,12
 *
 * The header may also use the column names of SCMON and SUSG (OBJECT or
 * OBJ_TYPE, OBJ_NAME, PROGNAME, COUNTER), and the file may be the text export
 * of an ALV list. Which object a name stands for is worked out in
 * `usage-match.ts`, because that needs the scanned code.
 *
 * CSV without a header: exactly the columns type,name,executions. `type` may be empty.
 *
 * Anything that cannot be read exactly is an error. A usage file that is read
 * wrongly makes running code look unused, so there is no guessing here.
 */
export function parseUsage(raw: string, filename: string): UsageData {
  if (raw.includes("\u0000")) throw new Error(`Usage file ${filename}: not UTF-8 text (it looks like UTF-16). Save it as UTF-8.`);
  const text = raw.replace(/^﻿/, "");
  if (text.trim() === "") throw new Error(`Usage file ${filename}: the file is empty`);
  try {
    return filename.toLowerCase().endsWith(".json") || text.trimStart().startsWith("{") ? parseJson(text) : parseCsv(text);
  } catch (error) {
    throw new Error(`Usage file ${filename}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function usageKey(type: string | undefined, name: string): string {
  return `${type ? type.trim().toUpperCase() : "*"}:${name.trim().toUpperCase()}`;
}

function add(map: Map<string, number>, type: string | undefined, name: string, executions: number): string {
  const k = usageKey(type, name);
  map.set(k, (map.get(k) ?? 0) + executions);
  return k;
}

function parseJson(text: string): UsageData {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("expected a JSON object");
  const { source, windowDays, objects } = data as { source?: unknown; windowDays?: unknown; objects?: unknown };
  if (source !== undefined && typeof source !== "string") throw new Error('"source" must be text');
  if (windowDays !== undefined && (typeof windowDays !== "number" || !Number.isInteger(windowDays) || windowDays <= 0)) {
    throw new Error(`"windowDays" must be a whole number of days above 0, got ${JSON.stringify(windowDays)}`);
  }
  if (!Array.isArray(objects)) throw new Error('needs an "objects" list');
  const executions = new Map<string, number>();
  objects.forEach((row: unknown, index: number) => {
    const at = `objects[${index}]`;
    if (typeof row !== "object" || row === null) throw new Error(`${at}: expected an object`);
    const entry = row as { type?: unknown; name?: unknown; executions?: unknown };
    if (typeof entry.name !== "string" || entry.name.trim() === "") throw new Error(`${at}: needs a "name"`);
    if (entry.type !== undefined && typeof entry.type !== "string") throw new Error(`${at}: "type" must be text`);
    if (typeof entry.executions !== "number" || !Number.isInteger(entry.executions) || entry.executions < 0) {
      throw new Error(`${at}: "executions" must be a whole number of 0 or more, got ${JSON.stringify(entry.executions)}`);
    }
    add(executions, entry.type === "" ? undefined : entry.type, entry.name, entry.executions);
  });
  return { source, windowDays, rows: objects.length, executions, programs: new Map() };
}

/** Column headings as `heading()` reduces them. SCMON and SUSG name the columns OBJECT or OBJ_TYPE, OBJ_NAME, PROGNAME and COUNTER. */
const COLUMN_NAMES = {
  type: ["type", "object", "objtype", "objecttype", "objtyp", "objecttyp"],
  name: ["name", "objname", "objectname"],
  program: ["progname", "program", "programname", "mainprogram"],
  executions: ["executions", "counter", "count", "runs", "calls", "execcount", "executioncount", "numberofexecutions"],
} as const;

/**
 * A whole number. Thousands separators are accepted when every group has
 * exactly three digits: an execution count has no decimals, so `1,234` and
 * `1.234` can only mean 1234.
 */
function count(text: string, line: number): number {
  if (/^\d+$/.test(text)) return Number(text);
  const grouped = /^\d{1,3}(?:([.,'  ])\d{3})(?:\1\d{3})*$/.test(text);
  if (grouped) return Number(text.replace(/\D/g, ""));
  throw new Error(`line ${line}: execution count "${text}" is not a whole number`);
}

function parseCsv(text: string): UsageData {
  const lines = dataLines(text);
  const first = lines[0];
  if (!first) throw new Error("the file is empty");

  const named = (cells: readonly string[], names: readonly string[]) => cells.findIndex((cell) => names.includes(cell));
  // A usage list needs a count and something that names the code.
  const header = findHeader(
    lines,
    (cells) => named(cells, COLUMN_NAMES.executions) !== -1 && (named(cells, COLUMN_NAMES.name) !== -1 || named(cells, COLUMN_NAMES.program) !== -1),
  );

  let columns: { type: number; name: number; program: number; executions: number };
  let rows;
  if (header) {
    columns = {
      type: named(header.cells, COLUMN_NAMES.type),
      name: named(header.cells, COLUMN_NAMES.name),
      program: named(header.cells, COLUMN_NAMES.program),
      executions: named(header.cells, COLUMN_NAMES.executions),
    };
    // A printed list repeats its header on every page.
    rows = splitRows(lines.slice(header.index + 1), header.delimiter).filter((row) => row.cells.map(heading).join("|") !== header.cells.join("|"));
  } else {
    // No header. Only the documented three-column layout is accepted, so that a
    // different export format is rejected and not read with the wrong columns.
    const delimiter = detectDelimiter(first.text);
    const width = splitRows([first], delimiter)[0]?.cells.length ?? 0;
    const partial = findHeader(lines, (cells) => named(cells, COLUMN_NAMES.executions) !== -1 || named(cells, COLUMN_NAMES.name) !== -1);
    if (partial) {
      throw new Error(`line ${partial.number}: the header needs a name column (${COLUMN_NAMES.name.join(", ")}) and a count column (${COLUMN_NAMES.executions.join(", ")})`);
    }
    if (width !== 3) {
      throw new Error(
        `line ${first.number}: no header row found and the line has ${width} columns. ` +
          `Add a header naming the columns (type, name, executions) or use exactly three columns in that order.`,
      );
    }
    columns = { type: 0, name: 1, program: -1, executions: 2 };
    rows = splitRows(lines, delimiter);
  }

  const executions = new Map<string, number>();
  const programs = new Map<string, string>();
  for (const row of rows) {
    const program = columns.program === -1 ? "" : (row.cells[columns.program] ?? "");
    // SUSG lists the program that ran next to the object it belongs to. Without an object, the program is the name.
    const name = (columns.name === -1 ? "" : (row.cells[columns.name] ?? "")) || program;
    if (name === "") throw new Error(`line ${row.number}: no object name`);
    const type = columns.type === -1 ? "" : (row.cells[columns.type] ?? "");
    const key = add(executions, type === "" ? undefined : type, name, count(row.cells[columns.executions] ?? "", row.number));
    if (program !== "" && !programs.has(key)) programs.set(key, program.toUpperCase());
  }
  if (rows.length === 0) throw new Error("the file has a header but no data rows");
  return { rows: rows.length, executions, programs };
}

export function executionsOf(usage: UsageData, type: string, name: string): number {
  return (usage.executions.get(usageKey(type, name)) ?? 0) + (usage.executions.get(usageKey(undefined, name)) ?? 0);
}
