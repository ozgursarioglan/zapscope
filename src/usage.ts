import type { UsageData } from "./model.js";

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

function add(map: Map<string, number>, type: string | undefined, name: string, executions: number): void {
  const k = usageKey(type, name);
  map.set(k, (map.get(k) ?? 0) + executions);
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
  return { source, windowDays, rows: objects.length, executions };
}

const DELIMITERS = [";", "\t", "|", ","] as const;

const COLUMN_NAMES = {
  type: ["type", "object", "objtype", "obj_type", "object_type"],
  name: ["name", "obj_name", "objname", "object_name"],
  executions: ["executions", "counter", "count", "runs", "calls"],
} as const;

/** Splits one CSV line. Quoted cells may contain the delimiter; `""` is a quote. */
function splitLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (char === delimiter) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("a quoted cell is never closed");
  cells.push(cell.trim());
  return cells;
}

/** The delimiter that splits the first line into the most cells. Ties go to the earlier entry of DELIMITERS. */
function detectDelimiter(firstLine: string): string {
  let best: string = ",";
  let most = 0;
  for (const delimiter of DELIMITERS) {
    let cells = 0;
    try {
      cells = splitLine(firstLine, delimiter).length;
    } catch {
      // A broken quote: still pick this delimiter if it is the one in use, so the error names the right problem.
      cells = firstLine.split(delimiter).length;
    }
    if (cells > most) {
      best = delimiter;
      most = cells;
    }
  }
  return best;
}

function count(text: string, line: number): number {
  if (!/^\d+$/.test(text)) {
    const hint = /^\d{1,3}([.,' ]\d{3})+$/.test(text) ? " (remove the thousands separators)" : "";
    throw new Error(`line ${line}: execution count "${text}" is not a whole number${hint}`);
  }
  return Number(text);
}

function parseCsv(text: string): UsageData {
  const lines = text.split(/\r\n|\n|\r/).map((line, index) => ({ line, number: index + 1 })).filter(({ line }) => line.trim() !== "");
  const first = lines[0];
  if (!first) throw new Error("the file is empty");
  const delimiter = detectDelimiter(first.line);
  const split = (entry: { line: string; number: number }): string[] => {
    try {
      return splitLine(entry.line, delimiter);
    } catch (error) {
      throw new Error(`line ${entry.number}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const head = split(first).map((cell) => cell.toLowerCase());
  const find = (names: readonly string[]) => head.findIndex((cell) => names.includes(cell));
  let columns = { type: find(COLUMN_NAMES.type), name: find(COLUMN_NAMES.name), executions: find(COLUMN_NAMES.executions) };
  let rows = lines.slice(1);

  if (columns.name === -1 && columns.executions === -1) {
    // No header. Only the documented three-column layout is accepted, so that a
    // different export format is rejected and not read with the wrong columns.
    if (head.length !== 3) {
      throw new Error(
        `line ${first.number}: no header row found and the line has ${head.length} columns. ` +
          `Add a header naming the columns (type, name, executions) or use exactly three columns in that order.`,
      );
    }
    columns = { type: 0, name: 1, executions: 2 };
    rows = lines;
  } else if (columns.name === -1 || columns.executions === -1) {
    throw new Error(`line ${first.number}: the header needs a name column (${COLUMN_NAMES.name.join(", ")}) and a count column (${COLUMN_NAMES.executions.join(", ")})`);
  }

  const executions = new Map<string, number>();
  for (const entry of rows) {
    const cells = split(entry);
    const name = cells[columns.name] ?? "";
    if (name === "") throw new Error(`line ${entry.number}: no object name`);
    const type = columns.type === -1 ? "" : (cells[columns.type] ?? "");
    add(executions, type === "" ? undefined : type, name, count(cells[columns.executions] ?? "", entry.number));
  }
  if (rows.length === 0) throw new Error("the file has a header but no data rows");
  return { rows: rows.length, executions };
}

export function executionsOf(usage: UsageData, type: string, name: string): number {
  return (usage.executions.get(usageKey(type, name)) ?? 0) + (usage.executions.get(usageKey(undefined, name)) ?? 0);
}
