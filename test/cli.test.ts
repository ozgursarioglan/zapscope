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

  writeFileSync(usage, 'PROG,ZMAIN,"1,234"\n');
  result = run([source, "--usage", usage, "--out", out]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /line 1: execution count "1,234" is not a whole number/);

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
