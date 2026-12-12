import * as abaplint from "@abaplint/core";
import type { Rule } from "./rule.js";

const CALL = /^CALL FUNCTION\s+'([^']+)'/i;

/** CALL FUNCTION with a function module that SAP stopped supporting or changed incompatibly. */
export const obsoleteFunction: Rule = {
  id: "obsolete-function",
  title: "Call of a function module that changed in S/4HANA",
  run(statements, report, context) {
    for (const st of statements) {
      if (!(st.get() instanceof abaplint.Statements.CallFunction)) continue;
      const name = CALL.exec(st.concatTokens())?.[1]?.toUpperCase();
      const entry = name ? context.catalog.functions[name] : undefined;
      if (!entry || !name) continue;
      report({
        severity: entry.severity,
        confidence: entry.confidence,
        statement: st,
        target: name,
        area: entry.area,
        note: entry.note,
        verified: entry.verified,
        message: `Calls function module ${name}. ${entry.change} ${entry.advice}`,
      });
    }
  },
};
