# zapscope

[![npm version](https://img.shields.io/npm/v/zapscope?logo=npm)](https://www.npmjs.com/package/zapscope) [![Node.js version](https://img.shields.io/node/v/zapscope?logo=nodedotjs&logoColor=white)](https://nodejs.org) [![License](https://img.shields.io/npm/l/zapscope)](LICENSE)

A "ZAP" is an SAP system with so much custom Z code that it has become its own product. zapscope scans exported ABAP for a known set of changes that a move from ECC to S/4HANA requires, and shows where they are and roughly what fixing them costs.

It runs offline on files you have already exported. Nothing is sent anywhere.

> **Prototype.** A first look, not a replacement for SAP's own checks. Read [Know before you use it](#know-before-you-use-it).

<p align="center">
  <img src="assets/report.png" alt="The first screen of a zapscope report: 164 of 1,084 custom objects have lines to fix, the code-fix effort as a range, and the findings by severity, area and table" width="820">
</p>

<p align="center"><sub>Report for a public repository of real custom code: 2,775 files and 700,000 lines, scanned in about 8 seconds.</sub></p>

## Quick start

1. **Export the custom code** from the development system, with [abapGit](https://abapgit.org) or the read-only [extractor](extractor/zapscope_export.prog.abap). Nothing is installed in production. [How to export](docs/reference.md#getting-the-source-out-of-the-system).
2. **Scan the folder** on your own computer. It needs [Node.js](https://nodejs.org) 22 or later.

   ```sh
   npx zapscope path/to/abap-source
   ```

3. **Open `zapscope-report/report.html`.** It is the page above. `findings.csv` and `report.json` are written next to it.

| Option | Adds |
|---|---|
| `--usage scmon.txt` | A split by what runs in production, from an SCMON or SUSG list |
| `--catalog objects.csv` | Your own list of changed SAP objects on top of the built-in catalog |
| `--config weights.json` | Your own hours |

Formats are in the [reference](docs/reference.md).

<p align="center">
  <img src="assets/report-usage.png" alt="The effort section of a report with usage data: hours for all scanned code, for code seen running, for code not seen in the usage data and for code that usage data cannot measure, followed by how many names in the usage file matched a scanned object" width="820">
</p>

<p align="center"><sub>With <code>--usage</code>: the same code split by what runs. The usage data in this picture is a generated sample, not from a real system.</sub></p>

## How it works

<p align="center">
  <img src="assets/architecture.png" alt="zapscope takes an ABAP source export, a catalog of changed SAP objects (built in, plus your own list) and optional effort weights and usage data, runs five steps (collect files, parse, check the rules, price the findings, match usage) and writes report.html, findings.csv and report.json. Everything runs on your computer; exporting from the SAP system with abapGit or the extractor is a separate step." width="100%">
</p>

## What it checks

| Rule | Finds |
|---|---|
| `table-access` | Reads and writes of tables that changed: FI index and totals tables, SD status tables, `KONV`, credit management, material documents, stock tables |
| `obsolete-transaction` | Calls of replaced transactions, such as customer and vendor maintenance, also through a constant or a batch input routine. Batch input is rated highest. |
| `obsolete-function` | Calls of function modules SAP stopped supporting (a handful so far) |
| `unordered-select` | Code that relies on the row order of a `SELECT` without `ORDER BY` |
| `native-sql`, `db-hint` | `EXEC SQL`, ADBC and database hints |
| `dynamic-sql`, `dynamic-transaction` | Table names and transaction codes decided at run time, which the other rules cannot check |

Programs, classes, function groups, Smart Forms and enhancement implementations are scanned. Every file is accounted for: the report says how many were found, analysed and skipped, and why.

## Know before you use it

- **The hours are a lower bound for code fixes.** No testing, redesign, forms, interfaces or project management. The weights are assumptions, not measurements.
- **The catalog is small.** 94 tables, 83 transaction codes and 5 function modules, checked against the public text of SAP's Simplification List for S/4HANA 2023; no SAP Note was opened. On code that had been through a real conversion, zapscope flags 176 of the 736 statements SAP's checks had marked. A clean report does not mean the code is ready.
- **No type information.** Field length changes, such as the material number, are not found.
- **Not seen running is not proof that code is unused.** Usage names are tied to objects by SAP's naming rules for generated programs; a check against a list from a live system is still open.
- **The extractor is new.** It passes a syntax check for ABAP 7.00; its first run on an SAP system is still open. abapGit is the established way to export.
- **The report contains source code excerpts.** Handle it like the code.

Details: [docs/reference.md](docs/reference.md).

## Roadmap

1. Confirm the extractor and the reading of SCMON lists on an SAP system. If you can reach a development system, [15 minutes of your time](docs/try-the-extractor.md) would help.
2. Read SAP's Simplification Database download directly. A sample file is needed first.
3. Calibrate the hours against a finished conversion.

## Development

```sh
git clone https://github.com/ozgursarioglan/zapscope.git
cd zapscope
npm install
npm test
node dist/src/cli.js path/to/abap-source
```

Parsing is done by [`@abaplint/core`](https://github.com/abaplint/abaplint) (MIT).

## Contact

Maintained by [Özgür SARIOĞLAN](https://github.com/ozgursarioglan). Bugs and questions go to the [issue tracker](https://github.com/ozgursarioglan/zapscope/issues); security reports as described in [SECURITY.md](SECURITY.md).

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

An independent open-source project, not affiliated with or endorsed by SAP SE. SAP, ABAP and S/4HANA are trademarks of SAP SE.
