import { SEVERITIES, type Severity } from "../model.js";
import { dataLines, findHeader, heading, splitRows } from "../table.js";
import { FUNCTIONS, type FunctionEntry } from "./functions.js";
import { TABLES, type TableEntry } from "./tables.js";
import { TRANSACTIONS, type TransactionEntry } from "./transactions.js";

/** What the catalog rules check the code against. */
export interface Catalog {
  tables: Readonly<Record<string, TableEntry>>;
  transactions: Readonly<Record<string, TransactionEntry>>;
  functions: Readonly<Record<string, FunctionEntry>>;
}

export const BUILT_IN: Catalog = { tables: TABLES, transactions: TRANSACTIONS, functions: FUNCTIONS };

/** What was read from a catalog file the user supplied. */
export interface UserCatalog {
  file: string;
  /** Data rows in the file. */
  rows: number;
  tables: Record<string, TableEntry>;
  transactions: Record<string, TransactionEntry>;
  functions: Record<string, FunctionEntry>;
  /** Rows per object type that no rule can check, such as data elements. */
  unsupported: Record<string, number>;
}

/** Column headings as `heading()` reduces them. */
const COLUMN_NAMES = {
  type: ["type", "objecttype", "objtype", "object"],
  name: ["name", "objectname", "objname"],
  note: ["note", "sapnote", "notenumber"],
  severity: ["severity"],
  text: ["text", "title", "description", "change"],
  area: ["area", "component", "applicationcomponent"],
} as const;

/** Object types as the ABAP repository names them, and the rule that can check each. */
const KIND: Readonly<Record<string, "table" | "transaction" | "function">> = {
  TABL: "table",
  TABLE: "table",
  VIEW: "table",
  TRAN: "transaction",
  TCODE: "transaction",
  TRANSACTION: "transaction",
  FUNC: "function",
  FUNCTION: "function",
  FM: "function",
};

const DEFAULT_SEVERITY: Severity = "medium";
const DEFAULT_AREA = "Your catalog file";

/**
 * Reads a catalog file: one row per SAP object that changed.
 *
 *   object_type,object_name,note,severity,text
 *   TABL,VBUK,2198647,high,Status table eliminated
 *   TRAN,XD01,2265093,,Replaced by BP
 *   FUNC,SD_VBUK_READ,2198647
 *
 * Only `object_type` and `object_name` are required. Rows for tables, views,
 * transactions and function modules are used; rows of other types are counted
 * and reported, because no rule can check them.
 */
export function parseCatalog(raw: string, filename: string): UserCatalog {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const fail = (message: string): never => {
    throw new Error(`Catalog file ${filename}: ${message}`);
  };
  if (raw.startsWith("PK\u0003\u0004")) {
    fail("this is a ZIP archive. The layout of SAP's Simplification Database download is not public and is not read yet; export the entries as a list with the columns object_type and object_name.");
  }
  if (raw.includes("\u0000")) fail("not UTF-8 text (it looks like UTF-16). Save it as UTF-8.");
  const lines = dataLines(raw.replace(/^﻿/, ""));
  if (lines.length === 0) fail("the file is empty");

  const named = (cells: readonly string[], names: readonly string[]) => cells.findIndex((cell) => names.includes(cell));
  const header = findHeader(lines, (cells) => named(cells, COLUMN_NAMES.type) !== -1 && named(cells, COLUMN_NAMES.name) !== -1);
  if (!header) {
    return fail(`no header row found. It needs a type column (${COLUMN_NAMES.type.join(", ")}) and a name column (${COLUMN_NAMES.name.join(", ")}).`);
  }
  const column = {
    type: named(header.cells, COLUMN_NAMES.type),
    name: named(header.cells, COLUMN_NAMES.name),
    note: named(header.cells, COLUMN_NAMES.note),
    severity: named(header.cells, COLUMN_NAMES.severity),
    text: named(header.cells, COLUMN_NAMES.text),
    area: named(header.cells, COLUMN_NAMES.area),
  };
  let rows;
  try {
    rows = splitRows(lines.slice(header.index + 1), header.delimiter).filter((row) => row.cells.map(heading).join("|") !== header.cells.join("|"));
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  if (rows.length === 0) fail("the file has a header but no data rows");

  const result: UserCatalog = { file: base, rows: rows.length, tables: {}, transactions: {}, functions: {}, unsupported: {} };
  const source = `catalog file ${base}`;
  for (const row of rows) {
    const cell = (index: number): string => (index === -1 ? "" : (row.cells[index] ?? ""));
    const type = cell(column.type).toUpperCase();
    const name = cell(column.name).toUpperCase();
    if (type === "") fail(`line ${row.number}: no object type`);
    if (name === "") fail(`line ${row.number}: no object name`);
    const severityText = cell(column.severity).toLowerCase();
    if (severityText !== "" && !(SEVERITIES as readonly string[]).includes(severityText)) {
      fail(`line ${row.number}: severity "${severityText}" is not one of ${SEVERITIES.join(", ")}`);
    }
    const severity = severityText === "" ? DEFAULT_SEVERITY : (severityText as Severity);
    const note = cell(column.note) || undefined;
    const text = cell(column.text);
    const change = text === "" ? "Your catalog file lists this object as changed." : /[.!?]$/.test(text) ? text : `${text}.`;
    const advice = note ? `See SAP Note ${note}.` : "Look the object up in the source of your catalog file.";
    const area = cell(column.area) || DEFAULT_AREA;
    const kind = KIND[type];
    if (kind === "table") {
      result.tables[name] = { area, read: severity, write: severity, change, onRead: advice, onWrite: advice, note, source, verified: "user" };
    } else if (kind === "transaction") {
      result.transactions[name] = {
        area,
        change,
        advice,
        call: severity,
        // Batch input fills the screens of the transaction field by field, so any change to them breaks it.
        batchInput: "high",
        note,
        source,
        verified: "user",
      };
    } else if (kind === "function") {
      result.functions[name] = { area, severity, change, advice, note, source, verified: "user" };
    } else {
      result.unsupported[type] = (result.unsupported[type] ?? 0) + 1;
    }
  }
  return result;
}

export interface MergedCatalog {
  catalog: Catalog;
  /** Entries of the file that were added. */
  added: number;
  /** Entries of the file for an object the built-in catalog already describes. The built-in entry is kept: it tells reads from writes. */
  alreadyKnown: number;
}

/** The built-in catalog plus the entries of the user's file for objects it does not know. */
export function mergeCatalog(user: UserCatalog): MergedCatalog {
  let added = 0;
  let alreadyKnown = 0;
  const merge = <T>(builtIn: Readonly<Record<string, T>>, extra: Record<string, T>): Record<string, T> => {
    const merged: Record<string, T> = { ...builtIn };
    for (const [name, entry] of Object.entries(extra)) {
      if (name in builtIn) {
        alreadyKnown++;
      } else {
        merged[name] = entry;
        added++;
      }
    }
    return merged;
  };
  const catalog: Catalog = {
    tables: merge(TABLES, user.tables),
    transactions: merge(TRANSACTIONS, user.transactions),
    functions: merge(FUNCTIONS, user.functions),
  };
  return { catalog, added, alreadyKnown };
}
