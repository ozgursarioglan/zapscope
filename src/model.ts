import type { Verified } from "./catalog/source.js";

export type { Verified } from "./catalog/source.js";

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
  /** The functional area of the catalog entry behind the finding. Unset for rules without a catalog. */
  area?: string;
  /** SAP Note to read for background. The note itself was not read when the catalog was written. */
  note?: string;
  /** How far the catalog entry behind the finding was checked against its source. Unset for rules without a catalog. */
  verified?: Verified;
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
  /** Set when usage data cannot say anything about this kind of object. `used` is false then. */
  unmeasured?: string;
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
  /** Data rows read from the file. */
  rows: number;
  /** Runs per name as the file states it, keyed by `usageKey(type, name)`. */
  executions: Map<string, number>;
  /** For the same keys: the main program the file lists next to the name, when it has such a column. */
  programs: Map<string, string>;
}

/** A source file that was found but not analysed, and why. */
export interface SkippedFile {
  file: string;
  reason: string;
}

/** found = analysed + skipped. Nothing is dropped without appearing in `skippedFiles`. */
export interface FileAccounting {
  found: number;
  analysed: number;
  skipped: number;
}

export interface Summary {
  files: FileAccounting;
  objects: number;
  objectsWithFindings: number;
  /** Objects with at least one finding that carries hours. */
  objectsWithEffort: number;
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
    /** Data rows read from the usage file. */
    rows: number;
    /** Distinct type and name pairs in the usage file. */
    keys: number;
    /** Of those, how many name an object in this scan. */
    matchedKeys: number;
    /** Unmatched pairs whose name looks like custom code (Z, Y or a namespace). */
    unmatchedCustomKeys: number;
    /** A sample of them, for checking the name format. */
    unmatchedExamples: string[];
    /** How the matching names were tied to an object: by object name, main program, class pool, function module, transaction ... */
    matchedBy: Record<string, number>;
    /** False when nothing matched: the usage file is then ignored and the counts below are zero. */
    split: boolean;
    usedObjects: number;
    unusedObjects: number;
    /** Objects usage data cannot measure, such as interfaces. */
    unmeasuredObjects: number;
    effortUsed: EffortRange;
    effortUnused: EffortRange;
    effortUnmeasured: EffortRange;
  };
}

/** The weights the hours were computed with. `maxStatements: null` means no upper limit. */
export interface EffortWeights {
  hoursPerFinding: Record<Severity, number>;
  hoursByRule: Record<string, Partial<Record<Severity, number>>>;
  repeatFactor: number;
  objectOverheadHours: number;
  sizeFactors: { maxStatements: number | null; factor: number }[];
  range: { low: number; high: number };
}

export interface AnalysisResult {
  meta: {
    tool: string;
    toolVersion: string;
    parserVersion: string;
    generatedAt: string;
    input: string;
    /** Number of entries the catalog rules check against, and how many of them were checked against their source in full. */
    catalog: {
      tables: number;
      transactions: number;
      functions: number;
      checked: number;
      partly: number;
      unchecked: number;
      /** Set when the user supplied a catalog file. Its entries are counted above but were not checked by anyone here. */
      user?: {
        file: string;
        rows: number;
        /** Entries added to the built-in catalog. */
        added: number;
        /** Entries for objects the built-in catalog already describes; the built-in entry was used. */
        alreadyKnown: number;
        /** Rows per object type that no rule can check. */
        unsupported: Record<string, number>;
      };
    };
    effort: EffortWeights;
    /** True when no `--config` values changed the built-in weights. */
    effortIsDefault: boolean;
  };
  summary: Summary;
  objects: ObjectResult[];
  skippedFiles: SkippedFile[];
  /** Things the reader must know before using any number in the report. */
  warnings: string[];
}
