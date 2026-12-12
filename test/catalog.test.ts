import assert from "node:assert/strict";
import { test } from "node:test";
import { FUNCTIONS } from "../src/catalog/functions.js";
import { TABLES } from "../src/catalog/tables.js";
import { TRANSACTIONS } from "../src/catalog/transactions.js";
import { analyze, parseCatalog, renderCsv, renderHtml } from "../src/index.js";
import type { Finding } from "../src/index.js";

function scan(body: string, filename = "ztest.prog.abap"): Finding[] {
  const result = analyze([{ filename, raw: `REPORT ztest.\n${body}\n` }]);
  return result.objects.flatMap((o) => o.findings);
}

function of(findings: Finding[], rule: string): Finding[] {
  return findings.filter((f) => f.rule === rule);
}

test("catalog: every entry names its source and how far it was checked", () => {
  const all = [...Object.entries(TABLES), ...Object.entries(TRANSACTIONS), ...Object.entries(FUNCTIONS)];
  for (const [name, entry] of all) {
    if (entry.verified === "unchecked") assert.ok(["VBRK", "VBRP"].includes(name), `${name} is unchecked`);
    else assert.match(entry.source, /Simplification List|Migration Guide/, name);
    assert.ok(entry.change.length > 20, name);
  }
  const { catalog } = analyze([]).meta;
  assert.equal(catalog.tables, Object.keys(TABLES).length);
  assert.equal(catalog.checked + catalog.partly + catalog.unchecked, all.length);
  // The billing tables: known only from the marks SAP's check left in converted code.
  assert.equal(catalog.unchecked, 2);
  // The six document index tables and BSEG: the change is in the source, the consequence is not.
  assert.equal(catalog.partly, 7);
});

test("catalog: entries the audit found wrong are corrected", () => {
  // FD33 stays available; the MB codes exist but must not be used; MBST has its own BAPI.
  assert.equal(TRANSACTIONS.FD33, undefined);
  for (const code of ["MB02", "MB03", "MB04", "MB05", "MBNL", "MBRL", "MBSF", "MBSL", "MBSU", "MBBM"]) assert.ok(TRANSACTIONS[code], code);
  assert.match(TRANSACTIONS.MB1B?.change ?? "", /codes still exist.*old lock concept/);
  assert.equal(TRANSACTIONS.MB1B?.note, "2210569");
  assert.match(TRANSACTIONS.MBST?.advice ?? "", /BAPI_GOODSMVT_CANCEL/);
  assert.match(TRANSACTIONS.MB03?.advice ?? "", /MIGO_DIALOG/);
  for (const code of ["F.28", "FCV1", "FD24", "VKM1", "VKM5", "VBO1", "VB(D", "V-03", "XK06", "V+21"]) assert.ok(TRANSACTIONS[code], code);

  // The asset tables remain; nothing says a write fails.
  for (const table of ["ANEA", "ANEK", "ANEP", "ANLC", "ANLP", "BSIM", "FAGLFLEXA", "COEP"]) {
    const entry = TABLES[table];
    assert.match(entry?.change ?? "", /still exists.*redirected to the compatibility view/, table);
    assert.doesNotMatch(`${entry?.change} ${entry?.onWrite}`, /fail/i, table);
  }
  assert.match(TABLES.ANEP?.change ?? "", /FAAV_ANEP/);
  assert.match(TABLES.BSIM?.change ?? "", /accounting documents for materials.*V_BSIM/);
  // AR/AP indexes no longer send developers to ACDOCA.
  assert.doesNotMatch(JSON.stringify(TABLES.BSID), /ACDOCA/);
  assert.match(TABLES.COSP?.change ?? "", /COSP_BAK/);
  assert.equal(TABLES.VBOX?.note, "2267377");
  assert.match(TABLES.KONV?.onRead ?? "", /Swapping the table name is not enough/);
  assert.equal(TABLES.VAKPA?.verified, "partly");
});

test("table-access: tables added in the second pass", () => {
  const findings = of(
    scan(`
SELECT SINGLE klimk FROM knkk INTO lv_limit WHERE kunnr = lv_kunnr.
SELECT * FROM vbfa INTO TABLE lt_flow WHERE vbelv = lv_vbeln.
SELECT * FROM bseg INTO TABLE lt_bseg WHERE belnr = lv_belnr.
SELECT * FROM coep INTO TABLE lt_coep WHERE objnr = lv_objnr.
SELECT * FROM marc INTO TABLE lt_marc WHERE matnr = lv_matnr.
UPDATE mssa SET salab = 0 WHERE matnr = lv_matnr.
UPDATE anep SET anbtr = 0 WHERE anln1 = lv_anln1.`),
    "table-access",
  );
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity, f.verified]),
    [
      ["KNKK", "high", "checked"],
      ["VBFA", "low", "checked"],
      ["BSEG", "info", "partly"],
      ["COEP", "info", "checked"],
      ["MARC", "info", "checked"],
      ["MSSA", "high", "checked"],
      ["ANEP", "high", "checked"],
    ],
  );
  assert.match(findings[4]?.message ?? "", /V_MARC_MD/);
});

test("table-access: a change to single fields is only reported when the statement names one", () => {
  const findings = of(
    scan(`
SELECT knumh kschl FROM konh INTO TABLE lt_konh WHERE kotabnr = '305'.
SELECT knumh vakey FROM konh INTO TABLE lt_keys WHERE kotabnr = '305'.`),
    "table-access",
  );
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity, f.confidence, f.line]),
    [["KONH", "medium", "medium", 4]],
  );
});

test("table-access: a table name in a literal or a constant is resolved", () => {
  const findings = scan(`
CONSTANTS gc_index TYPE tabname VALUE 'BSIS'.
SELECT * FROM ('KONV') INTO TABLE lt_konv WHERE knumv = lv_knumv.
UPDATE (gc_index) SET augbl = space WHERE bukrs = lv_bukrs.
SELECT * FROM (lv_table) INTO TABLE lt_data.`);
  assert.deepEqual(
    findings.map((f) => [f.rule, f.target, f.severity, f.line]),
    [
      ["table-access", "KONV", "high", 4],
      ["table-access", "BSIS", "high", 5],
      ["dynamic-sql", undefined, "info", 6],
    ],
  );
});

test("obsolete-transaction: codes in constants and variables are resolved", () => {
  const findings = scan(`
CONSTANTS c_vd02 TYPE tcode VALUE 'VD02'.
CONSTANTS: c_other TYPE tcode VALUE 'VA03', c_mb1b(4) VALUE 'MB1B'.
DATA lv_once TYPE tcode.
DATA lv_twice TYPE tcode.
lv_once = 'FD32'.
lv_twice = 'XD02'.
lv_twice = 'VA02'.
CALL TRANSACTION c_vd02 USING lt_bdc MODE 'N' UPDATE 'S'.
CALL TRANSACTION c_mb1b.
CALL TRANSACTION c_other.
CALL TRANSACTION lv_once.
CALL TRANSACTION lv_twice USING lt_bdc.
CALL TRANSACTION p_tcode.
LEAVE TO TRANSACTION sy-tcode.
LEAVE TO TRANSACTION '    '.`);
  assert.deepEqual(
    findings.map((f) => [f.rule, f.target, f.severity, f.confidence, f.line]),
    [
      ["obsolete-transaction", "VD02", "high", "high", 10],
      ["obsolete-transaction", "MB1B", "medium", "high", 11],
      // Read from a variable, which other code could still change.
      ["obsolete-transaction", "FD32", "medium", "medium", 13],
      // Two different values and a parameter: not resolved, and said so.
      ["dynamic-transaction", undefined, "info", "high", 14],
      ["dynamic-transaction", undefined, "info", "high", 15],
    ],
  );
  assert.match(findings[3]?.message ?? "", /not checked\. It uses batch input\./);
  assert.match(findings[0]?.message ?? "", /not supported from S\/4HANA 1809/);
  assert.equal(findings[0]?.note, "2492904");
});

test("obsolete-transaction: batch input through the recorder's routine and through function modules", () => {
  const findings = scan(`
PERFORM bdc_dynpro USING 'SAPMF02D' '0101'.
PERFORM bdc_field USING 'RF02D-KUNNR' lv_kunnr.
PERFORM bdc_transaction USING 'XD02'.
PERFORM bdc_transaction TABLES lt_messages USING 'VA02' lv_mode.
PERFORM show_help USING 'XD02'.
CALL FUNCTION 'BDC_INSERT'
  EXPORTING
    tcode     = 'MB1B'
  TABLES
    dynprotab = lt_bdc.
CALL FUNCTION 'ABAP4_CALL_TRANSACTION'
  EXPORTING
    tcode = 'FD32'
  TABLES
    using_tab = lt_bdc.
CALL FUNCTION 'ABAP4_CALL_TRANSACTION'
  EXPORTING
    tcode = 'XK03'.
CALL FUNCTION 'BDC_INSERT'
  EXPORTING
    tcode     = lv_tcode
  TABLES
    dynprotab = lt_bdc.`);
  assert.deepEqual(
    findings.map((f) => [f.rule, f.target, f.severity, f.confidence, f.line]),
    [
      ["obsolete-transaction", "XD02", "high", "medium", 5],
      ["obsolete-transaction", "MB1B", "high", "high", 8],
      ["obsolete-transaction", "FD32", "high", "high", 13],
      ["obsolete-transaction", "XK03", "info", "high", 18],
      ["dynamic-transaction", undefined, "info", "high", 21],
    ],
  );
  assert.match(findings[0]?.message ?? "", /^Calls XD02 through routine bdc_transaction with batch input\./);
  assert.match(findings[1]?.message ?? "", /^Calls MB1B through a batch input session\./);
});

test("obsolete-transaction: a constant declared in another include of the same object is resolved", () => {
  const result = analyze([
    { filename: "zfg.fugr.lzfgtop.abap", raw: "FUNCTION-POOL zfg.\nCONSTANTS gc_tcode TYPE tcode VALUE 'XK02'.\n" },
    { filename: "zfg.fugr.lzfgf01.abap", raw: "FORM post.\n  CALL TRANSACTION gc_tcode USING gt_bdc MODE 'N'.\nENDFORM.\n" },
    { filename: "zother.prog.abap", raw: "REPORT zother.\nCALL TRANSACTION gc_tcode USING gt_bdc MODE 'N'.\n" },
  ]);
  const findings = result.objects.flatMap((o) => o.findings.map((f) => [o.name, f.rule, f.target]));
  assert.deepEqual(findings, [
    ["ZFG", "obsolete-transaction", "XK02"],
    // The same name in another object is not resolved.
    ["ZOTHER", "dynamic-transaction", undefined],
  ]);
});

test("obsolete-function: function modules SAP stopped supporting", () => {
  const findings = scan(`
CALL FUNCTION 'RFC_CVI_EI_INBOUND_MAIN'
  TABLES
    it_bp_general = lt_general.
CALL FUNCTION 'COCF_SN_GET_LIST_PP'
  EXPORTING
    iv_aufnr = lv_aufnr.
CALL FUNCTION 'Z_MY_FUNCTION'.`);
  assert.deepEqual(
    findings.map((f) => [f.rule, f.target, f.severity, f.note]),
    [
      ["obsolete-function", "RFC_CVI_EI_INBOUND_MAIN", "high", "2506041"],
      ["obsolete-function", "COCF_SN_GET_LIST_PP", "low", "2268112"],
    ],
  );
});

test("effort: the repeat discount does not depend on the order of the statements", () => {
  const plain = "CALL TRANSACTION 'MB1B'.";
  const batch = "CALL TRANSACTION 'MB1B' USING lt_bdc MODE 'N'.";
  const hours = (lines: string[]): number | undefined =>
    analyze([{ filename: "zorder.prog.abap", raw: `REPORT zorder.\n${lines.join("\n")}\n` }]).objects[0]?.effort.likely;
  // The batch input (16 h) is charged in full and the plain calls at a quarter of 2 h, plus 1 h per object.
  assert.equal(hours([plain, batch, plain]), 18);
  assert.equal(hours([batch, plain, plain]), 18);
  assert.equal(hours([plain, plain, batch]), 18);
});

test("reports: the catalog check is stated in the report and on each finding", () => {
  const result = analyze([
    { filename: "zcat.prog.abap", raw: "REPORT zcat.\nSELECT * FROM vakpa INTO TABLE lt_index.\nSELECT * FROM konv INTO TABLE lt_konv.\nCALL TRANSACTION lv_tcode.\n" },
  ]);
  const html = renderHtml(result);
  assert.match(html, /built-in entries were checked against the public text of SAP's Simplification List for S\/4HANA 2023, 7 only in part, 2 not at all\./);
  assert.match(html, /No SAP Note was opened/);
  assert.equal(html.match(/Catalog entry only partly checked/g)?.length, 1);
  assert.match(html, /Not checked: 1 call with a transaction code decided at run time\./);
  const rows = renderCsv(result).trim().split("\n");
  assert.match(rows[0] ?? "", /,sap_note,catalog_entry,file,/);
  assert.match(rows[1] ?? "", /,VAKPA,SD,2198647,partly,/);
  assert.match(rows[0] ?? "", /,target,area,sap_note,/);
  assert.match(rows[2] ?? "", /,KONV,SD\/MM pricing,2220005,checked,/);
});

test("catalog file: its entries are added, built-in entries win, other object types are counted", () => {
  const raw = [
    "Object Type;Object Name;SAP Note;Severity;Title",
    "TABL;ZOLD_STATUS;2198647;high;Status table eliminated",
    "VIEW;V_OLD;;;",
    "TRAN;ZT01;2265093;low;Replaced",
    "FUNC;SD_OLD_READ;2198647;;Removed",
    "TABL;VBUK;999;info;Would hide the built-in entry",
    "DTEL;MATNR;2215424;;Material number extended",
    "DTEL;KUNNR;;;",
    "CLAS;CL_OLD;;;",
  ].join("\n");
  const catalog = parseCatalog(raw, "exports/sdb.csv");
  assert.deepEqual([catalog.file, catalog.rows, catalog.unsupported], ["sdb.csv", 8, { DTEL: 2, CLAS: 1 }]);

  const code = [
    "REPORT zuser.",
    "SELECT * FROM zold_status INTO TABLE lt_a.",
    "UPDATE v_old SET x = 1.",
    "CALL TRANSACTION 'ZT01'.",
    "CALL TRANSACTION 'ZT01' USING lt_bdc.",
    "CALL FUNCTION 'SD_OLD_READ'.",
    "SELECT * FROM vbuk INTO TABLE lt_b.",
  ].join("\n");
  const result = analyze([{ filename: "zuser.prog.abap", raw: code }], { catalog });
  const findings = result.objects[0]?.findings ?? [];
  assert.deepEqual(
    findings.map((f) => [f.target, f.severity, f.verified, f.note]),
    [
      ["ZOLD_STATUS", "high", "user", "2198647"],
      ["V_OLD", "medium", "user", undefined],
      ["ZT01", "low", "user", "2265093"],
      ["ZT01", "high", "user", "2265093"],
      ["SD_OLD_READ", "medium", "user", "2198647"],
      ["VBUK", "high", "checked", "2198647"],
    ],
  );
  assert.match(findings[0]?.message ?? "", /Reads from ZOLD_STATUS\. Status table eliminated\. See SAP Note 2198647\./);
  assert.equal(findings[0]?.area, "Your catalog file");
  assert.deepEqual(result.meta.catalog.user, { file: "sdb.csv", rows: 8, added: 4, alreadyKnown: 1, unsupported: { DTEL: 2, CLAS: 1 } });
  assert.equal(result.meta.catalog.tables, analyze([]).meta.catalog.tables + 2);

  const html = renderHtml(result);
  assert.match(html, /4 more entries come from the catalog file sdb\.csv and were not checked by zapscope\./);
  assert.match(html, /1 of its entries name an object the built-in catalog already describes/);
  assert.match(html, /3 of its rows were not used, because no rule checks their object type \(DTEL 2, CLAS 1\)/);
  assert.ok(html.includes("From your catalog file."));
  assert.match(renderCsv(result), /ZOLD_STATUS,Your catalog file,2198647,user/);
});

test("catalog file: what cannot be read exactly is an error", () => {
  const bad: [string, RegExp][] = [
    ["", /the file is empty/],
    ["TABL,VBUK\n", /no header row found/],
    ["object_type,object_name\n", /header but no data rows/],
    ["object_type,object_name\nTABL,\n", /line 2: no object name/],
    ["object_type,object_name\n,VBUK\n", /line 2: no object type/],
    ["object_type,object_name,severity\nTABL,VBUK,urgent\n", /line 2: severity "urgent" is not one of high, medium, low, info/],
    ["PK\u0003\u0004rest", /ZIP archive/],
    ["o\u0000b\u0000", /UTF-16/],
  ];
  for (const [raw, message] of bad) assert.throws(() => parseCatalog(raw, "c.csv"), message, JSON.stringify(raw));
});
