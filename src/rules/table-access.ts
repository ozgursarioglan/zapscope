import * as abaplint from "@abaplint/core";
import { TABLES } from "../catalog/tables.js";
import { resolve, type Operand, type Rule, type RuleContext, type Statement } from "./rule.js";

const { Statements, Expressions } = abaplint;

function isWrite(st: Statement): boolean {
  const type = st.get();
  return (
    type instanceof Statements.InsertDatabase ||
    type instanceof Statements.UpdateDatabase ||
    type instanceof Statements.ModifyDatabase ||
    type instanceof Statements.DeleteDatabase
  );
}

/**
 * The table an Open SQL statement names. `FROM ('BSIS')` and `FROM (gc_table)`
 * are resolved where the object's source gives the name; undefined means the
 * name is only known at run time.
 */
function tableName(text: string, context: RuleContext): Operand | undefined {
  const dynamic = /^\(\s*(.+?)\s*\)$/.exec(text);
  if (!dynamic) return { value: text.toUpperCase(), certain: true };
  return dynamic[1] ? resolve(dynamic[1], context) : undefined;
}

/** Reads and writes of tables whose role changed in S/4HANA. */
export const tableAccess: Rule = {
  id: "table-access",
  title: "Access to a table that changed in S/4HANA",
  run(statements, report, context) {
    for (const st of statements) {
      const tables = st.findAllExpressions(Expressions.DatabaseTable);
      if (tables.length === 0) continue;
      const write = isWrite(st);

      tables.forEach((expr, index) => {
        const table = tableName(expr.concatTokens(), context);
        const entry = table ? TABLES[table.value] : undefined;
        if (!table || !entry) return;
        // In a write statement the first table is the target; any further
        // tables come from a subquery and are only read.
        const access = write && index === 0 ? "write" : "read";
        const severity = entry[access];
        if (severity === "none") return;
        // Some changes only concern single fields. Without type information the
        // best available test is whether the statement names one of them.
        if (entry.fields && !new RegExp(String.raw`\b(?:${entry.fields.join("|")})\b`, "i").test(st.concatTokens())) return;
        const consequence = access === "write" ? entry.onWrite : entry.onRead;
        report({
          severity,
          confidence: table.certain && !entry.fields ? "high" : "medium",
          statement: st,
          target: table.value,
          note: entry.note,
          verified: entry.verified,
          message: `${access === "write" ? "Writes to" : "Reads from"} ${table.value}. ${entry.change}${consequence ? ` ${consequence}` : ""}`,
        });
      });
    }
  },
};

/**
 * Open SQL with a table name that is only known at run time. The other rules
 * cannot see which table is accessed, so the statement needs a manual look.
 */
export const dynamicSql: Rule = {
  id: "dynamic-sql",
  title: "Table name decided at run time",
  run(statements, report, context) {
    for (const st of statements) {
      const dynamic = st.findAllExpressions(Expressions.DatabaseTable).some((expr) => tableName(expr.concatTokens(), context) === undefined);
      if (!dynamic) continue;
      report({
        severity: "info",
        statement: st,
        message: "The table name is decided at run time, so this statement was not checked. Review it by hand.",
      });
    }
  },
};
