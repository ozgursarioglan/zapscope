# zapscope

<p align="center">
  <img src="assets/banner.png" alt="ZAP: an SAP system with so much custom Z code that it earned a new first letter" width="100%">
</p>

A "ZAP" is what people call an SAP system carrying so much custom Z development that it has become its own product. zapscope measures how much of it you have and what it will cost you. It is an independent open-source project, not affiliated with or endorsed by SAP SE.

Scans ABAP custom code (Z/Y objects) for changes needed before a move from ECC to S/4HANA, and turns the findings into an effort estimate. If you give it usage data, it splits the estimate into code that runs and code that nobody has run.

It works offline on exported source files. Nothing is installed on the SAP system and no code leaves your machine.

> Prototype, not ready for real scoping. The rule catalog is small and partly unverified, some file types are skipped, and the hours are an uncalibrated lower bound for code fixes only. Read [Limits](#limits) before using any number from it.

## Quick start

Needs Node.js 22 or later.

```sh
npm install
npm run build
node dist/src/cli.js path/to/abap-source --usage usage.csv
```

This writes three files to `./zapscope-report`:

| File | Content |
|---|---|
| `report.html` | Summary, effort estimate, top objects, every finding. Self-contained, no network access. |
| `findings.csv` | One row per finding. Opens in Excel. |
| `report.json` | Everything, for further processing. |

### Input

A folder of ABAP source in [abapGit](https://abapgit.org) layout (`zfoo.prog.abap`, `zcl_bar.clas.abap`, ...), searched recursively. A plain `zfoo.abap` is treated as a program.

### Usage data (optional)

How often each object ran in production, from SCMON, UPL or ST03N. CSV:

```csv
type,name,executions
PROG,ZSD_OPEN_ORDERS,412
CLAS,ZCL_PRICING,9120
```

or JSON, which can also state where the data came from:

```json
{ "source": "SCMON", "windowDays": 400,
  "objects": [{ "type": "PROG", "name": "ZSD_OPEN_ORDERS", "executions": 412 }] }
```

An include counts as used when a program that includes it ran.

An object missing from the usage data is **not proven dead**. A collection window shorter than 13 months misses year-end programs.

## Rules

| Rule | Finds | Severity |
|---|---|---|
| `table-access` | Reads and writes of tables whose role changed: FI index and totals tables (BSIS, BSID, GLT0, ...), SD status and index tables (VBUK, VBUP, VAPMA, ...), KONV, MKPF/MSEG, stock tables | high for writes and for reads of tables that are no longer filled; info for reads that keep working through a compatibility view |
| `unordered-select` | `UP TO n ROWS` without `ORDER BY`; `READ TABLE ... BINARY SEARCH` or `DELETE ADJACENT DUPLICATES` on a SELECT result that was never sorted | low / medium (heuristic) |
| `native-sql` | `EXEC SQL` blocks and ADBC (`CL_SQL_*`) | medium |
| `db-hint` | `%_HINTS` | low |
| `obsolete-transaction` | `CALL TRANSACTION` to customer/vendor maintenance (XD01, XK02, ...), old MB goods movement transactions, FD32 | high with batch input, otherwise medium |
| `dynamic-sql` | Open SQL with a table name decided at run time, which the other rules cannot check | info |

The catalogs are in [`src/catalog`](src/catalog). They were written from general knowledge of SAP's published simplification items and are **not** SAP's Simplification Database. A review against the public Simplification List found a number of entries that are wrong or imprecise, and they have not been corrected yet. Check every entry against the Simplification Item Catalog for your target release.

## Effort model

Per object:

```
hours = Σ findings (hours for the severity, × 0.25 for repeats of the same rule and target)
        × size factor (1.0 up to 200 statements, 1.25 up to 1000, 1.5 above)
        + 1 hour object overhead (retest, review, transport)
```

Defaults: high 4 h, medium 2 h, low 0.5 h, info 0 h; batch input against a replaced transaction 16 h. The report shows a range of 0.6× to 1.6× of that number.

These numbers are starting assumptions. They have not been calibrated against finished projects. Use the estimate to compare objects and scenarios (convert everything vs. only what runs), not as a quote. Override any value with `--config`:

```json
{ "hoursPerFinding": { "high": 6 }, "objectOverheadHours": 2 }
```

## Limits

- Static scan of source text without type information. It cannot find field-length problems such as the material number extension.
- The catalog covers a small set of well-known changes. A clean report does not mean the code is ready.
- Only source code is scanned: no DDIC objects, enhancements, modifications, or customizing.
- Smart Forms code (`*.ssfo.*.abap`) and enhancement implementations (`*.enho.*.abap`) in an abapGit export are skipped without a warning, although the file count printed by the CLI includes them. Findings in those files are missing from the report.
- The hours cover fixing and unit-testing the flagged lines. They do not include regression or integration testing, functional redesign, forms, interfaces or project management.
- Usage rows match on exact type and name. Names as SCMON or ST03N export them (`SAPL...`, function module names, transaction codes) do not match yet, and everything unmatched shows up as not seen running.
- `unordered-select` walks each file top to bottom, not in real call order, and can be wrong in both directions.
- Statements the parser cannot read are counted in the report and not checked.

## Roadmap

1. ABAP extractor (single read-only report, installable with abapGit) that exports source, object inventory and SCMON/ST03N usage in the format this tool reads.
2. More catalog entries, and reading a Simplification Database export supplied by the user.
3. Effort weights calibrated with data from real conversion projects.

## Development

```sh
npm test
```

Parsing is done by [`@abaplint/core`](https://github.com/abaplint/abaplint) (MIT).

## License

Apache-2.0. See [LICENSE](LICENSE).

This project is not affiliated with or endorsed by SAP SE. SAP, ABAP and S/4HANA are trademarks of SAP SE.
