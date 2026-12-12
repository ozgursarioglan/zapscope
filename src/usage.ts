import type { UsageData } from "./model.js";

/**
 * Usage data says how often each object ran in production.
 *
 * JSON:
 *   { "source": "SCMON", "windowDays": 365,
 *     "objects": [{ "type": "PROG", "name": "ZFOO", "executions": 12 }] }
 *
 * CSV (header optional, `type` may be empty):
 *   type,name,executions
 *   PROG,ZFOO,12
 */
export function parseUsage(raw: string, filename: string): UsageData {
  return filename.toLowerCase().endsWith(".json") ? parseJson(raw) : parseCsv(raw);
}

function key(type: string | undefined, name: string): string {
  return `${type ? type.trim().toUpperCase() : "*"}:${name.trim().toUpperCase()}`;
}

function add(map: Map<string, number>, type: string | undefined, name: string, executions: number): void {
  if (!Number.isFinite(executions) || executions < 0) throw new Error(`Bad execution count for ${name}`);
  const k = key(type, name);
  map.set(k, (map.get(k) ?? 0) + executions);
}

function parseJson(raw: string): UsageData {
  const data = JSON.parse(raw) as { source?: string; windowDays?: number; objects?: unknown };
  if (!Array.isArray(data.objects)) throw new Error('Usage JSON needs an "objects" array');
  const executions = new Map<string, number>();
  for (const row of data.objects as { type?: string; name?: string; executions?: number }[]) {
    if (typeof row.name !== "string") throw new Error("Usage entry without a name");
    add(executions, row.type, row.name, Number(row.executions));
  }
  return { source: data.source, windowDays: data.windowDays, executions };
}

function parseCsv(raw: string): UsageData {
  const executions = new Map<string, number>();
  const lines = raw.split(/\r?\n/).filter((line) => line.trim() !== "");
  lines.forEach((line, index) => {
    const cells = line.split(/[,;\t]/).map((cell) => cell.trim());
    if (cells.length < 3) throw new Error(`Usage CSV line ${index + 1}: expected type,name,executions`);
    const [type, name, count] = cells as [string, string, string];
    if (index === 0 && Number.isNaN(Number(count))) return; // header row
    add(executions, type === "" ? undefined : type, name, Number(count));
  });
  return { executions };
}

export function executionsOf(usage: UsageData, type: string, name: string): number {
  return (usage.executions.get(key(type, name)) ?? 0) + (usage.executions.get(key(undefined, name)) ?? 0);
}
