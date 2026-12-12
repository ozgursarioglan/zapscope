# zapscope

<p align="center">
  <img src="assets/banner.png" alt="ZAP: an SAP system with so much custom Z code that it earned a new first letter" width="100%">
</p>

A "ZAP" is an SAP system with so much custom Z code that it has become its own product. zapscope scans exported ABAP for a known set of changes that a move from ECC to S/4HANA requires, and shows where they are and roughly what fixing them costs.

It runs offline on files you have already exported. Nothing is sent anywhere.

> **Prototype.** A first look, not a replacement for SAP's own checks. Read [Know before you use it](#know-before-you-use-it).

<p align="center">
  <img src="assets/report.png" alt="The first screen of a zapscope report: 142 of 1,084 custom objects have lines to fix, the code-fix effort as a range, and the findings by severity, area and table" width="820">
</p>

<p align="center"><sub>Report for a public repository of real custom code: 2,775 files and 700,000 lines, scanned in about 8 seconds.</sub></p>

## Quick start

Needs Node.js 22 or later.

```sh
git clone https://github.com/ozgursarioglan/zapscope.git
cd zapscope
npm install
npm run build
node dist/src/cli.js path/to/abap-source
```

You get `report.html` (the page above), `findings.csv` and `report.json` in `./zapscope-report`.

The source folder is an [abapGit](https://abapgit.org) export. Add `--usage usage.csv` to split the result by what runs in production, and `--config weights.json` to use your own hours. Formats are in the [reference](docs/reference.md).

## How it works

<p align="center">
  <img src="assets/architecture.png" alt="zapscope takes an ABAP source export, a built-in catalog and optional effort weights and usage data, runs five steps (collect files, parse, check the rules, price the findings, match usage) and writes report.html, findings.csv and report.json. Everything runs on your machine; exporting from the SAP system with abapGit is a separate step." width="100%">
</p>

## What it checks

| Rule | Finds |
|---|---|
| `table-access` | Reads and writes of tables that changed: FI index and totals tables, SD status tables, `KONV`, material documents, stock tables |
| `obsolete-transaction` | `CALL TRANSACTION` to replaced transactions, such as customer and vendor maintenance. Batch input is rated highest. |
| `unordered-select` | Code that relies on the row order of a `SELECT` without `ORDER BY` |
| `native-sql`, `db-hint` | `EXEC SQL`, ADBC and database hints |
| `dynamic-sql` | Table names decided at run time, which the other rules cannot check |

Programs, classes, function groups, Smart Forms and enhancement implementations are scanned. Every file is accounted for: the report says how many were found, analysed and skipped, and why.

## Know before you use it

- **The hours are a lower bound for code fixes.** No testing, redesign, forms, interfaces or project management. The weights are assumptions, not measurements.
- **The catalog is small.** 43 tables and 28 transaction codes, some unverified. On code that had been through a real conversion, zapscope flagged about 5% of the statements SAP's checks had marked. A clean report does not mean the code is ready.
- **No type information.** Field length changes, such as the material number, are not found.
- **Usage data needs reshaping.** Raw SCMON or ST03N exports do not match yet. Not seen running is not proof that code is unused.
- **You need the export first.** That means abapGit on the system. A read-only extractor is on the roadmap.
- **The report contains source code excerpts.** Handle it like the code.

Details: [docs/reference.md](docs/reference.md).

## Roadmap

1. Correct and extend the catalog, and read a Simplification Database export supplied by the user.
2. Read SCMON and SUSG exports as they are.
3. A read-only ABAP extractor, so that abapGit is not needed.

## Development

```sh
npm test
```

Parsing is done by [`@abaplint/core`](https://github.com/abaplint/abaplint) (MIT).

## License

Apache-2.0. See [LICENSE](LICENSE).

An independent open-source project, not affiliated with or endorsed by SAP SE. SAP, ABAP and S/4HANA are trademarks of SAP SE.
