import type { AnalysisResult } from "../model.js";

function cell(value: string | number | undefined): string {
  const text = value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One row per finding. Opens directly in Excel. */
export function renderCsv(result: AnalysisResult): string {
  const header = ["object_type", "object_name", "used", "executions", "used_via", "rule", "severity", "confidence", "target", "sap_note", "file", "line", "message", "code"];
  const rows = [header.join(",")];
  for (const obj of result.objects) {
    const used = obj.usage ? (obj.usage.used ? "yes" : "no") : "";
    for (const f of obj.findings) {
      rows.push(
        [obj.type, obj.name, used, obj.usage?.executions, obj.usage?.via?.join(" "), f.rule, f.severity, f.confidence, f.target, f.note, f.file, f.line, f.message, f.snippet]
          .map(cell)
          .join(","),
      );
    }
  }
  // BOM so Excel reads the file as UTF-8.
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
