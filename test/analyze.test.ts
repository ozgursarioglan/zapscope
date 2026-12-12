import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, DEFAULT_EFFORT, mergeEffortConfig, parseUsage, renderCsv, renderHtml } from "../src/index.js";
import type { Finding } from "../src/index.js";

function scan(body: string, filename = "ztest.prog.abap"): Finding[] {
  const result = analyze([{ filename, raw: `REPORT ztest.\n${body}\n` }]);
  return result.objects.flatMap((o) => o.findings);
}

function of(findings: Finding[], rule: string): Finding[] {
  return findings.filter((f) => f.rule === rule);
}

test("table-access: writes to FI index tables are high, reads are info", () => {
  const findings = of(
    scan(`
INSERT bsis FROM ls_bsis.
UPDATE bsak SET augbl = space WHERE bukrs = space.
MODIFY bsid FROM TABLE lt_bsid.
DELETE FROM bsad WHERE bukrs = space.
SELECT * FROM bsik INTO TABLE lt_bsik.`),
    "table-access",
  );
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity, f.line]),
    [
      ["BSIS", "high", 3],
      ["BSAK", "high", 4],
      ["BSID", "high", 5],
      ["BSAD", "high", 6],
      ["BSIK", "info", 7],
    ],
  );
  assert.match(findings[0]?.message ?? "", /^Writes to BSIS/);
  assert.equal(findings[0]?.note, "1976487");
});

test("table-access: reads of tables that are no longer filled are high", () => {
  const findings = of(
    scan(`
SELECT * FROM konv INTO TABLE @DATA(lt_konv) WHERE knumv = @lv_knumv.
SELECT SINGLE * FROM vbuk INTO @DATA(ls_vbuk) WHERE vbeln = @lv_vbeln.
SELECT a~vbeln FROM vbak AS a INNER JOIN vbup AS b ON a~vbeln = b~vbeln INTO TABLE @DATA(lt_join).`),
    "table-access",
  );
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity]),
    [
      ["KONV", "high"],
      ["VBUK", "high"],
      ["VBUP", "high"],
    ],
  );
});

test("table-access: material documents and stock tables", () => {
  const findings = of(
    scan(`
SELECT * FROM mseg INTO TABLE lt_mseg WHERE mblnr = lv_mblnr.
SELECT * FROM mard INTO TABLE lt_mard WHERE matnr = lv_matnr.
UPDATE mard SET labst = 0 WHERE matnr = lv_matnr.
SELECT * FROM mara INTO TABLE lt_mara.`),
    "table-access",
  );
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity, f.line]),
    [
      ["MSEG", "info", 3],
      ["MARD", "info", 4],
      // MARD also holds material master fields, which may still be written.
      ["MARD", "medium", 5],
    ],
  );
});

test("table-access: a table read in the subquery of a write is a read", () => {
  const findings = of(scan(`DELETE FROM zmytab WHERE belnr IN ( SELECT belnr FROM bsis WHERE bukrs = '1000' ).`), "table-access");
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity]),
    [["BSIS", "info"]],
  );
});

test("table-access: internal tables named like a catalog table are ignored", () => {
  assert.deepEqual(scan(`DATA konv TYPE STANDARD TABLE OF konv.\nDELETE konv WHERE kschl = 'PR00'.\nLOOP AT konv INTO ls_konv.\nENDLOOP.`), []);
});

test("dynamic-sql: run-time table names are flagged for manual review", () => {
  const findings = scan(`SELECT * FROM (lv_table) INTO TABLE lt_data.`);
  assert.deepEqual(
    findings.map((f) => [f.rule, f.severity]),
    [["dynamic-sql", "info"]],
  );
});

test("unordered-select: UP TO n ROWS without ORDER BY", () => {
  const findings = of(
    scan(`
SELECT vbeln FROM vbak INTO TABLE lt_a UP TO 10 ROWS WHERE erdat = sy-datum.
SELECT vbeln FROM vbak INTO TABLE lt_b UP TO 10 ROWS WHERE erdat = sy-datum ORDER BY vbeln.
SELECT COUNT(*) FROM vbak UP TO 1 ROWS WHERE erdat = sy-datum.
SELECT SINGLE vbeln FROM vbak INTO lv_vbeln WHERE erdat = sy-datum.`),
    "unordered-select",
  );
  assert.deepEqual(
    findings.map((f) => [f.severity, f.confidence, f.line]),
    [["low", "medium", 3]],
  );
});

test("unordered-select: BINARY SEARCH on an unsorted SELECT result", () => {
  const findings = of(
    scan(`
SELECT * FROM vbak INTO TABLE @DATA(lt_a).
SELECT * FROM vbap INTO CORRESPONDING FIELDS OF TABLE gt_b[].
SELECT * FROM likp INTO TABLE lt_c ORDER BY PRIMARY KEY.
SELECT * FROM lips INTO TABLE lt_d.
SORT gt_b BY vbeln.
READ TABLE lt_a INTO DATA(ls_a) WITH KEY vbeln = lv_vbeln BINARY SEARCH.
READ TABLE lt_a INTO ls_a WITH KEY vbeln = lv_other BINARY SEARCH.
READ TABLE gt_b INTO ls_b WITH KEY vbeln = lv_vbeln BINARY SEARCH.
READ TABLE lt_c INTO ls_c WITH KEY vbeln = lv_vbeln BINARY SEARCH.
READ TABLE lt_d INTO ls_d WITH KEY vbeln = lv_vbeln.
DELETE ADJACENT DUPLICATES FROM lt_d COMPARING vbeln.`),
    "unordered-select",
  );
  assert.deepEqual(
    findings.map((f) => [f.severity, f.line]),
    [
      ["medium", 8],
      ["medium", 13],
    ],
  );
  assert.match(findings[0]?.message ?? "", /lt_a.*line 3/);
  assert.match(findings[1]?.message ?? "", /DELETE ADJACENT DUPLICATES on lt_d.*line 6/);
});

test("native-sql: EXEC SQL blocks, and ADBC once per file", () => {
  const findings = of(
    scan(`
EXEC SQL.
  SELECT COUNT(*) FROM mara
ENDEXEC.
DATA lo_stmt TYPE REF TO cl_sql_statement.
CREATE OBJECT lo_stmt.
DATA lo_con TYPE REF TO cl_sql_connection.`),
    "native-sql",
  );
  assert.deepEqual(
    findings.map((f) => [f.severity, f.confidence, f.line]),
    [
      ["medium", "high", 3],
      ["medium", "medium", 6],
    ],
  );
});

test("db-hint: optimizer hints", () => {
  const findings = of(scan(`SELECT * FROM mara INTO TABLE lt_mara %_HINTS ORACLE 'INDEX("MARA" "MARA~Z01")'.`), "db-hint");
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.severity, "low");
  assert.match(findings[0]?.message ?? "", /ORACLE/);
});

test("obsolete-transaction: batch input is high, a redirected plain call is info", () => {
  const findings = of(
    scan(`
CALL TRANSACTION 'XD02' USING lt_bdc MODE 'N'.
CALL TRANSACTION 'xk03' AND SKIP FIRST SCREEN.
LEAVE TO TRANSACTION 'MB1A'.
CALL TRANSACTION 'VA03' AND SKIP FIRST SCREEN.
CALL TRANSACTION lv_tcode.`),
    "obsolete-transaction",
  );
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity, f.line]),
    [
      ["XD02", "high", 3],
      ["XK03", "info", 4],
      ["MB1A", "medium", 5],
    ],
  );
});

test("clean code has no findings and no effort", () => {
  const result = analyze([{ filename: "zclean.prog.abap", raw: "REPORT zclean.\nSELECT * FROM mara INTO TABLE @DATA(lt_mara).\nWRITE: / lines( lt_mara ).\n" }]);
  assert.equal(result.summary.findings, 0);
  assert.deepEqual(result.summary.effortAll, { low: 0, likely: 0, high: 0 });
  assert.equal(result.summary.unparsedStatements, 0);
});

test("objects: abapGit names give type and name, plain .abap files are programs", () => {
  const result = analyze([
    { filename: "src/zcl_demo.clas.abap", raw: "CLASS zcl_demo DEFINITION PUBLIC.\nENDCLASS.\nCLASS zcl_demo IMPLEMENTATION.\nENDCLASS.\n" },
    { filename: "export/zplain.abap", raw: "REPORT zplain.\n" },
  ]);
  assert.deepEqual(result.objects.map((o) => `${o.type} ${o.name}`).sort(), ["CLAS ZCL_DEMO", "PROG ZPLAIN"]);
});

test("unparsed statements are counted", () => {
  const result = analyze([{ filename: "zbad.prog.abap", raw: "REPORT zbad.\nTHIS IS not abap.\nWRITE 'x'.\n" }]);
  assert.equal(result.summary.unparsedStatements, 1);
  assert.equal(result.summary.statements, 3);
});

test("effort: first finding full price, repeats discounted, overhead once per object", () => {
  const raw = `REPORT zeffort.
INSERT bsis FROM ls_a.
INSERT bsis FROM ls_b.
INSERT bsis FROM ls_c.
SELECT * FROM konv INTO TABLE lt_konv.
SELECT * FROM bsid INTO TABLE lt_bsid.
`;
  const result = analyze([{ filename: "zeffort.prog.abap", raw }]);
  // BSIS write: 4 + 2 × (4 × 0.25) = 6. KONV read: 4. BSID read is info: 0. Overhead: 1.
  assert.equal(result.objects[0]?.effort.likely, 11);
  assert.equal(result.objects[0]?.effort.low, 6.6);
  assert.equal(result.objects[0]?.effort.high, 17.6);
});

test("effort: info-only objects cost nothing, config overrides merge with defaults", () => {
  const files = [{ filename: "zinfo.prog.abap", raw: "REPORT zinfo.\nSELECT * FROM bsis INTO TABLE lt_bsis.\n" }];
  assert.equal(analyze(files).objects[0]?.effort.likely, 0);

  const effort = mergeEffortConfig({ hoursPerFinding: { info: 1 }, objectOverheadHours: 0 });
  assert.equal(effort.hoursPerFinding.high, DEFAULT_EFFORT.hoursPerFinding.high);
  assert.equal(analyze(files, { effort }).objects[0]?.effort.likely, 1);
});

test("usage: splits effort between code seen running and code not seen", () => {
  const files = [
    { filename: "zused.prog.abap", raw: "REPORT zused.\nSELECT * FROM konv INTO TABLE lt_konv.\n" },
    { filename: "zdead.prog.abap", raw: "REPORT zdead.\nSELECT * FROM vbuk INTO TABLE lt_vbuk.\nINSERT bsis FROM ls_bsis.\n" },
  ];
  const usage = parseUsage(JSON.stringify({ source: "SCMON", windowDays: 400, objects: [{ type: "PROG", name: "zused", executions: 42 }] }), "usage.json");
  const result = analyze(files, { usage });
  assert.equal(result.summary.usage?.usedObjects, 1);
  assert.equal(result.summary.usage?.unusedObjects, 1);
  assert.equal(result.summary.usage?.effortUsed.likely, 5);
  assert.equal(result.summary.usage?.effortUnused.likely, 9);
  assert.equal(result.summary.effortAll.likely, 14);
  assert.equal(result.objects.find((o) => o.name === "ZUSED")?.usage?.executions, 42);
});

test("usage: an include is used when a program that includes it ran", () => {
  const files = [
    { filename: "zmain.prog.abap", raw: "REPORT zmain.\nINCLUDE zmain_f01.\n" },
    { filename: "zmain_f01.prog.abap", raw: "INCLUDE zshared_forms.\n" },
    { filename: "zshared_forms.prog.abap", raw: "FORM read.\n  SELECT * FROM konv INTO TABLE lt_konv.\nENDFORM.\n" },
    { filename: "zdead.prog.abap", raw: "REPORT zdead.\nINCLUDE zdead_f01.\n" },
    { filename: "zdead_f01.prog.abap", raw: "FORM read.\n  SELECT * FROM vbuk INTO TABLE lt_vbuk.\nENDFORM.\n" },
  ];
  const usage = parseUsage("PROG,ZMAIN,10\n", "usage.csv");
  const result = analyze(files, { usage });
  const byName = new Map(result.objects.map((o) => [o.name, o.usage]));
  assert.deepEqual(byName.get("ZMAIN_F01"), { executions: 0, used: true, via: ["ZMAIN"] });
  assert.deepEqual(byName.get("ZSHARED_FORMS"), { executions: 0, used: true, via: ["ZMAIN"] });
  assert.deepEqual(byName.get("ZDEAD_F01"), { executions: 0, used: false });
  assert.equal(result.summary.usage?.usedObjects, 3);
  assert.equal(result.summary.usage?.effortUsed.likely, 5);
  assert.equal(result.summary.usage?.effortUnused.likely, 5);
});

test("effort: batch input against a replaced transaction is priced as a rewrite", () => {
  const bdc = analyze([{ filename: "zbdc.prog.abap", raw: "REPORT zbdc.\nCALL TRANSACTION 'XK02' USING lt_bdc MODE 'N'.\n" }]);
  assert.equal(bdc.objects[0]?.effort.likely, 17);
  const plain = analyze([{ filename: "zcall.prog.abap", raw: "REPORT zcall.\nCALL TRANSACTION 'MB03' AND SKIP FIRST SCREEN.\n" }]);
  assert.equal(plain.objects[0]?.effort.likely, 3);
  // XK03 is redirected to BP, so a plain call keeps working and costs nothing.
  const redirected = analyze([{ filename: "zcall.prog.abap", raw: "REPORT zcall.\nCALL TRANSACTION 'XK03' AND SKIP FIRST SCREEN.\n" }]);
  assert.equal(redirected.objects[0]?.effort.likely, 0);
});

test("usage: CSV with header, separators and missing type", () => {
  const usage = parseUsage("type;name;executions\nPROG;ZFOO;3\n;zbar;7\nPROG;ZFOO;2\n", "usage.csv");
  const files = [
    { filename: "zfoo.prog.abap", raw: "REPORT zfoo.\n" },
    { filename: "zbar.prog.abap", raw: "REPORT zbar.\n" },
    { filename: "zbaz.prog.abap", raw: "REPORT zbaz.\n" },
  ];
  const byName = new Map(analyze(files, { usage }).objects.map((o) => [o.name, o.usage]));
  assert.deepEqual(byName.get("ZFOO"), { executions: 5, used: true });
  assert.deepEqual(byName.get("ZBAR"), { executions: 7, used: true });
  assert.deepEqual(byName.get("ZBAZ"), { executions: 0, used: false });
  assert.throws(() => parseUsage("PROG,ZFOO\n", "usage.csv"), /no header row found and the line has 2 columns/);
});

test("reports: HTML escapes source text, CSV quotes it", () => {
  const result = analyze(
    [{ filename: "zrep.prog.abap", raw: `REPORT zrep.\nSELECT * FROM konv INTO TABLE lt_konv WHERE kschl = '<b>"x",y'.\n` }],
    { input: "/src/<repo>" },
  );
  const html = renderHtml(result);
  assert.ok(html.includes("&lt;b&gt;&quot;x&quot;,y"));
  assert.ok(!html.includes("<b>\"x\""));
  assert.ok(html.includes("/src/&lt;repo&gt;"));

  const csv = renderCsv(result);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[1]?.includes(`"SELECT * FROM konv INTO TABLE lt_konv WHERE kschl = '<b>""x"",y'."`));
});
