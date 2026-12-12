import type * as abaplint from "@abaplint/core";
import type { Catalog } from "../catalog/index.js";
import type { Verified } from "../catalog/source.js";
import type { Confidence, Severity } from "../model.js";

export type Statement = abaplint.Nodes.StatementNode;

export interface Report {
  severity: Severity;
  confidence?: Confidence;
  statement: Statement;
  message: string;
  target?: string;
  /** The functional area of the catalog entry behind the finding. */
  area?: string;
  note?: string;
  /** How far the catalog entry behind the finding was checked against its source. */
  verified?: Verified;
}

/** A name that holds the same text everywhere in the object. */
export interface Literal {
  value: string;
  /** Declared with CONSTANTS, so it cannot change at run time. */
  constant: boolean;
}

/** Finds the text a name stands for, when the object's source gives it exactly one value. */
export interface Literals {
  literal(name: string): Literal | undefined;
}

export interface RuleContext extends Literals {
  /** The tables, transactions and function modules to look for. */
  catalog: Catalog;
}

export interface Rule {
  id: string;
  title: string;
  /** Called once per source file with all of its statements, in source order. */
  run(statements: readonly Statement[], report: (r: Report) => void, context: RuleContext): void;
}

export interface Operand {
  value: string;
  /** False when the value was read from a variable, which other code could still change. */
  certain: boolean;
}

/** Resolves a literal, or a name that stands for one, to its text in upper case. */
export function resolve(operand: string, context: Literals): Operand | undefined {
  const quoted = /^(['`])(.*)\1$/.exec(operand);
  if (quoted) return { value: (quoted[2] ?? "").toUpperCase(), certain: true };
  const literal = context.literal(operand);
  return literal ? { value: literal.value.toUpperCase(), certain: literal.constant } : undefined;
}
