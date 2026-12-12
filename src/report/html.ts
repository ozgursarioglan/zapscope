import type { AnalysisResult, EffortRange, ObjectResult, Severity } from "../model.js";
import { SEVERITIES } from "../model.js";
import { RULES } from "../rules/index.js";

const TOP_OBJECTS = 20;

function esc(value: string | number | undefined): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const number = new Intl.NumberFormat("en-US");

function hours(range: EffortRange): string {
  if (range.likely === 0) return "0 h";
  return `${number.format(Math.round(range.low))}–${number.format(Math.round(range.high))} h`;
}

function days(range: EffortRange): string {
  if (range.likely === 0) return "";
  return `${number.format(Math.round(range.low / 8))}–${number.format(Math.round(range.high / 8))} person-days`;
}

function badge(severity: Severity): string {
  return `<span class="sev sev-${severity}">${severity}</span>`;
}

function severityCounts(obj: ObjectResult): string {
  return SEVERITIES.map((s) => {
    const count = obj.findings.filter((f) => f.severity === s).length;
    return count > 0 ? `${badge(s)} ${count}` : "";
  })
    .filter(Boolean)
    .join(" ");
}

function usageCell(obj: ObjectResult): string {
  if (!obj.usage) return "";
  if (obj.usage.via) return `via ${esc(obj.usage.via.slice(0, 2).join(", "))}${obj.usage.via.length > 2 ? ` +${obj.usage.via.length - 2}` : ""}`;
  return obj.usage.used ? `${number.format(obj.usage.executions)} runs` : '<span class="muted">not seen</span>';
}

function effortSection(result: AnalysisResult): string {
  const { summary } = result;
  const row = (label: string, range: EffortRange, note = "") =>
    `<tr><th scope="row">${label}</th><td class="num strong">${hours(range)}</td><td class="num">${days(range)}</td><td class="muted">${note}</td></tr>`;
  const rows = [row("All custom code", summary.effortAll, `${number.format(summary.objects)} objects`)];
  if (summary.usage) {
    rows.push(row("Code seen running", summary.usage.effortUsed, `${number.format(summary.usage.usedObjects)} objects`));
    rows.push(row("Code not seen running", summary.usage.effortUnused, `${number.format(summary.usage.unusedObjects)} objects — candidates to retire instead of convert`));
  }
  const usageNote = summary.usage
    ? `<p class="muted">Usage data: ${esc(summary.usage.source ?? "source not stated")}, ${
        summary.usage.windowDays ? `${summary.usage.windowDays} days` : "window length not stated"
      }. An object that did not run in the window is not proven dead: a window shorter than 13 months misses year-end programs.</p>`
    : `<p class="muted">No usage data was supplied, so the estimate covers all code. Run again with <code>--usage</code> to split out code that never runs.</p>`;
  return `<section><h2>Estimated effort</h2>
<table><thead><tr><th></th><th class="num">Hours</th><th class="num">Person-days</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table>
${usageNote}
<p class="muted">The hours come from default weights that have not been calibrated against finished projects. Treat them as a way to compare objects and scenarios, not as a quote.</p></section>`;
}

function findingsSection(result: AnalysisResult): string {
  const { summary } = result;
  const severityRow = SEVERITIES.map((s) => `<td class="num">${number.format(summary.bySeverity[s])}</td>`).join("");
  const ruleRows = RULES.filter((rule) => summary.byRule[rule.id])
    .map((rule) => `<tr><td><code>${esc(rule.id)}</code></td><td>${esc(rule.title)}</td><td class="num">${number.format(summary.byRule[rule.id] ?? 0)}</td></tr>`)
    .join("");

  const targets = new Map<string, { count: number; objects: Set<string>; worst: number }>();
  for (const obj of result.objects) {
    for (const f of obj.findings) {
      if (!f.target) continue;
      const entry = targets.get(f.target) ?? { count: 0, objects: new Set<string>(), worst: SEVERITIES.length };
      entry.count++;
      entry.worst = Math.min(entry.worst, SEVERITIES.indexOf(f.severity));
      entry.objects.add(obj.name);
      targets.set(f.target, entry);
    }
  }
  const targetRows = [...targets.entries()]
    .sort((a, b) => a[1].worst - b[1].worst || b[1].count - a[1].count)
    .map(([name, t]) => `<tr><td><code>${esc(name)}</code></td><td>${badge(SEVERITIES[t.worst] ?? "info")}</td><td class="num">${number.format(t.count)}</td><td class="num">${number.format(t.objects.size)}</td></tr>`)
    .join("");

  return `<section><h2>Findings</h2>
<table><thead><tr>${SEVERITIES.map((s) => `<th class="num">${badge(s)}</th>`).join("")}</tr></thead><tbody><tr>${severityRow}</tr></tbody></table>
${ruleRows ? `<h3>By rule</h3><table><thead><tr><th>Rule</th><th>What it finds</th><th class="num">Findings</th></tr></thead><tbody>${ruleRows}</tbody></table>` : "<p>No findings.</p>"}
${targetRows ? `<h3>By table or transaction</h3><table><thead><tr><th>Target</th><th>Worst finding</th><th class="num">Findings</th><th class="num">Objects</th></tr></thead><tbody>${targetRows}</tbody></table>` : ""}
</section>`;
}

function objectsSection(result: AnalysisResult): string {
  const withEffort = result.objects.filter((o) => o.effort.likely > 0);
  if (withEffort.length === 0) return "";
  const hasUsage = result.summary.usage !== undefined;
  const rows = withEffort
    .slice(0, TOP_OBJECTS)
    .map(
      (o) =>
        `<tr><td><a href="#${esc(o.type)}-${esc(o.name)}">${esc(o.name)}</a></td><td>${esc(o.type)}</td><td class="num">${number.format(o.statements)}</td><td>${severityCounts(o)}</td>${
          hasUsage ? `<td class="num">${usageCell(o)}</td>` : ""
        }<td class="num strong">${hours(o.effort)}</td></tr>`,
    )
    .join("");
  return `<section><h2>Objects needing the most work</h2>
<p class="muted">Top ${Math.min(TOP_OBJECTS, withEffort.length)} of ${number.format(withEffort.length)} objects that need a change.</p>
<table><thead><tr><th>Object</th><th>Type</th><th class="num">Statements</th><th>Findings</th>${hasUsage ? '<th class="num">Usage</th>' : ""}<th class="num">Effort</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function detailSection(result: AnalysisResult): string {
  const blocks = result.objects
    .filter((o) => o.findings.length > 0)
    .map((o) => {
      const rows = o.findings
        .map(
          (f) =>
            `<tr><td>${badge(f.severity)}</td><td class="nowrap">${esc(f.file)}:${f.line}</td><td>${esc(f.message)}${
              f.confidence === "medium" ? ' <span class="muted">(heuristic)</span>' : ""
            }${f.note ? ` <span class="muted">SAP Note ${esc(f.note)}</span>` : ""}<pre>${esc(f.snippet)}</pre></td></tr>`,
        )
        .join("");
      return `<details id="${esc(o.type)}-${esc(o.name)}"><summary><strong>${esc(o.name)}</strong> <span class="muted">${esc(o.type)}</span> — ${severityCounts(o)} — ${hours(o.effort)}${
        o.usage ? ` — ${usageCell(o)}` : ""
      }</summary><table><tbody>${rows}</tbody></table></details>`;
    })
    .join("");
  return blocks ? `<section><h2>All findings by object</h2>${blocks}</section>` : "";
}

function limitsSection(result: AnalysisResult, warnings: readonly string[]): string {
  const { summary } = result;
  const items = [
    "This is a static scan of the source text. It does not know data types, so it cannot find problems such as the material number length change.",
    "The table and transaction catalog covers a small set of well-known changes, not the full SAP Simplification Database. A clean report does not mean the code is ready.",
    `${number.format(summary.byRule["dynamic-sql"] ?? 0)} statements use a table name decided at run time and were not checked.`,
    `${number.format(summary.unparsedStatements)} of ${number.format(summary.statements)} statements could not be parsed and were not checked.`,
    "Findings marked “heuristic” follow the source top to bottom, not the real call order, and can be wrong.",
    "Info findings are listed but add no hours to the estimate.",
  ];
  const warningList = warnings.length > 0 ? `<h3>Skipped files</h3><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : "";
  return `<section><h2>What this report does not cover</h2><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>${warningList}</section>`;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1a1d21;--muted:#636b74;--line:#e1e4e8;--panel:#f6f7f9;--link:#0b5cad;
--high:#b3261e;--medium:#9a5b00;--low:#3b6ea5;--info:#636b74}
@media (prefers-color-scheme:dark){:root{--bg:#15181c;--fg:#e6e8eb;--muted:#9aa3ad;--line:#2c3138;--panel:#1d2126;--link:#7ab7f5;
--high:#ff8a80;--medium:#f0b45a;--low:#8fbdf0;--info:#9aa3ad}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1040px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:40px 0 12px;padding-top:16px;border-top:1px solid var(--line)}h3{font-size:15px;margin:24px 0 8px}
a{color:var(--link)}
.muted{color:var(--muted)}.strong{font-weight:600}.nowrap{white-space:nowrap}
table{border-collapse:collapse;width:100%;margin:8px 0}
th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}
thead th{font-size:13px;color:var(--muted);font-weight:600}
.num{text-align:right;font-variant-numeric:tabular-nums}
code,pre{font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
pre{margin:6px 0 0;padding:6px 8px;background:var(--panel);border-radius:4px;white-space:pre-wrap;word-break:break-word}
.sev{display:inline-block;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.03em}
.sev-high{color:var(--high)}.sev-medium{color:var(--medium)}.sev-low{color:var(--low)}.sev-info{color:var(--info)}
details{border:1px solid var(--line);border-radius:6px;margin:8px 0;padding:8px 12px}
summary{cursor:pointer}details table{margin-top:10px}details td{border-bottom:0;border-top:1px solid var(--line)}
`;

export function renderHtml(result: AnalysisResult, warnings: readonly string[] = []): string {
  const { meta, summary } = result;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Custom code readiness report</title><style>${STYLE}</style></head>
<body><main>
<h1>Custom code readiness report</h1>
<p class="muted">${esc(meta.input)} · ${esc(meta.generatedAt.slice(0, 10))} · ${esc(meta.tool)} ${esc(meta.toolVersion)}</p>
<p>${number.format(summary.objects)} objects, ${number.format(summary.lines)} lines. ${number.format(summary.objectsWithFindings)} objects have findings.</p>
${effortSection(result)}
${findingsSection(result)}
${objectsSection(result)}
${limitsSection(result, warnings)}
${detailSection(result)}
</main></body></html>
`;
}
