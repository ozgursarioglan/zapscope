import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, renderCsv, renderHtml } from "../src/index.js";
import type { AnalysisResult } from "../src/index.js";

const KONV_READ = "SELECT * FROM konv INTO TABLE lt_konv WHERE knumv = lv_knumv.\n";

/** Every file is either in an object or in the skipped list, and the counts say so. */
function assertAccounted(result: AnalysisResult, inputFiles: number): void {
  const analysed = result.objects.flatMap((o) => o.files);
  assert.equal(new Set(analysed).size, analysed.length, "a file is in two objects");
  assert.equal(result.summary.files.found, inputFiles);
  assert.equal(result.summary.files.analysed, analysed.length);
  assert.equal(result.summary.files.skipped, result.skippedFiles.length);
  assert.equal(result.summary.files.found, result.summary.files.analysed + result.summary.files.skipped);
}

test("accounting: Smart Forms and enhancement code is scanned under its own object", () => {
  const files = [
    { filename: "src/zinvoice.ssfo.gcoding.abap", raw: KONV_READ },
    { filename: "src/zinvoice.ssfo.6fe0fb93.abap", raw: "DATA lv_x TYPE i.\n" },
    { filename: "src/zenh_check.enho.405fa1d8.abap", raw: "UPDATE vbuk SET gbstk = 'C' WHERE vbeln = lv_vbeln.\n" },
    { filename: "src/zreport.prog.abap", raw: "REPORT zreport.\n" },
  ];
  const result = analyze(files);
  assertAccounted(result, 4);
  assert.equal(result.summary.files.skipped, 0);
  assert.deepEqual(result.warnings, []);

  const form = result.objects.find((o) => o.type === "SSFO");
  assert.equal(form?.name, "ZINVOICE");
  assert.deepEqual(form?.files, ["src/zinvoice.ssfo.6fe0fb93.abap", "src/zinvoice.ssfo.gcoding.abap"]);
  assert.deepEqual(
    form?.findings.map((f) => [f.target, f.severity, f.file, f.line]),
    [["KONV", "high", "src/zinvoice.ssfo.gcoding.abap", 1]],
  );

  const enhancement = result.objects.find((o) => o.type === "ENHO");
  assert.equal(enhancement?.name, "ZENH_CHECK");
  assert.deepEqual(
    enhancement?.findings.map((f) => [f.target, f.severity]),
    [["VBUK", "high"]],
  );
});

test("accounting: upper-case names and names that are not abapGit names are still scanned", () => {
  const files = [
    { filename: "ZUPPER.PROG.ABAP", raw: `REPORT zupper.\n${KONV_READ}` },
    { filename: "zfi_post.v2.abap", raw: `REPORT zfi_post.\n${KONV_READ}` },
    { filename: "zfi_old.backup.abap", raw: `REPORT zfi_old.\n${KONV_READ}` },
    { filename: "#abc#zprog.prog.abap", raw: `REPORT /abc/zprog.\n${KONV_READ}` },
  ];
  const result = analyze(files);
  assertAccounted(result, 4);
  assert.equal(result.summary.files.skipped, 0);
  assert.ok(result.objects.every((o) => o.lines > 0 && o.statements === 2));
  assert.deepEqual(
    result.objects.map((o) => `${o.type} ${o.name} ${o.findings.length}`).sort(),
    ["PROG /ABC/ZPROG 1", "PROG ZFI_OLD.BACKUP 1", "PROG ZFI_POST.V2 1", "PROG ZUPPER 1"],
  );
});

test("accounting: a second file with the same name is skipped and reported, never merged", () => {
  const files = [
    { filename: "prd/zsame.prog.abap", raw: "REPORT zsame.\n" },
    { filename: "dev/zsame.prog.abap", raw: `REPORT zsame.\n${KONV_READ}` },
    { filename: "dev/zother.abap", raw: "REPORT zother.\n" },
    { filename: "dev/zother.prog.abap", raw: "REPORT zother.\n" },
  ];
  const result = analyze(files);
  assertAccounted(result, 4);
  // Sorted by path, so the result does not depend on the order the files were read in.
  assert.deepEqual(result.objects.find((o) => o.name === "ZSAME")?.files, ["dev/zsame.prog.abap"]);
  assert.equal(result.objects.find((o) => o.name === "ZSAME")?.findings.length, 1);
  assert.deepEqual(
    result.skippedFiles.map((f) => f.file),
    ["dev/zother.prog.abap", "prd/zsame.prog.abap"],
  );
  assert.match(result.skippedFiles[0]?.reason ?? "", /names the same object as dev\/zother\.abap/);
  assert.match(result.skippedFiles[1]?.reason ?? "", /another copy of PROG ZSAME is in dev and was analysed/);
  assert.match(result.warnings[0] ?? "", /2 of 4 source files were not analysed/);
  assert.deepEqual(analyze([...files].reverse()).objects, result.objects);
});

test("accounting: two copies of a function group are not mixed into one object", () => {
  const files = [
    { filename: "sysa/zfg.fugr.lzfgtop.abap", raw: "FUNCTION-POOL zfg.\n" },
    { filename: "sysa/zfg.fugr.z_fm_one.abap", raw: "FUNCTION z_fm_one.\nENDFUNCTION.\n" },
    { filename: "sysb/zfg.fugr.lzfgtop.abap", raw: "FUNCTION-POOL zfg.\n" },
    { filename: "sysb/zfg.fugr.z_fm_two.abap", raw: `FUNCTION z_fm_two.\n${KONV_READ}ENDFUNCTION.\n` },
  ];
  const result = analyze(files);
  assertAccounted(result, 4);
  assert.deepEqual(result.objects.map((o) => [o.type, o.name, o.files, o.findings.length]), [["FUGR", "ZFG", ["sysa/zfg.fugr.lzfgtop.abap", "sysa/zfg.fugr.z_fm_one.abap"], 0]]);
  assert.deepEqual(
    result.skippedFiles.map((f) => f.file),
    ["sysb/zfg.fugr.lzfgtop.abap", "sysb/zfg.fugr.z_fm_two.abap"],
  );
});

test("accounting: unreadable input is counted, not lost", () => {
  const result = analyze(
    [
      { filename: "zutf16.prog.abap", raw: "R\u0000E\u0000P\u0000O\u0000R\u0000T\u0000" },
      { filename: "zok.prog.abap", raw: "REPORT zok.\n" },
    ],
    { skipped: [{ file: "linked", reason: "symbolic link, not followed" }] },
  );
  assertAccounted(result, 3);
  assert.deepEqual(
    result.skippedFiles.map((f) => [f.file, f.reason.split(" ").slice(0, 2).join(" ")]),
    [
      ["linked", "symbolic link,"],
      ["zutf16.prog.abap", "not UTF-8"],
    ],
  );
  const html = renderHtml(result);
  assert.ok(html.includes('3 source files found: 1 analysed, <a href="#skipped">2 not analysed</a>'));
  assert.ok(html.includes("Files that were not analysed"));
  assert.ok(html.includes("<code>zutf16.prog.abap</code>"));
});

test("accounting: function groups and class includes are fully accounted for", () => {
  const files = [
    { filename: "zfg.fugr.saplzfg.abap", raw: "INCLUDE lzfgtop.\nINCLUDE lzfguxx.\n" },
    { filename: "zfg.fugr.lzfgtop.abap", raw: "FUNCTION-POOL zfg.\n" },
    { filename: "zfg.fugr.z_fm_one.abap", raw: `FUNCTION z_fm_one.\n${KONV_READ}ENDFUNCTION.\n` },
    { filename: "zcl_a.clas.abap", raw: "CLASS zcl_a DEFINITION PUBLIC.\nENDCLASS.\nCLASS zcl_a IMPLEMENTATION.\nENDCLASS.\n" },
    { filename: "zcl_a.clas.locals_imp.abap", raw: "CLASS lcl_x DEFINITION.\nENDCLASS.\nCLASS lcl_x IMPLEMENTATION.\nENDCLASS.\n" },
    { filename: "zcl_a.clas.testclasses.abap", raw: "CLASS ltc_x DEFINITION FOR TESTING.\nENDCLASS.\nCLASS ltc_x IMPLEMENTATION.\nENDCLASS.\n" },
    { filename: "zif_a.intf.abap", raw: "INTERFACE zif_a PUBLIC.\nENDINTERFACE.\n" },
  ];
  const result = analyze(files);
  assertAccounted(result, 7);
  assert.equal(result.summary.files.skipped, 0);
  assert.deepEqual(result.objects.map((o) => `${o.type} ${o.name} ${o.files.length}`).sort(), ["CLAS ZCL_A 3", "FUGR ZFG 3", "INTF ZIF_A 1"]);
});

test("report: the first screen says what the hours are, what they leave out and which weights were used", () => {
  const files = [
    { filename: "zinfo.prog.abap", raw: "REPORT zinfo.\nSELECT * FROM bsis INTO TABLE lt_bsis.\n" },
    { filename: "zwork.prog.abap", raw: `REPORT zwork.\n${KONV_READ}` },
  ];
  const result = analyze(files, { input: "export" });
  assert.equal(result.summary.objectsWithFindings, 2);
  assert.equal(result.summary.objectsWithEffort, 1);
  assert.equal(result.meta.effortIsDefault, true);
  assert.deepEqual(result.meta.effort.sizeFactors.at(-1), { maxStatements: null, factor: 1.5 });
  assert.ok(result.meta.catalog.tables > 0 && result.meta.catalog.transactions > 0);

  const html = renderHtml(result);
  assert.ok(html.includes("lower bound"));
  assert.ok(html.includes("Not included in these hours"));
  assert.ok(html.includes("1 of 2 custom objects has lines to fix"));
  assert.ok(html.includes('aria-label="Objects by result: Lines to fix 1, Info findings only 1"'));
  assert.ok(html.includes("All 2 source files found were analysed"));
  assert.ok(html.includes("high 4 h, medium 2 h, low 0.5 h, info 0 h"));
  assert.ok(html.includes("These are the built-in weights."));
  assert.ok(!html.includes("readiness"));
  assert.ok(!html.includes("retire"));
});

test("csv: cells that a spreadsheet would run as a formula are neutralised", () => {
  const result = analyze([{ filename: "=1+1.prog.abap", raw: `REPORT zx.\n${KONV_READ}` }]);
  const row = renderCsv(result).trim().split("\r\n")[1] ?? "";
  assert.ok(row.startsWith("PROG,'=1+1,"), row);
  assert.ok(row.includes(",'=1+1.prog.abap,"), row);
});
