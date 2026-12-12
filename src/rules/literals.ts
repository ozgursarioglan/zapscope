import * as abaplint from "@abaplint/core";
import type { Literal, RuleContext, Statement } from "./rule.js";

const NAME = String.raw`[\w/<>~-]+`;
const TEXT = String.raw`(['\`])([^'\`]*)\3`;
const DECLARATION = new RegExp(String.raw`^(CONSTANTS|DATA|STATICS|CLASS-DATA)\s+(${NAME}?)(?:\(\d+\))?\s.*\bVALUE\s+${TEXT}\s*[.,]?$`, "i");
const INLINE = new RegExp(String.raw`^(?:DATA|FINAL)\((\w+)\)\s*=\s*(.+?)\s*[.,]?$`, "i");
const ASSIGNMENT = new RegExp(String.raw`^(${NAME})\s*=\s*(.+?)\s*[.,]?$`);
const LITERAL = /^(['`])([^'`]*)\1$/;

interface Seen {
  values: Set<string>;
  constant: boolean;
  /** Assigned something that is not a literal, so the value is not known. */
  open: boolean;
}

/**
 * Finds the names in an object that stand for one text literal: constants,
 * data declared with VALUE, and variables that are only ever assigned the
 * same literal. Names are matched by text across the whole object, without
 * scopes, so a name with two different values anywhere is left unresolved.
 */
export function literalContext(statements: readonly Statement[]): RuleContext {
  const seen = new Map<string, Seen>();
  const entry = (name: string): Seen => {
    const key = name.toUpperCase();
    let item = seen.get(key);
    if (!item) seen.set(key, (item = { values: new Set(), constant: false, open: false }));
    return item;
  };
  const assign = (name: string, source: string): void => {
    const literal = LITERAL.exec(source);
    if (literal) entry(name).values.add(literal[2] ?? "");
    else entry(name).open = true;
  };

  for (const st of statements) {
    const type = st.get();
    if (type instanceof abaplint.Comment || type instanceof abaplint.Empty) continue;
    const text = st.concatTokens();
    const declaration = DECLARATION.exec(text);
    if (declaration?.[2]) {
      const item = entry(declaration[2]);
      item.values.add(declaration[4] ?? "");
      if (declaration[1]?.toUpperCase() === "CONSTANTS") item.constant = true;
      continue;
    }
    if (!(type instanceof abaplint.Statements.Move)) continue;
    const inline = INLINE.exec(text);
    if (inline?.[1] && inline[2]) assign(inline[1], inline[2]);
    else {
      const assignment = ASSIGNMENT.exec(text);
      if (assignment?.[1] && assignment[2]) assign(assignment[1], assignment[2]);
    }
  }

  return {
    literal(name: string): Literal | undefined {
      const item = seen.get(name.toUpperCase());
      if (!item || item.open || item.values.size !== 1) return undefined;
      const [value] = item.values;
      return value === undefined ? undefined : { value, constant: item.constant };
    },
  };
}
