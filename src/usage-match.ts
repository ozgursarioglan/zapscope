import type { UsageData } from "./model.js";

/**
 * Works out which scanned object a name in a usage file stands for.
 *
 * SCMON, SUSG and the workload statistics name what ran in several ways: by
 * repository object (`CLAS ZCL_FOO`), by generated main program (`SAPLZFG`,
 * `ZCL_FOO===...===CP`), by function module, or by transaction code. A scan
 * knows objects, so each of these is mapped to the object it belongs to. A
 * name that maps to nothing in the scan is left unmatched and reported; it is
 * never guessed.
 */

/** What the scan knows about the code, as far as matching names needs it. */
export interface ObjectIndex {
  /** True when the scan holds an object of this type and name (upper case). */
  has(type: string, name: string): boolean;
  /** The types of the scanned objects with this name. */
  typesOf(name: string): readonly string[];
  /** The function group a function module was found in. */
  functionGroupOf(functionModule: string): string | undefined;
  /** The program a transaction code starts, when the export defines the transaction. */
  programOf(transaction: string): string | undefined;
}

export type MatchKind = "object" | "main program" | "class pool" | "include" | "function module" | "transaction" | "name only";

export interface Match {
  type: string;
  name: string;
  kind: MatchKind;
}

const FUNCTION_TYPES = new Set(["FUNC", "FUNCTION", "FM", "RFC"]);
const TRANSACTION_TYPES = new Set(["TRAN", "TCODE", "TRANSACTION"]);
/** Parts of an object. A row of such a type names the part, so its name must not be matched against whole objects. */
const PART_TYPES = new Set(["METH", "METHOD", "FORM", "MODU", "MODULE"]);

/** Length of the name part in the generated program names of classes and interfaces. */
const POOL_NAME_LENGTH = 30;

/**
 * `ZCL_FOO=======================CP` is the class pool of ZCL_FOO, `...CM001`
 * one of its method includes, `...IP` an interface pool. The name is padded
 * to 30 characters with `=`; exports sometimes shorten the padding.
 */
function poolObject(name: string): { type: string; name: string } | undefined {
  let object: string;
  let suffix: string;
  if (name.length > POOL_NAME_LENGTH && !name.slice(POOL_NAME_LENGTH).includes("=")) {
    object = name.slice(0, POOL_NAME_LENGTH).replace(/=+$/, "");
    suffix = name.slice(POOL_NAME_LENGTH);
  } else {
    const padded = /^([^=]+)=+([A-Z][A-Z0-9_]*)$/.exec(name);
    if (!padded) return undefined;
    object = padded[1] as string;
    suffix = padded[2] as string;
  }
  if (suffix.startsWith("C")) return { type: "CLAS", name: object };
  if (suffix.startsWith("I")) return { type: "INTF", name: object };
  return undefined;
}

/** The objects a name stands for. Empty when the scan holds none of them. */
export function resolveUsageName(type: string | undefined, rawName: string, index: ObjectIndex): Match[] {
  const name = rawName.trim().toUpperCase();
  const kind = (type ?? "").trim().toUpperCase();
  const found = (objectType: string, objectName: string, matchKind: MatchKind): Match[] =>
    index.has(objectType, objectName) ? [{ type: objectType, name: objectName, kind: matchKind }] : [];

  if (TRANSACTION_TYPES.has(kind)) {
    const program = index.programOf(name);
    if (!program) return [];
    return resolveUsageName(undefined, program, index).map((match) => ({ ...match, kind: "transaction" as const }));
  }
  if (FUNCTION_TYPES.has(kind)) {
    const group = index.functionGroupOf(name);
    return group ? found("FUGR", group, "function module") : [];
  }
  if (PART_TYPES.has(kind)) return [];

  if (kind !== "") {
    const exact = found(kind, name, "object");
    if (exact.length > 0) return exact;
  } else {
    const types = index.typesOf(name);
    if (types.length > 0) return types.map((objectType) => ({ type: objectType, name, kind: "object" as const }));
  }

  const pool = poolObject(name);
  if (pool) return found(pool.type, pool.name, "class pool");

  // SAPLZFG is the main program of function group ZFG; with a namespace it is /NS/SAPLZFG for /NS/ZFG.
  const main = /^((?:\/[^/]+\/)?)SAPL(.+)$/.exec(name);
  if (main) {
    const group = found("FUGR", `${main[1]}${main[2]}`, "main program");
    if (group.length > 0) return group;
  }
  // LZFGTOP, LZFGU01, LZFGF01: includes of function group ZFG. The last three characters name the include.
  const include = /^((?:\/[^/]+\/)?)L(.+).{3}$/.exec(name);
  if (include) {
    const group = found("FUGR", `${include[1]}${include[2]}`, "include");
    if (group.length > 0) return group;
  }

  if (kind === "") {
    const group = index.functionGroupOf(name);
    if (group) return found("FUGR", group, "function module");
    return [];
  }
  // A type the scan does not use, such as REPORT or SUBMIT in workload statistics: go by the name alone.
  return index.typesOf(name).map((objectType) => ({ type: objectType, name, kind: "name only" as const }));
}

export interface UsageMatch {
  /** Distinct names in the usage file. */
  keys: number;
  /** Of those, how many stand for a scanned object. */
  matchedKeys: number;
  /** How the matched names were matched. */
  byKind: Partial<Record<MatchKind, number>>;
  unmatchedCustomKeys: number;
  unmatchedExamples: string[];
  /** Why the unmatched custom names probably do not match, when the pattern is recognisable. */
  hints: string[];
  /** Runs per scanned object, keyed by `type:name`. */
  executions: Map<string, number>;
}

const UNMATCHED_EXAMPLES = 20;

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function objectKey(type: string, name: string): string {
  return `${type}:${name}`;
}

/** Maps every name in the usage file to the scanned objects it stands for and adds up the runs per object. */
export function matchUsage(usage: UsageData, index: ObjectIndex): UsageMatch {
  const executions = new Map<string, number>();
  const byKind: Partial<Record<MatchKind, number>> = {};
  const unmatchedCustom: string[] = [];
  const seen = { mainProgram: 0, classPool: 0, functionModule: 0, transaction: 0 };
  let matchedKeys = 0;

  for (const [key, runs] of usage.executions) {
    const separator = key.indexOf(":");
    const type = key.slice(0, separator);
    const name = key.slice(separator + 1);
    let matches = resolveUsageName(type === "*" ? undefined : type, name, index);
    if (matches.length === 0) {
      // SUSG lists the main program next to the object. It can match where the object name does not.
      const program = usage.programs.get(key);
      if (program) matches = resolveUsageName(undefined, program, index);
    }
    if (matches.length > 0) {
      matchedKeys++;
      const kind = (matches[0] as Match).kind;
      byKind[kind] = (byKind[kind] ?? 0) + 1;
      for (const match of matches) {
        const object = objectKey(match.type, match.name);
        executions.set(object, (executions.get(object) ?? 0) + runs);
      }
      continue;
    }
    // Custom code: Z or Y names, a /NAMESPACE/, or the generated main program of a custom function group or module pool.
    if (!/^(?:SAP[LM])?[ZY/]/.test(name)) continue;
    unmatchedCustom.push(key);
    if (/^SAP[LM]/.test(name)) seen.mainProgram++;
    else if (/=+C[A-Z0-9]*$/.test(name)) seen.classPool++;
    else if (FUNCTION_TYPES.has(type)) seen.functionModule++;
    else if (TRANSACTION_TYPES.has(type)) seen.transaction++;
  }

  const hints: string[] = [];
  if (seen.mainProgram > 0) hints.push(`${seen.mainProgram} are main programs of function groups or module pools that are not in the export`);
  if (seen.classPool > 0) hints.push(`${seen.classPool} are class pools of classes that are not in the export`);
  if (seen.functionModule > 0) hints.push(`${seen.functionModule} are function modules whose function group is not in the export`);
  if (seen.transaction > 0) {
    hints.push(`${seen.transaction} are transaction codes whose program is not in the export, or that the export has no definition for (abapGit writes one as *.tran.xml)`);
  }
  unmatchedCustom.sort(compare);
  return {
    keys: usage.executions.size,
    matchedKeys,
    byKind,
    unmatchedCustomKeys: unmatchedCustom.length,
    unmatchedExamples: unmatchedCustom.slice(0, UNMATCHED_EXAMPLES).map((key) => key.replace(/^\*:/, "").replace(":", " ")),
    hints,
    executions,
  };
}
