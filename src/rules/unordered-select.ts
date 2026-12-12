import * as abaplint from "@abaplint/core";
import type { Rule, Statement } from "./rule.js";

const { Statements, Expressions } = abaplint;

const NOTE = "1912445";

/** `@DATA(lt_x)`, `@lt_x`, `lt_x[]` all name the internal table `lt_x`. */
function tableName(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const name = text
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/^(?:data|final)\((.*)\)$/, "$1")
    .replace(/\[\]$/, "")
    .trim();
  return name === "" ? undefined : name;
}

function isSelect(st: Statement): boolean {
  const type = st.get();
  return type instanceof Statements.Select || type instanceof Statements.SelectLoop;
}

function returnsOneAggregateRow(st: Statement): boolean {
  return st.findFirstExpression(Expressions.SQLAggregation) !== undefined && st.findFirstExpression(Expressions.SQLGroupBy) === undefined;
}

/**
 * Code that depends on the order of rows a SELECT returns.
 *
 * Without ORDER BY the database may return rows in any order. On row stores
 * the rows often came back in primary key order by accident; on HANA they do
 * not. Two patterns are reported:
 *
 * 1. `UP TO n ROWS` without ORDER BY: which rows are returned is arbitrary.
 * 2. A table filled by SELECT without ORDER BY that is later used with
 *    `READ TABLE ... BINARY SEARCH` or `DELETE ADJACENT DUPLICATES` with no
 *    SORT in between.
 *
 * The second pattern is found by walking the file top to bottom. It does not
 * follow the real call order between routines, so it can be wrong in both
 * directions.
 */
export const unorderedSelect: Rule = {
  id: "unordered-select",
  title: "Result depends on the row order of a SELECT without ORDER BY",
  run(statements, report) {
    /** Internal tables last filled by a SELECT without ORDER BY, with the line of that SELECT. */
    const unsorted = new Map<string, number>();
    const reported = new Set<string>();

    for (const st of statements) {
      const type = st.get();

      if (isSelect(st)) {
        const ordered = st.findFirstExpression(Expressions.SQLOrderBy) !== undefined;

        if (!ordered && st.findFirstExpression(Expressions.SQLUpTo) && !returnsOneAggregateRow(st)) {
          report({
            severity: "low",
            confidence: "medium",
            statement: st,
            note: NOTE,
            message:
              "UP TO n ROWS without ORDER BY returns arbitrary rows. Harmless for an existence check; add ORDER BY if the code uses the returned values.",
          });
        }

        const into = st.findFirstExpression(Expressions.SQLIntoTable);
        const target = tableName(into?.findFirstExpression(Expressions.SQLTarget)?.concatTokens());
        if (target) {
          if (ordered) unsorted.delete(target);
          else unsorted.set(target, st.getStart().getRow());
        }
        continue;
      }

      if (type instanceof Statements.Sort) {
        const sorted = tableName(st.findExpressionAfterToken("SORT")?.concatTokens());
        if (sorted) unsorted.delete(sorted);
        continue;
      }

      let dependent: string | undefined;
      let usage = "";
      if (type instanceof Statements.ReadTable && st.findTokenSequencePosition("BINARY", "SEARCH")) {
        dependent = tableName(st.findExpressionAfterToken("TABLE")?.concatTokens());
        usage = "READ TABLE ... BINARY SEARCH";
      } else if (type instanceof Statements.DeleteInternal && st.findDirectTokenByText("ADJACENT")) {
        dependent = tableName(st.findExpressionAfterToken("FROM")?.concatTokens());
        usage = "DELETE ADJACENT DUPLICATES";
      }
      if (!dependent) continue;

      const selectLine = unsorted.get(dependent);
      if (selectLine === undefined) continue;
      const key = `${dependent}:${selectLine}`;
      if (reported.has(key)) continue;
      reported.add(key);
      report({
        severity: "medium",
        confidence: "medium",
        statement: st,
        note: NOTE,
        message: `${usage} on ${dependent}, which is filled by the SELECT on line ${selectLine} without ORDER BY and not sorted before this statement. Add ORDER BY or SORT.`,
      });
    }
  },
};
