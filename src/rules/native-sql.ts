import * as abaplint from "@abaplint/core";
import type { Rule } from "./rule.js";

const { Statements, Expressions } = abaplint;

const NOTE = "1912445";
const ADBC_CLASS = /^cl_sql_(statement|prepared_statement|connection)$/i;

/** SQL that bypasses Open SQL and is sent to the database as written. */
export const nativeSql: Rule = {
  id: "native-sql",
  title: "Native SQL",
  run(statements, report) {
    let adbcReported = false;
    for (const st of statements) {
      if (st.get() instanceof Statements.ExecSQL) {
        report({
          severity: "medium",
          statement: st,
          note: NOTE,
          message: "EXEC SQL sends database-specific SQL. Check that it is valid on HANA, or rewrite it in Open SQL.",
        });
        continue;
      }
      // One finding per file is enough to send someone to look at it.
      if (!adbcReported && st.getTokens().some((token) => ADBC_CLASS.test(token.getStr()))) {
        adbcReported = true;
        report({
          severity: "medium",
          confidence: "medium",
          statement: st,
          note: NOTE,
          message: "Uses ADBC (CL_SQL_*) to run SQL built at run time. Check every statement it sends for database-specific syntax.",
        });
      }
    }
  },
};

/** Optimizer hints written for the old database. */
export const dbHints: Rule = {
  id: "db-hint",
  title: "Database hint",
  run(statements, report) {
    for (const st of statements) {
      const hint = st.findFirstExpression(Expressions.SQLHints);
      if (!hint) continue;
      report({
        severity: "low",
        statement: st,
        note: NOTE,
        message: `Database hint (${hint.concatTokens()}). Hints for another database are ignored on HANA; remove it and check the statement's performance.`,
      });
    }
  },
};
