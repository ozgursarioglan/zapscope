import type { AnalysisResult, EffortRange, Finding, ObjectResult, Severity } from "../model.js";
import { SEVERITIES } from "../model.js";
import { RULES } from "../rules/index.js";

const TOP_OBJECTS = 20;
const TOP_TARGETS = 12;
const SKIPPED_SHOWN = 200;

function esc(value: string | number | undefined): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const number = new Intl.NumberFormat("en-US");
const n = (value: number): string => number.format(value);

function plural(count: number, one: string, many = `${one}s`): string {
  return `${n(count)} ${count === 1 ? one : many}`;
}

function hours(range: EffortRange): string {
  if (range.likely === 0) return "0 h";
  return `${n(Math.round(range.low))} to ${n(Math.round(range.high))} h`;
}

function days(range: EffortRange): string {
  if (range.likely === 0) return "";
  return `${n(Math.round(range.low / 8))} to ${n(Math.round(range.high / 8))}`;
}

const SEVERITY_NAME: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low", info: "Info" };

/** Severity word with its colour key. The word carries the meaning; the key only helps the eye. */
function badge(severity: Severity, count?: number): string {
  return `<span class="sev"><i class="key k-${severity}"></i>${SEVERITY_NAME[severity]}${count === undefined ? "" : ` ${n(count)}`}</span>`;
}

function severityCounts(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}

function severityList(obj: ObjectResult): string {
  const counts = severityCounts(obj.findings);
  return SEVERITIES.filter((s) => counts[s] > 0)
    .map((s) => badge(s, counts[s]))
    .join(" ");
}

function usageCell(obj: ObjectResult): string {
  if (!obj.usage) return "";
  if (obj.usage.via) return `via ${esc(obj.usage.via.slice(0, 2).join(", "))}${obj.usage.via.length > 2 ? ` and ${obj.usage.via.length - 2} more` : ""}`;
  if (obj.usage.unmeasured) return `<span class="muted" title="${esc(obj.usage.unmeasured)}">not measurable</span>`;
  return obj.usage.used ? plural(obj.usage.executions, "run") : '<span class="muted">not seen</span>';
}

/* ---------------------------------------------------------------- figures */

interface Part {
  name: string;
  value: number;
  /** CSS class that sets the fill and the ink of the label inside it. */
  fill: string;
}

/**
 * One whole split into parts: a 28 px bar with the count printed inside each
 * part that is wide enough, and a legend naming the parts in the same order.
 * A part too narrow for its number shows the number in the legend instead.
 */
function partsBar(parts: readonly Part[], label: string): string {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total === 0) return "";
  const shown = parts.filter((part) => part.value > 0);
  // Roughly 9 px per digit plus padding, against a bar about 1000 px wide.
  const fits = (part: Part) => part.value / total >= (String(n(part.value)).length * 9 + 16) / 1000;
  const blocks = shown
    .map(
      (part) =>
        `<span class="${part.fill}" style="flex-grow:${part.value}" title="${esc(part.name)}: ${n(part.value)} (${Math.round((part.value / total) * 100)}%)">${fits(part) ? n(part.value) : ""}</span>`,
    )
    .join("");
  const legend = shown.map((part) => `<li><i class="key ${part.fill}"></i>${esc(part.name)}${fits(part) ? "" : ` <span class="muted">${n(part.value)}</span>`}</li>`).join("");
  return `<div class="parts" role="img" aria-label="${esc(label)}: ${esc(shown.map((part) => `${part.name} ${n(part.value)}`).join(", "))}">${blocks}</div><ul class="legend">${legend}</ul>`;
}

interface RankRow {
  label: string;
  code: boolean;
  counts: Record<Severity, number>;
}

/** Ranked horizontal bars on one scale, each stacked by severity, the total at the tip. */
function rankBars(rows: readonly RankRow[]): string {
  const totalOf = (row: RankRow) => SEVERITIES.reduce((sum, s) => sum + row.counts[s], 0);
  const max = Math.max(...rows.map(totalOf), 1);
  return `<div class="rank">${rows
    .map((row) => {
      const total = totalOf(row);
      const title = `${row.label}: ${SEVERITIES.filter((s) => row.counts[s] > 0)
        .map((s) => `${n(row.counts[s])} ${s}`)
        .join(", ")}`;
      const segments = SEVERITIES.filter((s) => row.counts[s] > 0)
        .map((s) => `<i class="k-${s}" style="flex-grow:${row.counts[s]}"></i>`)
        .join("");
      return `<div class="rank-name">${row.code ? `<code>${esc(row.label)}</code>` : esc(row.label)}</div><div class="rank-track" title="${esc(title)}"><div class="rank-bar" style="width:${((total / max) * 100).toFixed(2)}%">${segments}</div><span class="rank-value">${n(total)}</span></div>`;
    })
    .join("")}</div>`;
}

/** The next round number at or above the value, for the end of an axis. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return 10 * magnitude;
}

/** A range on a shared axis: a thin bar from low to high and a dot at the calculated value. */
function rangeBar(range: EffortRange, max: number): string {
  if (range.likely === 0) return '<div class="range"></div>';
  const at = (value: number) => ((value / max) * 100).toFixed(2);
  return `<div class="range" title="${hours(range)}, calculated ${n(Math.round(range.likely))} h"><i class="range-bar" style="left:${at(range.low)}%;width:${at(range.high - range.low)}%"></i><i class="range-dot" style="left:${at(range.likely)}%"></i></div>`;
}

/* --------------------------------------------------------------- sections */

function leadSection(result: AnalysisResult): string {
  const { summary } = result;
  const toChange = summary.objectsWithEffort;
  const infoOnly = summary.objectsWithFindings - summary.objectsWithEffort;
  const clean = summary.objects - summary.objectsWithFindings;
  const headline =
    toChange > 0
      ? `${n(toChange)} of ${plural(summary.objects, "custom object")} ${toChange === 1 ? "has" : "have"} lines to fix`
      : `None of the ${plural(summary.objects, "custom object")} has a line this scan knows how to flag`;
  const files =
    summary.files.skipped === 0
      ? `All ${plural(summary.files.found, "source file")} found ${summary.files.found === 1 ? "was" : "were"} analysed`
      : `${plural(summary.files.found, "source file")} found: ${n(summary.files.analysed)} analysed, <a href="#skipped">${n(summary.files.skipped)} not analysed</a>`;
  return `<section class="lead">
<p class="headline">${headline}</p>
${partsBar(
  [
    { name: "Lines to fix", value: toChange, fill: "o-change" },
    { name: "Info findings only", value: infoOnly, fill: "o-info" },
    { name: "Nothing flagged", value: clean, fill: "o-clean" },
  ],
  "Objects by result",
)}
<p>${files}, ${n(summary.lines)} lines of ABAP in all.</p>
</section>`;
}

const NOT_INCLUDED = [
  "Regression, integration and user acceptance testing",
  "Functional redesign, for example Business Partner, credit management or output management",
  "Forms, interfaces, authorizations and data migration",
  "Adjusting modifications of SAP code (SPDD, SPAU)",
  "Performance work on reads that keep working, such as stock tables, material documents and finance compatibility views. They are reported as info",
  "Anything the catalog does not know about, such as field length changes and most removed function modules",
  "Project management",
];

function weightsBlock(result: AnalysisResult): string {
  const w = result.meta.effort;
  const perSeverity = SEVERITIES.map((s) => `${s} ${w.hoursPerFinding[s]} h`).join(", ");
  const perRule = Object.entries(w.hoursByRule)
    .flatMap(([rule, byRule]) => SEVERITIES.filter((s) => byRule[s] !== undefined).map((s) => `<code>${esc(rule)}</code> ${s} ${byRule[s]} h`))
    .join(", ");
  let from = 0;
  const sizes = w.sizeFactors
    .map((s) => {
      const label = s.maxStatements === null ? `more than ${n(from)} statements` : `up to ${n(s.maxStatements)} statements`;
      from = s.maxStatements ?? from;
      return `${label} × ${s.factor}`;
    })
    .join(", ");
  return `<details class="fold"><summary>How the hours are calculated${result.meta.effortIsDefault ? "" : " (weights changed with <code>--config</code>)"}</summary>
<p>Per object: the hours of its findings, the 2nd and later finding of the same rule and target counted at × ${w.repeatFactor}; multiplied by a size factor; plus ${w.objectOverheadHours} h once for each object that needs a change.</p>
<table><tbody>
<tr><th scope="row">Hours per finding</th><td>${perSeverity}</td></tr>
${perRule ? `<tr><th scope="row">Exceptions by rule</th><td>${perRule}</td></tr>` : ""}
<tr><th scope="row">Size factor</th><td>${sizes}</td></tr>
<tr><th scope="row">Range shown</th><td>calculated hours × ${w.range.low} to × ${w.range.high}. This is a fixed spread, not a measured confidence interval.</td></tr>
</tbody></table>
<p class="muted">${
    result.meta.effortIsDefault
      ? "These are the built-in weights. They are assumptions and have not been calibrated against finished projects."
      : "These weights were set with <code>--config</code>. The built-in ones differ."
  }</p></details>`;
}

function effortSection(result: AnalysisResult): string {
  const { summary, meta } = result;
  const usage = summary.usage;
  const rows: { label: string; range: EffortRange; note: string }[] = [
    { label: "All scanned code", range: summary.effortAll, note: `${n(summary.objectsWithEffort)} of ${plural(summary.objects, "object")} to change` },
  ];
  if (usage?.split) {
    rows.push({ label: "Code seen running", range: usage.effortUsed, note: plural(usage.usedObjects, "object") });
    rows.push({ label: "Code not seen in the usage data", range: usage.effortUnused, note: `${plural(usage.unusedObjects, "object")}. Not seen is not proof that the code is unused.` });
    if (usage.unmeasuredObjects > 0) {
      rows.push({ label: "Code that usage data cannot measure", range: usage.effortUnmeasured, note: `${plural(usage.unmeasuredObjects, "object")}: Smart Forms, enhancements, interfaces, includes whose program is not in the export` });
    }
  }
  const max = niceMax(Math.max(...rows.map((row) => row.range.high)));
  const body = rows
    .map(
      (row) =>
        `<tr><th scope="row">${row.label}<div class="note">${row.note}</div></th><td class="range-cell">${rangeBar(row.range, max)}</td><td class="num strong">${hours(row.range)}</td><td class="num">${days(row.range)}</td></tr>`,
    )
    .join("");
  const axis =
    summary.effortAll.likely > 0
      ? `<tr class="axis"><th></th><td class="range-cell"><div class="ticks"><span>0</span><span>${n(max / 2)}</span><span>${n(max)} h</span></div></td><td></td><td></td></tr>`
      : "";

  let usageNote: string;
  if (!usage) {
    usageNote = `<p class="muted">No usage data was supplied, so there is no split by what runs. Run again with <code>--usage</code> to add it.</p>`;
  } else {
    const examples =
      usage.unmatchedExamples.length > 0
        ? ` Examples of custom names that matched nothing: ${usage.unmatchedExamples
            .slice(0, 8)
            .map((e) => `<code>${esc(e)}</code>`)
            .join(", ")}.`
        : "";
    const indirect = Object.entries(usage.matchedBy)
      .filter(([kind]) => kind !== "object")
      .map(([kind, count]) => `${n(count)} by ${esc(kind)}`);
    const how = indirect.length > 0 ? ` Names tied to an object indirectly: ${indirect.join(", ")}.` : "";
    usageNote = `<p class="muted">Usage data: ${esc(usage.source ?? "source not stated")}, ${
      usage.windowDays === undefined ? "window length not stated" : `${esc(usage.windowDays)} days`
    }. ${n(usage.rows)} rows read, ${n(usage.keys)} distinct names, ${n(usage.matchedKeys)} of them match a scanned object, ${n(usage.unmatchedCustomKeys)} custom names match nothing.${how}${examples}</p>`;
  }
  return `<section><h2>Code-fix effort for the flagged lines</h2>
<p>A <strong>lower bound</strong>, not a project estimate. It prices fixing and unit-testing the lines flagged below, found with a catalog of ${catalogSize(result)}. SAP's own checks cover far more.</p>
<table class="effort"><thead><tr><th>Scope</th><th class="range-cell">Range, with the calculated value marked</th><th class="num">Hours</th><th class="num">Person-days</th></tr></thead><tbody>${body}${axis}</tbody></table>
${usageNote}
<h3>Not included in these hours</h3>
<ul class="two">${NOT_INCLUDED.map((item) => `<li>${item}</li>`).join("")}</ul>
${weightsBlock(result)}</section>`;
}

const TECHNICAL_AREA = "Database-dependent code";

/** The functional area a finding belongs to: from the catalog for tables and transactions, technical otherwise. */
function areaOf(finding: Finding): string {
  return finding.area ?? TECHNICAL_AREA;
}

function group(findings: readonly Finding[], keyOf: (f: Finding) => string | undefined): Map<string, Finding[]> {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const key = keyOf(finding);
    if (key === undefined) continue;
    const list = groups.get(key) ?? [];
    list.push(finding);
    groups.set(key, list);
  }
  return groups;
}

/** Rows that carry hours first, then by size. */
function ranked(groups: Map<string, Finding[]>, code: boolean): (RankRow & { objects: number })[] {
  const priced = (counts: Record<Severity, number>) => counts.high + counts.medium + counts.low;
  return [...groups.entries()]
    .map(([label, list]) => ({ label, code, counts: severityCounts(list), objects: new Set(list.map((f) => `${f.objectType}:${f.objectName}`)).size, total: list.length }))
    .sort((a, b) => priced(b.counts) - priced(a.counts) || b.total - a.total || (a.label < b.label ? -1 : 1));
}

function findingsSection(result: AnalysisResult): string {
  const { summary } = result;
  if (summary.findings === 0) return `<section><h2>What was flagged</h2><p>Nothing. See the limits below before reading that as good news.</p></section>`;
  const all = result.objects.flatMap((o) => o.findings);

  const severity = partsBar(
    SEVERITIES.map((s) => ({ name: SEVERITY_NAME[s], value: summary.bySeverity[s], fill: `k-${s}` })),
    "Findings by severity",
  );
  const areas = ranked(group(all, areaOf), false);
  const targets = ranked(group(all, (f) => f.target), true);

  const ruleRows = RULES.filter((rule) => summary.byRule[rule.id])
    .map((rule) => `<tr><td><code>${esc(rule.id)}</code></td><td>${esc(rule.title)}</td><td class="num">${n(summary.byRule[rule.id] ?? 0)}</td></tr>`)
    .join("");
  const targetTable = targets
    .map(
      (t) =>
        `<tr><td><code>${esc(t.label)}</code></td>${SEVERITIES.map((s) => `<td class="num">${t.counts[s] > 0 ? n(t.counts[s]) : ""}</td>`).join("")}<td class="num">${n(t.objects)}</td></tr>`,
    )
    .join("");

  return `<section><h2>What was flagged</h2>
<p>${plural(summary.findings, "finding")} in ${plural(summary.objectsWithFindings, "object")}. High, medium and low findings carry hours. Info findings mark code that keeps working and is worth a look; they carry none.</p>
${severity}
<div class="cols">
<div><h3>By area</h3>${rankBars(areas)}<p class="note">Both lists put findings that carry hours first.</p></div>
<div><h3>By table or transaction${targets.length > TOP_TARGETS ? `, top ${TOP_TARGETS} of ${targets.length}` : ""}</h3>${targets.length > 0 ? rankBars(targets.slice(0, TOP_TARGETS)) : '<p class="muted">No finding names a table or transaction.</p>'}</div>
</div>
${
  targets.length > 0
    ? `<details class="fold"><summary>All ${plural(targets.length, "table and transaction", "tables and transactions")} as a table</summary><table><thead><tr><th>Target</th>${SEVERITIES.map((s) => `<th class="num">${SEVERITY_NAME[s]}</th>`).join("")}<th class="num">Objects</th></tr></thead><tbody>${targetTable}</tbody></table></details>`
    : ""
}
<h3>By rule</h3>
<table><thead><tr><th>Rule</th><th>What it finds</th><th class="num">Findings</th></tr></thead><tbody>${ruleRows}</tbody></table>
</section>`;
}

const TYPE_NAME: Readonly<Record<string, string>> = {
  PROG: "Programs and includes",
  CLAS: "Classes",
  INTF: "Interfaces",
  FUGR: "Function groups",
  TYPE: "Type pools",
  SSFO: "Smart Forms",
  ENHO: "Enhancement implementations",
};

function typesSection(result: AnalysisResult): string {
  const types = new Map<string, { objects: number; lines: number; change: number; effort: EffortRange }>();
  for (const obj of result.objects) {
    const entry = types.get(obj.type) ?? { objects: 0, lines: 0, change: 0, effort: { low: 0, likely: 0, high: 0 } };
    entry.objects++;
    entry.lines += obj.lines;
    if (obj.effort.likely > 0) entry.change++;
    entry.effort = { low: entry.effort.low + obj.effort.low, likely: entry.effort.likely + obj.effort.likely, high: entry.effort.high + obj.effort.high };
    types.set(obj.type, entry);
  }
  const rows = [...types.entries()]
    .sort((a, b) => b[1].effort.likely - a[1].effort.likely || b[1].objects - a[1].objects)
    .map(
      ([type, t]) =>
        `<tr><th scope="row">${esc(TYPE_NAME[type] ?? type)} <span class="muted">${esc(type)}</span></th><td class="num">${n(t.objects)}</td><td class="num">${n(t.lines)}</td><td class="num">${n(t.change)}</td><td class="num strong">${hours(t.effort)}</td></tr>`,
    )
    .join("");
  return `<section><h2>By kind of object</h2>
<table><thead><tr><th>Kind</th><th class="num">Objects</th><th class="num">Lines</th><th class="num">To change</th><th class="num">Hours</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function objectsSection(result: AnalysisResult): string {
  const withEffort = result.objects.filter((o) => o.effort.likely > 0);
  if (withEffort.length === 0) return "";
  const hasUsage = result.summary.usage?.split === true;
  const rows = withEffort
    .slice(0, TOP_OBJECTS)
    .map(
      (o) =>
        `<tr><td><a href="#o${result.objects.indexOf(o)}">${esc(o.name)}</a> <span class="muted">${esc(o.type)}</span></td><td class="num">${n(o.statements)}</td><td>${severityList(o)}</td>${
          hasUsage ? `<td>${usageCell(o)}</td>` : ""
        }<td class="num strong">${hours(o.effort)}</td></tr>`,
    )
    .join("");
  return `<section><h2>Objects needing the most work</h2>
<p class="muted">The ${n(Math.min(TOP_OBJECTS, withEffort.length))} largest of ${plural(withEffort.length, "object")} to change. Every object is listed at the end of the report.</p>
<table><thead><tr><th>Object</th><th class="num">Statements</th><th>Findings</th>${hasUsage ? "<th>Usage</th>" : ""}<th class="num">Hours</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

/** The size of the catalog, for running text. */
function catalogSize(result: AnalysisResult): string {
  const c = result.meta.catalog;
  return `${n(c.tables)} tables, ${n(c.transactions)} transaction codes and ${plural(c.functions, "function module")}`;
}

function catalogChecks(result: AnalysisResult): string {
  const c = result.meta.catalog;
  const total = c.checked + c.partly + c.unchecked;
  const rest = [c.partly ? `${n(c.partly)} only in part` : "", c.unchecked ? `${n(c.unchecked)} not at all` : ""].filter(Boolean).join(", ");
  let user = "";
  if (c.user) {
    const unsupported = Object.entries(c.user.unsupported).sort((a, b) => b[1] - a[1]);
    const skipped = unsupported.reduce((total, [, count]) => total + count, 0);
    user =
      ` ${n(c.user.added)} more entries come from the catalog file ${esc(c.user.file)} and were not checked by ${esc(result.meta.tool)}.` +
      (c.user.alreadyKnown > 0 ? ` ${n(c.user.alreadyKnown)} of its entries name an object the built-in catalog already describes; the built-in entry was used.` : "") +
      (skipped > 0
        ? ` ${n(skipped)} of its rows were not used, because no rule checks their object type (${unsupported
            .slice(0, 6)
            .map(([type, count]) => `${esc(type)} ${n(count)}`)
            .join(", ")}${unsupported.length > 6 ? ", ..." : ""}).`
        : "");
  }
  return `${n(c.checked)} of its ${n(total)} built-in entries were checked against the public text of SAP's Simplification List for S/4HANA 2023${
    rest ? `, ${rest}` : ""
  }. No SAP Note was opened, and other releases can differ.${user}`;
}

function limitsSection(result: AnalysisResult): string {
  const { summary } = result;
  const items = [
    "This is a static scan of the source text. It does not know data types, so it cannot find problems such as the material number length change.",
    `The catalog has ${catalogSize(result)}. It is not SAP's Simplification Database. ${catalogChecks(result)} A clean report does not mean the code is ready.`,
    "Only ABAP source is scanned. Dictionary objects, customizing, and code that the export does not contain (modifications, user exits in SAP includes) are not.",
    `Not checked: ${plural(summary.byRule["dynamic-sql"] ?? 0, "statement")} with a table name decided at run time.`,
    `Not checked: ${plural(summary.byRule["dynamic-transaction"] ?? 0, "call")} with a transaction code decided at run time.`,
    "Names of tables and transactions that sit in a constant or a variable are resolved by matching text within one object. A name set in another object, passed as a parameter or built at run time is not resolved.",
    `${n(summary.unparsedStatements)} of ${plural(summary.statements, "statement")} could not be parsed and were not checked.`,
    "Findings marked as heuristic follow the source top to bottom, not the real call order, and can be wrong.",
  ];
  const skipped = result.skippedFiles;
  const skippedList =
    skipped.length > 0
      ? `<h3 id="skipped">Files that were not analysed</h3><p>${n(skipped.length)} of ${plural(summary.files.found, "source file")}. Findings in them are missing from this report.</p><ul class="files">${skipped
          .slice(0, SKIPPED_SHOWN)
          .map((f) => `<li><code>${esc(f.file)}</code><span>${esc(f.reason)}</span></li>`)
          .join("")}</ul>${skipped.length > SKIPPED_SHOWN ? `<p class="muted">${n(skipped.length - SKIPPED_SHOWN)} more are listed in report.json.</p>` : ""}`
      : "";
  return `<section><h2>What this report does not cover</h2><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>${skippedList}</section>`;
}

function detailSection(result: AnalysisResult): string {
  const blocks = result.objects
    .map((o, index) => ({ o, index }))
    .filter(({ o }) => o.findings.length > 0)
    .map(({ o, index }) => {
      const rows = o.findings
        .map(
          (f) =>
            `<li><div class="f-head">${badge(f.severity)}<span>${esc(f.message)}${f.confidence === "medium" ? ' <span class="muted">Heuristic.</span>' : ""}${
              f.verified === "partly"
                ? ' <span class="muted">Catalog entry only partly checked against SAP\'s documents.</span>'
                : f.verified === "unchecked"
                  ? ' <span class="muted">Catalog entry not checked against SAP\'s documents.</span>'
                  : f.verified === "user"
                    ? ' <span class="muted">From your catalog file.</span>'
                    : ""
            }${
              f.note ? ` <span class="muted">SAP Note ${esc(f.note)}.</span>` : ""
            }</span></div><div class="f-code"><span class="f-where">${esc(f.file)}, line ${f.line}</span><pre>${esc(f.snippet)}</pre></div></li>`,
        )
        .join("");
      return `<details class="obj" id="o${index}"><summary><span class="o-name">${esc(o.name)}</span><span class="muted">${esc(TYPE_NAME[o.type] ?? o.type)}</span><span class="o-sev">${severityList(o)}</span>${
        o.usage ? `<span class="o-use">${usageCell(o)}</span>` : ""
      }<span class="o-hours">${hours(o.effort)}</span></summary><ol class="findings">${rows}</ol></details>`;
    })
    .join("");
  return blocks ? `<section><h2>Every finding, by object</h2><p class="muted">Sorted by hours. Open an object to see the flagged lines.</p>${blocks}</section>` : "";
}

/*
 * Colours. The blue and the orange come from the project's banner. Severity is
 * one red ramp, dark for high to light for low, with grey for info: it is an
 * ordered scale, so it reads without a legend and survives a greyscale print.
 * Both ramps pass the ordinal checks of the palette validator on a white surface.
 */
const STYLE = `
:root{color-scheme:light;--ink:#0c1b3a;--ink-2:#55627a;--line:#dbe2ee;--panel:#f3f6fb;--surface:#fff;--brand:#0b57d0;--brand-deep:#062e7a;--accent:#f5821f;
--high:#9f1f19;--medium:#d9483d;--low:#ee958c;--info:#9aa3b2;--change:#1757ac;--infoonly:#84b9f3;--clean:#aab3c1;--series:#257de0}
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;background:var(--surface);color:var(--ink);font:15px/1.55 "Avenir Next","Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif}
main{max-width:1060px;margin:0 auto;padding:0 28px 72px}
a{color:var(--brand)}
.muted{color:var(--ink-2)}.strong{font-weight:600}
.top{display:flex;align-items:center;gap:28px;padding:28px 0 22px;border-bottom:3px solid var(--ink)}
.mark{flex:none;background:linear-gradient(100deg,#1b8df0,var(--brand) 45%,var(--brand-deep));color:#fff;font-weight:800;font-style:italic;font-size:30px;line-height:1;letter-spacing:-.02em;padding:14px 26px 16px 22px;transform:skewX(-10deg);box-shadow:6px 6px 0 var(--accent)}
.mark span{display:block;transform:skewX(10deg)}
.top h1{font-size:26px;line-height:1.2;margin:0;font-weight:700}
.meta{display:flex;flex-wrap:wrap;gap:4px 28px;margin:6px 0 0;padding:0}
.meta div{display:flex;gap:6px}.meta dt{color:var(--ink-2)}.meta dd{margin:0;font-weight:600}
.warn{border-left:5px solid var(--accent);background:#fff6ec;padding:14px 18px;margin:26px 0 0}
.warn strong{display:block;font-size:16px}.warn p{margin:6px 0 0}
.lead{padding-top:30px}
.headline{font-size:34px;line-height:1.18;font-weight:700;letter-spacing:-.015em;margin:0 0 18px;max-width:22em}
h2{font-size:22px;line-height:1.25;margin:52px 0 10px;padding-top:22px;border-top:1px solid var(--line);font-weight:700}
h3{font-size:16px;margin:26px 0 10px;font-weight:700}
p{margin:10px 0;max-width:76ch}
ul,ol{margin:8px 0;padding-left:22px;max-width:76ch}
ul.two{columns:2;column-gap:48px;max-width:none}ul.two li{break-inside:avoid}
.parts{display:flex;gap:2px;height:28px;margin:14px 0 8px}
.parts span{flex:0 0 auto;flex-basis:0;min-width:3px;border-radius:4px;font-size:13px;font-weight:600;line-height:28px;padding-left:8px;white-space:nowrap}
.legend{display:flex;flex-wrap:wrap;gap:4px 22px;list-style:none;padding:0;margin:0 0 14px;max-width:none}
.legend li,.sev{display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
.key{display:inline-block;width:11px;height:11px;border-radius:3px;flex:none}
.k-high{background:var(--high);color:#fff}.k-medium{background:var(--medium);color:#fff}.k-low{background:var(--low);color:var(--ink)}.k-info{background:var(--info);color:var(--ink)}
.o-change{background:var(--change);color:#fff}.o-info{background:var(--infoonly);color:var(--ink)}.o-clean{background:var(--clean);color:var(--ink)}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:0 48px}
.rank{display:grid;grid-template-columns:minmax(96px,max-content) 1fr;gap:7px 14px;align-items:center}
.rank-name{white-space:nowrap}
.rank-track{display:flex;align-items:center;gap:8px;min-width:0}
.rank-bar{display:flex;gap:2px;height:14px;min-width:3px;flex:none;max-width:calc(100% - 56px)}
.rank-bar i{flex:0 0 auto;flex-basis:0;min-width:2px}.rank-bar i:last-child{border-radius:0 4px 4px 0}
.rank-value{font-variant-numeric:tabular-nums;color:var(--ink-2)}
table{border-collapse:collapse;width:100%;margin:10px 0}
th,td{text-align:left;padding:8px 12px 8px 0;border-bottom:1px solid var(--line);vertical-align:top;font-weight:400}
thead th{font-size:13px;color:var(--ink-2);font-weight:600;border-bottom-color:var(--ink)}
tbody th{font-weight:600}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;padding-right:0;padding-left:12px}
td.num+td:not(.num),th.num+th:not(.num){padding-left:28px}
.note{font-weight:400;color:var(--ink-2);font-size:13px}
.effort .range-cell{width:38%;vertical-align:middle}
.range{position:relative;height:16px;border-left:1px solid var(--line)}
.range-bar{position:absolute;top:4px;height:8px;border-radius:4px;background:var(--series);opacity:.45}
.range-dot{position:absolute;top:2px;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:var(--change);box-shadow:0 0 0 2px var(--surface)}
.axis td,.axis th{border-bottom:0;padding-top:2px}
.ticks{display:flex;justify-content:space-between;font-size:12px;color:var(--ink-2);font-variant-numeric:tabular-nums}
code,pre{font:13px/1.5 ui-monospace,"SF Mono","Cascadia Mono",Consolas,Menlo,monospace}
.fold,.obj{border:1px solid var(--line);border-radius:6px;margin:10px 0;padding:0 14px}
.fold>summary,.obj>summary{cursor:pointer;padding:10px 0}
.fold[open],.obj[open]{padding-bottom:10px}
.obj>summary{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 16px}
.o-name{font-weight:700}.o-sev{display:inline-flex;gap:14px}.o-hours{margin-left:auto;font-weight:600;font-variant-numeric:tabular-nums}
.findings{list-style:none;padding:0;margin:0;max-width:none}
.findings li{border-top:1px solid var(--line);padding:10px 0}
.f-head{display:grid;grid-template-columns:84px 1fr;gap:10px;align-items:start}.f-head .sev{margin-top:1px}
.f-code{margin:8px 0 0 94px;border-left:3px solid var(--line);background:var(--panel);padding:6px 12px}
.f-where{display:block;font-size:12px;color:var(--ink-2)}
pre{margin:2px 0 0;white-space:pre-wrap;word-break:break-word}
.files{list-style:none;padding:0;max-width:none}.files li{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:16px;padding:5px 0;border-bottom:1px solid var(--line)}.files code{word-break:break-all}
footer{margin-top:56px;padding-top:14px;border-top:3px solid var(--ink);color:var(--ink-2);font-size:13px}
@media (max-width:640px){.top{flex-direction:column;align-items:flex-start}.headline{font-size:26px}.f-head{grid-template-columns:1fr}.f-code{margin-left:0}.effort .range-cell{display:none}ul.two{columns:1}main{padding:0 16px 48px}.cols{grid-template-columns:1fr}}
@media print{main{max-width:none;padding:0}h2{break-after:avoid}tr,li,.parts,.rank{break-inside:avoid}a{color:inherit;text-decoration:none}.fold>summary,.obj>summary{cursor:default}}
`;

export function renderHtml(result: AnalysisResult): string {
  const { meta } = result;
  const warnings =
    result.warnings.length > 0 ? `<div class="warn" role="alert"><strong>Read this first</strong>${result.warnings.map((w) => `<p>${esc(w)}</p>`).join("")}</div>` : "";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Custom code scan${meta.input ? `: ${esc(meta.input)}` : ""}</title><style>${STYLE}</style></head>
<body><main>
<header class="top"><div class="mark"><span>${esc(meta.tool)}</span></div>
<div><h1>Custom code scan</h1>
<dl class="meta">${meta.input ? `<div><dt>Folder</dt><dd>${esc(meta.input)}</dd></div>` : ""}<div><dt>Scanned on</dt><dd>${esc(meta.generatedAt.slice(0, 10))}</dd></div></dl></div></header>
${warnings}
${leadSection(result)}
${effortSection(result)}
${findingsSection(result)}
${typesSection(result)}
${objectsSection(result)}
${limitsSection(result)}
${detailSection(result)}
<footer>Made with ${esc(meta.tool)} ${esc(meta.toolVersion)} (github.com/ozgursarioglan/zapscope), an independent open-source project. Not affiliated with or endorsed by SAP SE. The report contains source code excerpts: handle it like the code.</footer>
</main></body></html>
`;
}
