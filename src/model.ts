export type Severity = "high" | "medium" | "low" | "info";

export const SEVERITIES: readonly Severity[] = ["high", "medium", "low", "info"];

/** How sure the rule is that the finding is real. Static analysis without type information is a heuristic for some rules. */
export type Confidence = "high" | "medium";

export interface Finding {
  rule: string;
  severity: Severity;
  confidence: Confidence;
  objectType: string;
  objectName: string;
  file: string;
  line: number;
  message: string;
  /** Table or transaction the finding is about, upper case. Used to group repeated findings. */
  target?: string;
  /** SAP Note to read for background. */
  note?: string;
  snippet: string;
}

export interface EffortRange {
  low: number;
  likely: number;
  high: number;
}

export interface ObjectUsage {
  /** Runs recorded for the object itself. */
  executions: number;
  used: boolean;
  /** For an include with no runs of its own: the programs that include it and did run. */
  via?: string[];
}

export interface ObjectResult {
  type: string;
  name: string;
  files: string[];
  lines: number;
  statements: number;
  /** Statements the parser could not understand. Findings inside them are missed. */
  unparsedStatements: number;
  findings: Finding[];
  effort: EffortRange;
  /** Undefined when no usage data was supplied. */
  usage?: ObjectUsage;
}

export interface UsageData {
  source?: string;
  /** Length of the collection window. Short windows miss period-end programs. */
  windowDays?: number;
  executions: Map<string, number>;
}

export interface Summary {
  objects: number;
  objectsWithFindings: number;
  lines: number;
  statements: number;
  unparsedStatements: number;
  findings: number;
  bySeverity: Record<Severity, number>;
  byRule: Record<string, number>;
  effortAll: EffortRange;
  /** Only set when usage data was supplied. */
  usage?: {
    source?: string;
    windowDays?: number;
    usedObjects: number;
    unusedObjects: number;
    effortUsed: EffortRange;
    effortUnused: EffortRange;
  };
}

export interface AnalysisResult {
  meta: {
    tool: string;
    toolVersion: string;
    parserVersion: string;
    generatedAt: string;
    input: string;
  };
  summary: Summary;
  objects: ObjectResult[];
}
