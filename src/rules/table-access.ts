import * as abaplint from "@abaplint/core";
import { TABLES } from "../catalog/tables.js";
import type { Rule, Statement } from "./rule.js";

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

/** Reads and writes of tables whose role changed in S/4HANA. */
export const tableAccess: Rule = {
  id: "table-access",
  title: "Access to a table that changed in S/4HANA",
  run(statements, report) {
    for (const st of statements) {
      const tables = st.findAllExpressions(Expressions.DatabaseTable);
      if (tables.length === 0) continue;
      const write = isWrite(st);

      tables.forEach((expr, index) => {
        const name = expr.concatTokens().toUpperCase();
        const entry = TABLES[name];
        if (!entry) return;
        // In a write statement the first table is the target; any further
        // tables come from a subquery and are only read.
        const access = write && index === 0 ? "write" : "read";
        const severity = entry[access];
        if (severity === "none") return;
        const replacement = entry.replacement ? ` Use ${entry.replacement}.` : "";
        report({
          severity,
          statement: st,
          target: name,
          note: entry.note,
          message: `${access === "write" ? "Writes to" : "Reads from"} ${name}. ${entry.change}${replacement}`,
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
  run(statements, report) {
    for (const st of statements) {
      const dynamic = st
        .findAllExpressions(Expressions.DatabaseTable)
        .some((expr) => expr.concatTokens().startsWith("("));
      if (!dynamic) continue;
      report({
        severity: "info",
        statement: st,
        message: "The table name is decided at run time, so this statement was not checked. Review it by hand.",
      });
    }
  },
};
