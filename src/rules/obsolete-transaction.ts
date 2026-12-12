import { TRANSACTIONS } from "../catalog/transactions.js";
import type { Rule } from "./rule.js";

const CALL = /^(?:CALL|LEAVE TO) TRANSACTION '([^']+)'/i;

/** CALL TRANSACTION / LEAVE TO TRANSACTION with a transaction that is replaced in S/4HANA. */
export const obsoleteTransaction: Rule = {
  id: "obsolete-transaction",
  title: "Call of a transaction that is replaced in S/4HANA",
  run(statements, report) {
    for (const st of statements) {
      const match = CALL.exec(st.concatTokens());
      if (!match?.[1]) continue;
      const code = match[1].toUpperCase();
      const entry = TRANSACTIONS[code];
      if (!entry) continue;
      // Batch input drives the old screens field by field, so it breaks outright.
      const batchInput = st.findDirectTokenByText("USING") !== undefined;
      report({
        severity: batchInput ? "high" : "medium",
        statement: st,
        target: code,
        note: entry.note,
        message: `Calls ${code}${batchInput ? " with batch input" : ""}. ${entry.change} Use ${entry.replacement}.`,
      });
    }
  },
};
