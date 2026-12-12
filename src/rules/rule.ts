import type * as abaplint from "@abaplint/core";
import type { Confidence, Severity } from "../model.js";

export type Statement = abaplint.Nodes.StatementNode;

export interface Report {
  severity: Severity;
  confidence?: Confidence;
  statement: Statement;
  message: string;
  target?: string;
  note?: string;
}

export interface Rule {
  id: string;
  title: string;
  /** Called once per source file with all of its statements, in source order. */
  run(statements: readonly Statement[], report: (r: Report) => void): void;
}
