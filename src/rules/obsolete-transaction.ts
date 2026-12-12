import * as abaplint from "@abaplint/core";
import { TRANSACTIONS } from "../catalog/transactions.js";
import { resolve, type Rule, type RuleContext, type Statement } from "./rule.js";

const CALL = /^(?:CALL|LEAVE TO) TRANSACTION\s+('[^']*'|\S+?)\.?(?:\s|$)/i;
const PERFORM = /^PERFORM\s+(\S+)/i;
const FUNCTION = /^CALL FUNCTION\s+'([^']+)'/i;
const TCODE_PARAMETER = /\bTCODE\s*=\s*('[^']*'|\S+?)\.?(?:\s|$)/i;
const QUOTED = /'([^']*)'/g;
/** Routine names that drive batch input, as the transaction recorder generates them. */
const BATCH_INPUT_ROUTINE = /BDC|BATCH_?INPUT|CALL_TRANS/i;
/** The transaction the program itself runs in, which is custom code and not in the catalog. */
const OWN_TRANSACTION = /^SY(?:ST)?-TCODE$/i;

interface Call {
  statement: Statement;
  /** Upper case. Undefined when the code is only known at run time. */
  code?: string;
  batchInput: boolean;
  /** False when the code came from a variable or a routine name was used as the clue. */
  certain: boolean;
  /** How the transaction is started, for the message. */
  through?: string;
}

const cache = new WeakMap<readonly Statement[], Call[]>();

function operand(statement: Statement, text: string | undefined, batchInput: boolean, context: RuleContext, through?: string): Call | undefined {
  if (!text || OWN_TRANSACTION.test(text)) return undefined;
  const resolved = resolve(text, context);
  return { statement, code: resolved?.value, batchInput, certain: resolved?.certain ?? true, through };
}

/** Every place in a file that starts a transaction, with the code where the source gives it. */
function calls(statements: readonly Statement[], context: RuleContext): Call[] {
  const cached = cache.get(statements);
  if (cached) return cached;
  const found: Call[] = [];
  for (const st of statements) {
    const type = st.get();
    let call: Call | undefined;
    if (type instanceof abaplint.Statements.CallTransaction || type instanceof abaplint.Statements.Leave) {
      // Batch input drives the old screens field by field, so it breaks when they change.
      call = operand(st, CALL.exec(st.concatTokens())?.[1], st.findDirectTokenByText("USING") !== undefined, context);
    } else if (type instanceof abaplint.Statements.CallFunction) {
      const text = st.concatTokens();
      const name = FUNCTION.exec(text)?.[1]?.toUpperCase();
      if (name === "BDC_INSERT") call = operand(st, TCODE_PARAMETER.exec(text)?.[1], true, context, "a batch input session");
      else if (name === "ABAP4_CALL_TRANSACTION") {
        call = operand(st, TCODE_PARAMETER.exec(text)?.[1], /\bUSING_TAB\s*=/i.test(text), context, "ABAP4_CALL_TRANSACTION");
      }
    } else if (type instanceof abaplint.Statements.Perform) {
      const text = st.concatTokens();
      const routine = PERFORM.exec(text)?.[1] ?? "";
      if (BATCH_INPUT_ROUTINE.test(routine)) {
        for (const match of text.matchAll(QUOTED)) {
          const code = (match[1] ?? "").toUpperCase();
          if (TRANSACTIONS[code]) found.push({ statement: st, code, batchInput: true, certain: false, through: `routine ${routine}` });
        }
      }
    }
    if (call) found.push(call);
  }
  cache.set(statements, found);
  return found;
}

/** A transaction that is replaced in S/4HANA, started directly, through a function module or through a batch input routine. */
export const obsoleteTransaction: Rule = {
  id: "obsolete-transaction",
  title: "Call of a transaction that is replaced in S/4HANA",
  run(statements, report, context) {
    for (const call of calls(statements, context)) {
      const entry = call.code ? TRANSACTIONS[call.code] : undefined;
      if (!entry || !call.code) continue;
      const how = `${call.through ? ` through ${call.through}` : ""}${call.batchInput && !call.through?.startsWith("a batch") ? " with batch input" : ""}`;
      const advice = call.batchInput ? (entry.batchInputChange ?? entry.advice) : entry.advice;
      report({
        severity: call.batchInput ? entry.batchInput : entry.call,
        confidence: call.certain ? "high" : "medium",
        statement: call.statement,
        target: call.code,
        note: call.batchInput ? (entry.batchInputNote ?? entry.note) : entry.note,
        verified: entry.verified,
        message: `Calls ${call.code}${how}. ${entry.change} ${advice}`,
      });
    }
  },
};

/** A transaction code that is only known at run time. The catalog cannot be applied, so the call needs a manual look. */
export const dynamicTransaction: Rule = {
  id: "dynamic-transaction",
  title: "Transaction code decided at run time",
  run(statements, report, context) {
    for (const call of calls(statements, context)) {
      if (call.code) continue;
      report({
        severity: "info",
        statement: call.statement,
        message: `The transaction code is decided at run time, so this call was not checked.${call.batchInput ? " It uses batch input." : ""} Review it by hand.`,
      });
    }
  },
};
