import type { AnalysisResult } from "../model.js";

function cell(value: string | number | undefined): string {
  if (typeof value === "number") return String(value);
  let text = value ?? "";
  // A spreadsheet runs a cell that starts with one of these as a formula. File
  // names and source text come from the scanned system, so they are not trusted.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",;\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One row per finding, comma separated. */
export function renderCsv(result: AnalysisResult): string {
  const header = ["object_type", "object_name", "used", "executions", "used_via", "rule", "severity", "confidence", "target", "area", "sap_note", "catalog_entry", "file", "line", "message", "code"];
  const rows = [header.join(",")];
  for (const obj of result.objects) {
    const used = obj.usage ? (obj.usage.used ? "yes" : obj.usage.unmeasured ? "not measurable" : "no") : "";
    for (const f of obj.findings) {
      rows.push(
        [obj.type, obj.name, used, obj.usage?.executions, obj.usage?.via?.join(" "), f.rule, f.severity, f.confidence, f.target, f.area, f.note, f.verified, f.file, f.line, f.message, f.snippet]
          .map(cell)
          .join(","),
      );
    }
  }
  // BOM so Excel reads the file as UTF-8.
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
