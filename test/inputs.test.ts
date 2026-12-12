import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, DEFAULT_EFFORT, mergeEffortConfig, parseUsage, renderHtml } from "../src/index.js";

const BDC = "REPORT zbdc.\nCALL TRANSACTION 'XD02' USING lt_bdc MODE 'N'.\nSELECT * FROM konv INTO TABLE lt_konv.\nSELECT * FROM vbuk INTO TABLE lt_vbuk.\n";

test("config: values that are not understood are errors, not silently ignored", () => {
  const bad: [unknown, RegExp][] = [
    [{ hoursPerFinding: { high: "6" } }, /hoursPerFinding\.high: expected a number of at least 0, got "6"/],
    [{ hoursPerFindng: { high: 40 } }, /unknown setting "hoursPerFindng"/],
    [{ hoursPerFinding: { hihg: 4 } }, /unknown severity "hihg"/],
    [{ hoursPerFinding: { high: -4 } }, /hoursPerFinding\.high/],
    [{ objectOverheadHours: "1" }, /objectOverheadHours/],
    [{ objectOverheadHours: null }, /objectOverheadHours/],
    [{ repeatFactor: 2 }, /repeatFactor: expected a number from 0 to 1/],
    [{ range: { low: 2, high: 0.5 } }, /range\.low: expected a number from 0 to 1/],
    [{ range: { high: 0.5 } }, /range\.high: expected a number of at least 1/],
    [{ hoursByRule: { "obsolete-transation": { high: 8 } } }, /unknown rule "obsolete-transation"/],
    [{ sizeFactors: null }, /sizeFactors: expected a list/],
    [{ sizeFactors: [{ maxStatements: 100, factor: 1 }] }, /last entry needs "maxStatements": null/],
    [{ sizeFactors: [{ maxStatements: 500, factor: 1 }, { maxStatements: 100, factor: 2 }, { maxStatements: null, factor: 3 }] }, /limits must rise/],
    [[], /expected an object/],
    ["high", /expected an object/],
  ];
  for (const [config, message] of bad) assert.throws(() => mergeEffortConfig(config), message, JSON.stringify(config));
});

test("config: overriding one severity of a rule keeps the built-in values of the others", () => {
  const effort = mergeEffortConfig({ hoursByRule: { "obsolete-transaction": { medium: 8 } } });
  assert.deepEqual(effort.hoursByRule["obsolete-transaction"], { high: 16, medium: 8 });
  assert.deepEqual(DEFAULT_EFFORT.hoursByRule["obsolete-transaction"], { high: 16 }, "the defaults must not be changed by a merge");
  // Batch input 16, KONV 4, VBUK 4, overhead 1.
  assert.equal(analyze([{ filename: "zbdc.prog.abap", raw: BDC }], { effort }).objects[0]?.effort.likely, 25);
});

test("config: the weights that were used are in the report", () => {
  const effort = mergeEffortConfig({ hoursPerFinding: { high: 6 }, sizeFactors: [{ maxStatements: 50, factor: 1 }, { maxStatements: null, factor: 2 }] });
  const result = analyze([{ filename: "zbdc.prog.abap", raw: BDC }], { effort });
  assert.equal(result.meta.effortIsDefault, false);
  assert.equal(result.meta.effort.hoursPerFinding.high, 6);
  assert.deepEqual(result.meta.effort.sizeFactors, [{ maxStatements: 50, factor: 1 }, { maxStatements: null, factor: 2 }]);
  // The report survives a round trip through JSON with the open size limit intact.
  const reread = JSON.parse(JSON.stringify(result)) as typeof result;
  assert.deepEqual(mergeEffortConfig(reread.meta.effort), effort);

  const html = renderHtml(result);
  assert.ok(html.includes("high 6 h, medium 2 h"));
  assert.ok(html.includes("These weights were set with <code>--config</code>."));
  assert.ok(!html.includes("These are the built-in weights."));
});

test("usage: files that cannot be read exactly are rejected with the line", () => {
  const bad: [string, string, RegExp][] = [
    ["", "u.csv", /the file is empty/],
    ["  \n\n", "u.csv", /the file is empty/],
    ['PROG,ZMAIN,"1,23"\n', "u.csv", /line 1: execution count "1,23" is not a whole number/],
    ["PROG;ZMAIN;10\nPROG;ZTWO;1.234,567\n", "u.csv", /line 2: execution count "1\.234,567"/],
    ["PROG;ZMAIN;12.5\n", "u.csv", /line 1: execution count "12\.5"/],
    ["PROG,ZMAIN,\n", "u.csv", /line 1: execution count "" is not a whole number/],
    ["PROG,ZMAIN,0x10\n", "u.csv", /not a whole number/],
    ["PROG,,5\n", "u.csv", /line 1: no object name/],
    ["OBJECT,OBJ_NAME,PROCTYPE,PROCNAME,CLASSNAME\nPROG,ZMAIN,FORM,F1,\n", "u.csv", /header needs a name column .* and a count column/],
    ["PROG,ZMAIN,FORM,F1,,10\n", "u.csv", /no header row found and the line has 6 columns/],
    ["type,name,executions\n", "u.csv", /header but no data rows/],
    ['PROG,"ZMAIN,10\n', "u.csv", /quoted cell is never closed/],
    ["P\u0000R\u0000O\u0000G\u0000", "u.csv", /looks like UTF-16/],
    ['{"objects":[{"name":"ZMAIN","executions":"5"}]}', "u.json", /objects\[0\]: "executions" must be a whole number/],
    ['{"windowDays":"<img src=x>","objects":[]}', "u.json", /"windowDays" must be a whole number of days above 0/],
    ['{"windowDays":-5,"objects":[]}', "u.json", /"windowDays"/],
    ['{"objects":{}}', "u.json", /needs an "objects" list/],
    ["{not json", "u.txt", /not valid JSON/],
  ];
  for (const [raw, filename, message] of bad) assert.throws(() => parseUsage(raw, filename), message, JSON.stringify(raw));
  assert.throws(() => parseUsage("PROG,ZMAIN\n", "exports/u.csv"), /^Error: Usage file exports\/u\.csv: line 1/);
});

test("usage: quoted cells, named columns in any order and JSON without the extension are read", () => {
  const quoted = parseUsage('﻿"PROG","ZMAIN","412"\r\n"PROG","Z,ODD",3\r\n', "u.csv");
  assert.equal(quoted.rows, 2);
  assert.equal(quoted.executions.get("PROG:ZMAIN"), 412);
  assert.equal(quoted.executions.get("PROG:Z,ODD"), 3);

  const named = parseUsage("OBJ_NAME\tOBJECT\tPROCNAME\tCOUNTER\nZMAIN\tPROG\tF1\t7\nZMAIN\tPROG\tF2\t5\n", "scmon.txt");
  assert.equal(named.rows, 2);
  assert.equal(named.executions.get("PROG:ZMAIN"), 12);

  // An execution count has no decimals, so groups of three digits can only be thousands.
  const grouped = parseUsage('PROG,ZMAIN,"1,234"\nPROG,ZTWO,1.234.567\nPROG,ZTHREE,12 345\n', "u.csv");
  assert.deepEqual([grouped.executions.get("PROG:ZMAIN"), grouped.executions.get("PROG:ZTWO"), grouped.executions.get("PROG:ZTHREE")], [1234, 1234567, 12345]);

  const oldMac = parseUsage("PROG,ZMAIN,1\rPROG,ZTWO,2\r", "u.csv");
  assert.equal(oldMac.rows, 2);

  const json = parseUsage('{"source":"SCMON","windowDays":400,"objects":[{"type":"PROG","name":"zmain","executions":9}]}', "usage.txt");
  assert.deepEqual([json.source, json.windowDays, json.rows, json.executions.get("PROG:ZMAIN")], ["SCMON", 400, 1, 9]);
});

const SPLIT_FILES = [
  { filename: "zmain.prog.abap", raw: "REPORT zmain.\nSELECT * FROM konv INTO TABLE lt_konv.\n" },
  { filename: "zfg.fugr.z_fm_one.abap", raw: "FUNCTION z_fm_one.\nSELECT * FROM vbuk INTO TABLE lt_vbuk.\nENDFUNCTION.\n" },
  { filename: "zcl_a.clas.abap", raw: "CLASS zcl_a DEFINITION PUBLIC.\nENDCLASS.\nCLASS zcl_a IMPLEMENTATION.\nENDCLASS.\n" },
  { filename: "zif_a.intf.abap", raw: "INTERFACE zif_a PUBLIC.\nENDINTERFACE.\n" },
  { filename: "zform.ssfo.gcoding.abap", raw: "SELECT * FROM konv INTO TABLE lt_konv.\n" },
];

test("usage: a file in which nothing matches is ignored and said so, not turned into 'nothing runs'", () => {
  const usage = parseUsage("FUNC,Z_FM_GONE,1000\nPROG,SAPLZGONE,50\nPROG,ZCL_GONE=====================CP,9\nTRAN,ZSD01,3\nPROG,RSUSR002,4\n", "st03n.csv");
  const result = analyze(SPLIT_FILES, { usage });
  assert.equal(result.summary.usage?.split, false);
  assert.deepEqual(
    [result.summary.usage?.rows, result.summary.usage?.keys, result.summary.usage?.matchedKeys, result.summary.usage?.unmatchedCustomKeys],
    [5, 5, 0, 4],
  );
  assert.ok(result.objects.every((o) => o.usage === undefined));
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0] ?? "", /The usage file was ignored: none of its 5 names matches a scanned object/);
  assert.match(result.warnings[0] ?? "", /same system/);
  assert.match(result.warnings[0] ?? "", /1 are main programs .* not in the export; 1 are class pools .*; 1 are function modules .*; 1 are transaction codes whose program is not in the export, or that the export has no definition for/);

  const html = renderHtml(result);
  assert.ok(html.includes("Read this first"));
  assert.ok(!html.includes("Code not seen in the usage data"));
  assert.ok(html.includes("<code>FUNC Z_FM_GONE</code>"));
});

test("usage: a low match rate and a short window are warned about, interfaces are not called unused", () => {
  const usage = parseUsage(
    JSON.stringify({
      source: "SCMON",
      windowDays: 7,
      objects: [
        { type: "PROG", name: "ZMAIN", executions: 10 },
        { type: "PROG", name: "SAPLZGONE", executions: 5 },
        { type: "FUNC", name: "Z_FM_GONE", executions: 5 },
      ],
    }),
    "usage.json",
  );
  const result = analyze(SPLIT_FILES, { usage });
  const u = result.summary.usage;
  assert.equal(u?.split, true);
  assert.deepEqual([u?.usedObjects, u?.unusedObjects, u?.unmeasuredObjects], [1, 2, 2]);
  // The Smart Form's hours are in neither "running" nor "not seen".
  assert.deepEqual([u?.effortUsed.likely, u?.effortUnused.likely, u?.effortUnmeasured.likely], [5, 5, 5]);
  assert.match(result.objects.find((o) => o.type === "SSFO")?.usage?.unmeasured ?? "", /Smart Form/);
  assert.equal((u?.usedObjects ?? 0) + (u?.unusedObjects ?? 0) + (u?.unmeasuredObjects ?? 0), result.summary.objects);
  assert.match(result.objects.find((o) => o.type === "INTF")?.usage?.unmeasured ?? "", /interface/);
  assert.match(result.warnings[0] ?? "", /Only 1 of the 3 custom names in the usage file match a scanned object/);
  assert.match(result.warnings[1] ?? "", /collected for 7 days.*shorter than 13 months/);

  const html = renderHtml(result);
  assert.ok(html.includes("Code not seen in the usage data"));
  assert.ok(html.includes("Not seen is not proof that the code is unused."));
  assert.ok(html.includes("3 rows read, 3 distinct names, 1 of them match a scanned object, 2 custom names match nothing."));
  assert.ok(!html.includes("retire"));
});

test("usage: a full-year window with matching names gives no warning", () => {
  const usage = parseUsage('{"source":"SCMON","windowDays":400,"objects":[{"type":"PROG","name":"ZMAIN","executions":1},{"type":"FUGR","name":"ZFG","executions":1},{"type":"PROG","name":"RSUSR002","executions":1}]}', "u.json");
  const result = analyze(SPLIT_FILES, { usage });
  assert.deepEqual(result.warnings, []);
  assert.equal(result.summary.usage?.usedObjects, 2);
});

test("usage: names as SCMON, SUSG and the workload statistics write them are tied to the object", () => {
  const files = [
    ...SPLIT_FILES,
    { filename: "zfg.fugr.saplzfg.abap", raw: "FUNCTION-POOL zfg.\nINCLUDE lzfgu01.\n" },
    { filename: "zrep.prog.abap", raw: "REPORT zrep.\nSELECT * FROM vbuk INTO TABLE lt_vbuk.\n" },
    { filename: "zidle.prog.abap", raw: "REPORT zidle.\n" },
  ];
  const cases: [string, string, string][] = [
    ["PROG,SAPLZFG,5\n", "FUGR:ZFG", "main program"],
    ["FUNC,Z_FM_ONE,5\n", "FUGR:ZFG", "function module"],
    [",z_fm_one,5\n", "FUGR:ZFG", "function module"],
    ["PROG,LZFGU01,5\n", "FUGR:ZFG", "include"],
    ["PROG,ZCL_A=========================CP,5\n", "CLAS:ZCL_A", "class pool"],
    ["PROG,ZCL_A=========================CM001,5\n", "CLAS:ZCL_A", "class pool"],
    ["PROG,ZCL_A====CP,5\n", "CLAS:ZCL_A", "class pool"],
    ["TRAN,ZSD01,5\n", "PROG:ZREP", "transaction"],
    ["REPORT,ZREP,5\n", "PROG:ZREP", "name only"],
    ["CLAS,ZCL_A,5\n", "CLAS:ZCL_A", "object"],
  ];
  for (const [raw, object, kind] of cases) {
    const result = analyze(files, { usage: parseUsage(raw, "u.csv"), transactions: new Map([["ZSD01", "ZREP"]]) });
    const used = result.objects.filter((o) => o.usage?.used).map((o) => `${o.type}:${o.name}`);
    assert.deepEqual(used, [object], raw);
    assert.deepEqual(result.summary.usage?.matchedBy, { [kind]: 1 }, raw);
  }
  // A method or form row names a part of an object, and a transaction without a definition is not guessed.
  for (const raw of ["METH,ZREP,5\nPROG,ZMAIN,1\n", "TRAN,ZREP,5\nPROG,ZMAIN,1\n"]) {
    const result = analyze(files, { usage: parseUsage(raw, "u.csv") });
    assert.equal(result.objects.find((o) => o.name === "ZREP")?.usage?.used, false, raw);
  }
});

test("usage: SCMON and SUSG columns and the text export of an ALV list are read as they are", () => {
  const scmon = parseUsage(
    "ROOTTYPE\tROOTNAME\tOBJECT\tOBJ_NAME\tPROCTYPE\tPROCNAME\tCLASSNAME\tCOUNTER\n" +
      "TRAN\tZSD01\tCLAS\tZCL_A\tMETH\tRUN\tZCL_A\t9.120\n" +
      "TRAN\tZSD01\tCLAS\tZCL_A\tMETH\tCHECK\tZCL_A\t880\n" +
      "SUBM\tZMAIN\tPROG\tZMAIN\t\t\t\t3\n",
    "scmon.txt",
  );
  assert.deepEqual([scmon.rows, scmon.executions.get("CLAS:ZCL_A"), scmon.executions.get("PROG:ZMAIN")], [3, 10000, 3]);

  // SUSG lists the program that ran. It is used when the object columns do not name a scanned object.
  const susg = parseUsage("PROGNAME;OBJ_TYPE;OBJ_NAME;COUNTER;LAST_USED\nSAPLZFG;FUGR;ZFG_RENAMED;12;20260930\nZMAIN;;;4;20260101\n", "susg.csv");
  assert.equal(susg.programs.get("FUGR:ZFG_RENAMED"), "SAPLZFG");
  const result = analyze(SPLIT_FILES, { usage: susg });
  assert.deepEqual(result.objects.filter((o) => o.usage?.used).map((o) => `${o.name} ${o.usage?.executions}`).sort(), ["ZFG 12", "ZMAIN 4"]);

  const alv = parseUsage(
    [
      "12.12.2026                    Usage data",
      "",
      "---------------------------------------------",
      "|Object Type|Object Name      |    Counter|",
      "---------------------------------------------",
      "|PROG       |ZMAIN            |      1.234|",
      "|CLAS       |ZCL_A            |          7|",
      "---------------------------------------------",
      "|Object Type|Object Name      |    Counter|",
      "---------------------------------------------",
      "|FUGR       |ZFG              |         55|",
      "---------------------------------------------",
    ].join("\r\n"),
    "alv.txt",
  );
  assert.deepEqual([alv.rows, alv.executions.get("PROG:ZMAIN"), alv.executions.get("CLAS:ZCL_A"), alv.executions.get("FUGR:ZFG")], [3, 1234, 7, 55]);
});

test("usage: an include whose program is not in the export is not measurable, not 'not seen'", () => {
  const files = [
    { filename: "zmain.prog.abap", raw: "REPORT zmain.\nINCLUDE zmain_f01.\n" },
    { filename: "zmain_f01.prog.abap", raw: "FORM f.\nSELECT * FROM konv INTO TABLE lt_konv.\nENDFORM.\n" },
    { filename: "zxvvau01.prog.abap", raw: "SELECT * FROM vbuk INTO TABLE lt_vbuk.\n" },
    { filename: "zother.prog.abap", raw: "REPORT zother.\n" },
  ];
  const result = analyze(files, { usage: parseUsage("PROG,ZOTHER,1\n", "u.csv") });
  const usage = new Map(result.objects.map((o) => [o.name, o.usage]));
  assert.match(usage.get("ZXVVAU01")?.unmeasured ?? "", /including program is not in the export/);
  // Its program is in the export and did not run: that is a real "not seen".
  assert.equal(usage.get("ZMAIN_F01")?.unmeasured, undefined);
  assert.equal(usage.get("ZMAIN_F01")?.used, false);
  assert.deepEqual([result.summary.usage?.usedObjects, result.summary.usage?.unusedObjects, result.summary.usage?.unmeasuredObjects], [1, 2, 1]);
});
