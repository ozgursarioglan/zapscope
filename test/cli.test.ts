import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { AnalysisResult } from "../src/index.js";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  return { status, stdout, stderr };
}

/** A small export: one program, one Smart Form, two copies of a program, and a linked file. */
function fixture(): { root: string; source: string; out: string } {
  const root = mkdtempSync(join(tmpdir(), "zapscope-test-"));
  const source = join(root, "export");
  mkdirSync(join(source, "dev"), { recursive: true });
  mkdirSync(join(source, "prd"));
  writeFileSync(join(source, "dev", "zmain.prog.abap"), "REPORT zmain.\nSELECT * FROM konv INTO TABLE lt_konv.\n");
  writeFileSync(join(source, "dev", "zform.ssfo.gcoding.abap"), "SELECT * FROM vbuk INTO TABLE lt_vbuk.\n");
  writeFileSync(join(source, "prd", "zmain.prog.abap"), "REPORT zmain.\n");
  symlinkSync(join(source, "dev", "zmain.prog.abap"), join(source, "zlink.prog.abap"));
  return { root, source, out: join(root, "out") };
}

test("cli: every file found is either analysed or listed, in the console and in the report", (t) => {
  const { root, source, out } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const result = run([source, "--out", out]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^4 source files found: 2 analysed, 2 not analysed$/m);
  assert.match(result.stdout, /Lower bound, not a project estimate/);
  assert.match(result.stderr, /WARNING: 2 of 4 source files were not analysed/);

  const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8")) as AnalysisResult;
  assert.deepEqual(report.summary.files, { found: 4, analysed: 2, skipped: 2 });
  assert.deepEqual(
    report.skippedFiles.map((f) => f.file),
    ["prd/zmain.prog.abap", "zlink.prog.abap"],
  );
  assert.deepEqual(report.objects.map((o) => `${o.type} ${o.name}`).sort(), ["PROG ZMAIN", "SSFO ZFORM"]);
  // The folder name only, never the path of the machine the scan ran on.
  assert.equal(report.meta.input, "export");
  assert.ok(!readFileSync(join(out, "report.html"), "utf8").includes(root));
});

test("cli: bad input stops the run with one line and no report", (t) => {
  const { root, source, out } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "config.json");
  const usage = join(root, "usage.csv");

  writeFileSync(config, '{"hoursPerFinding":{"high":"6"}}');
  let result = run([source, "--config", config, "--out", out]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^zapscope: Effort config, hoursPerFinding\.high: expected a number/);
  assert.ok(!result.stderr.includes("    at "), "no stack trace");

  writeFileSync(config, "{not json");
  result = run([source, "--config", config, "--out", out]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /not valid JSON/);

  writeFileSync(usage, "PROG,ZMAIN,12x4\n");
  result = run([source, "--usage", usage, "--out", out]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /line 1: execution count "12x4" is not a whole number/);

  for (const args of [[source, "--usage", join(root, "missing.csv")], [source, "--bogus"], [join(root, "missing-dir")]]) {
    result = run([...args, "--out", out]);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /^zapscope: /);
    assert.ok(!result.stderr.includes("    at "), "no stack trace");
  }
  assert.throws(() => readFileSync(join(out, "report.json")), /ENOENT/);

  result = run(["--version"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^zapscope \d+\.\d+\.\d+\n$/);
});

test("cli: a usage file that matches nothing is ignored loudly", (t) => {
  const { root, source, out } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const usage = join(root, "usage.csv");
  writeFileSync(usage, "TRAN,ZSD01,5\n");

  const result = run([source, "--usage", usage, "--out", out]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /WARNING: The usage file was ignored/);
  assert.ok(!result.stdout.includes("code seen running"));
});

test("cli: an export of the extractor, an SCMON list and a catalog file work together", (t) => {
  const root = mkdtempSync(join(tmpdir(), "zapscope-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "export");
  const out = join(root, "out");
  mkdirSync(source);
  // The extractor writes every include of a class and of a function group as its own file.
  const files: Record<string, string> = {
    "zcl_price.clas.cu.abap": "class ZCL_PRICE definition public create public .\npublic section.\n  methods READ.\n",
    "zcl_price.clas.cm001.abap": "method READ.\n  SELECT * FROM konv INTO TABLE lt_konv.\nendmethod.\n",
    "zfg.fugr.saplzfg.abap": "INCLUDE lzfgtop.\nINCLUDE lzfgu01.\n",
    "zfg.fugr.lzfgtop.abap": "FUNCTION-POOL zfg.\n",
    "zfg.fugr.lzfgu01.abap": "FUNCTION z_status.\n  SELECT * FROM vbuk INTO TABLE lt_vbuk.\nENDFUNCTION.\n",
    "zrep.prog.abap": "REPORT zrep.\nSELECT * FROM zold INTO TABLE lt_old.\n",
    "zidle.prog.abap": "REPORT zidle.\nSELECT * FROM vbup INTO TABLE lt_vbup.\n",
    "zapscope-transactions.tsv": "tcode\tprogram\nZR01\tZREP\n",
    "zapscope-manifest.tsv": "object_type\tobject_name\tpackage\tauthor\tinclude\tfile\n",
  };
  for (const [name, raw] of Object.entries(files)) writeFileSync(join(source, name), raw);
  const usage = join(root, "scmon.txt");
  writeFileSync(
    usage,
    "OBJECT\tOBJ_NAME\tPROCTYPE\tPROCNAME\tCLASSNAME\tCOUNTER\n" +
      "PROG\tZCL_PRICE=====================CP\tMETH\tREAD\tZCL_PRICE\t1.200\n" +
      "FUNC\tZ_STATUS\t\t\t\t40\n" +
      "TRAN\tZR01\t\t\t\t7\n",
  );
  const catalog = join(root, "catalog.csv");
  writeFileSync(catalog, "object_type;object_name;note\nTABL;ZOLD;123\nDTEL;MATNR;\n");

  let result = run([source, "--usage", usage, "--usage-days", "400", "--catalog", catalog, "--out", out]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^7 source files found: 7 analysed, 0 not analysed$/m);
  assert.match(result.stdout, /3 of 3 names match a scanned object/);
  assert.equal(result.stderr, "");

  const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8")) as AnalysisResult;
  const byName = new Map(report.objects.map((o) => [o.name, o]));
  assert.deepEqual(
    ["ZCL_PRICE", "ZFG", "ZREP", "ZIDLE"].map((name) => [byName.get(name)?.type, byName.get(name)?.usage?.executions, byName.get(name)?.findings.length]),
    [
      ["CLAS", 1200, 1],
      ["FUGR", 40, 1],
      ["PROG", 7, 1],
      ["PROG", 0, 1],
    ],
  );
  assert.deepEqual(report.summary.usage?.matchedBy, { "class pool": 1, "function module": 1, transaction: 1 });
  assert.equal(report.summary.usage?.windowDays, 400);
  assert.equal(byName.get("ZREP")?.findings[0]?.verified, "user");
  assert.deepEqual(report.meta.catalog.user, { file: "catalog.csv", rows: 2, added: 1, alreadyKnown: 0, unsupported: { DTEL: 1 } });

  result = run([source, "--usage-days", "400", "--out", out]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--usage-days needs --usage/);
  result = run([source, "--usage", usage, "--usage-days", "a year", "--out", out]);
  assert.match(result.stderr, /--usage-days: expected a whole number of days above 0/);
  result = run([source, "--catalog", join(root, "missing.csv"), "--out", out]);
  assert.match(result.stderr, /^zapscope: Cannot read the catalog file/);
});
