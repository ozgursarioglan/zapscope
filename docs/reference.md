# zapscope reference

The details behind the [README](../README.md).

## How this relates to SAP's own tools

SAP's custom code checks (the ATC `S4HANA_READINESS` variants, the Custom Code Migration app, SAP Readiness Check) use the full Simplification Database, know data types and dictionary objects, and are release-specific. zapscope does none of that. On a public repository of code that had been through a real conversion, it flags 176 of the 736 statements those checks had marked. Of the 736, 303 are field-length findings, which need type information, and 93 are about row order.

Use SAP's tools to find what has to change. zapscope is a quick first look at an export when you have no system access, and an experiment in putting hours and usage next to the findings.

## Input

A folder of ABAP source in [abapGit](https://abapgit.org) layout (`zfoo.prog.abap`, `zcl_bar.clas.abap`, ...), searched recursively. A plain `zfoo.abap` is treated as a program.

Producing that export means running abapGit on a system, which needs a developer user and creates a table and a lock object there. It exports one package at a time, and it does not export modifications or user exits that live in SAP includes. A read-only extractor is on the [roadmap](../README.md#roadmap).

Programs, classes, interfaces and function groups are scanned as objects. Code that abapGit stores next to other object types, such as Smart Forms (`*.ssfo.*.abap`) and enhancement implementations (`*.enho.*.abap`), is scanned too and reported under that object.

**Every file is accounted for.** The console and the report state how many source files were found, how many were analysed and how many were not, and the report lists each file that was not analysed with the reason. Scan one system at a time: if the same object turns up in two folders, only the first copy is analysed and the others are listed.

## Usage data

How often each object ran in production. CSV with a header row naming the columns, in any order (extra columns are ignored), or exactly these three columns without a header:

```csv
type,name,executions
PROG,ZSD_OPEN_ORDERS,412
CLAS,ZCL_PRICING,9120
FUGR,ZSD_TOOLS,77
```

Names must be the object names as they appear in the report: type `PROG`, `CLAS` or `FUGR` plus the object name. A raw SCMON, UPL or ST03N export does **not** fit as it is. Those list function modules, transaction codes and generated main programs (`SAPLZSD_TOOLS`, `ZCL_PRICING====CP`), which are not mapped to objects yet, so you have to reshape the export first.

The file is read strictly. A count that is not a whole number, an unknown layout or an empty file stops the run with the line number. The report states how many rows were read and how many names matched a scanned object. If nothing matches, the usage file is ignored and the report says so.

or JSON, which can also state where the data came from:

```json
{ "source": "SCMON", "windowDays": 400,
  "objects": [{ "type": "PROG", "name": "ZSD_OPEN_ORDERS", "executions": 412 }] }
```

An include counts as used when a program that includes it ran. An include whose including program is not in the export, such as a user exit include, cannot be matched and shows as not seen. Interfaces, Smart Forms and enhancements are reported separately as not measurable.

An object missing from the usage data is **not proven dead**. A collection window shorter than 13 months misses year-end programs; the report warns when the window is shorter or not stated.

## Rules

| Rule | Finds | Severity |
|---|---|---|
| `table-access` | Reads and writes of tables whose role changed: FI index and totals tables (BSIS, BSID, GLT0, ...), asset and CO line items (ANEP, COEP, ...), SD status, index and document flow tables (VBUK, VBUP, VAPMA, VBFA, ...), KONV and the condition header tables, credit management tables (KNKK, S066, ...), MKPF/MSEG, stock tables. `FROM ('KONV')` and a table name in a constant are resolved. | high for writes and for reads of tables that are eliminated; info for reads that keep working through a view |
| `unordered-select` | `UP TO n ROWS` without `ORDER BY`; `READ TABLE ... BINARY SEARCH` or `DELETE ADJACENT DUPLICATES` on a SELECT result that was never sorted | low / medium (heuristic) |
| `native-sql` | `EXEC SQL` blocks and ADBC (`CL_SQL_*`) | medium |
| `db-hint` | `%_HINTS` | low |
| `obsolete-transaction` | Customer and supplier maintenance (XD01, XK02, ...), the old MB goods movement transactions, credit management (FD32, VKM1, ...), rebate agreements. Seen in `CALL TRANSACTION`, `LEAVE TO TRANSACTION`, `BDC_INSERT`, `ABAP4_CALL_TRANSACTION` and the recorder's `PERFORM bdc_transaction USING '<code>'`, with the code as a literal, a constant or a variable that is only ever given one value. | high with batch input; otherwise medium, or info for a transaction that is redirected |
| `obsolete-function` | `CALL FUNCTION` of the few function modules the catalog knows | high / low |
| `dynamic-sql` | Open SQL with a table name decided at run time, which the other rules cannot check | info |
| `dynamic-transaction` | A transaction started with a code decided at run time, which the catalog cannot be applied to | info |

### The catalog

The catalogs are in [`src/catalog`](../src/catalog): 94 tables, 83 transaction codes and 5 function modules. They are **not** SAP's Simplification Database.

Every entry names its source and how far it was checked. The report repeats this on each finding and in the CSV column `catalog_entry`.

| Status | Entries | Meaning |
|---|---|---|
| `checked` | 173 | Every statement in the entry was read in the public text of SAP's Simplification List for S/4HANA 2023 FPS03, or in the Custom Code Migration Guide. |
| `partly` | 7 | The change was read there. What it means for custom code is an inference. These are BSEG and the six SD document index tables. |
| `unchecked` | 2 | Not read in any SAP document. These are VBRK and VBRP: SAP's own check marks them in converted code, and the reason given is from memory. |

Three limits of that check:

- No SAP Note was opened, because notes need a login. A note number on a finding says where SAP sends you, not that the note was read.
- The source describes release 2023. Other target releases can differ; check an entry against the Simplification Item Catalog for yours.
- A read that keeps working, such as a stock table or a finance compatibility view, is reported as info and carries no hours. SAP recommends changing such reads where performance matters. Set `hoursPerFinding.info` in the config to price them.

## Effort model

Per object:

```
hours = Σ findings (hours for the severity; per rule and target the most expensive
                    finding counts in full and the others × 0.25)
        × size factor (1.0 up to 200 statements, 1.25 up to 1000, 1.5 above)
        + 1 hour object overhead (retest, review, transport)
```

Defaults: high 4 h, medium 2 h, low 0.5 h, info 0 h; batch input against a replaced transaction 16 h. The report shows 0.6× to 1.6× of that number. That is a fixed spread, not a measured confidence interval.

The result is a **lower bound for code fixes**: fixing and unit-testing the flagged lines. It leaves out regression and integration testing, functional redesign, forms, interfaces, authorizations, modification adjustment and project management, and it only knows what the catalog knows.

These numbers are starting assumptions. They have not been calibrated against finished projects, and changing them moves the total a lot. Use the figure to compare objects, not as a budget. Override any value with `--config`:

```json
{ "hoursPerFinding": { "high": 6 }, "objectOverheadHours": 2 }
```

The config is checked: an unknown setting, a number written as text or a value out of range stops the run. The report records the weights it was computed with.

## Limits

- Static scan of source text without type information. It cannot find field-length problems such as the material number extension.
- The catalog covers a small set of well-known changes. A clean report does not mean the code is ready.
- Only ABAP source in the export is scanned: no DDIC objects, customizing, modifications, or user exits in SAP includes.
- Names of tables and transactions in a constant or a variable are resolved by matching text within one object, without scopes. A name set in another object, passed as a parameter or built at run time is not resolved; such statements are counted as not checked.
- A batch-input routine is recognised by its name (`bdc`, `batch_input`, `call_trans`). Batch input started any other way is not seen.
- A change that concerns single fields, such as VAKEY in KONH, is only reported when the statement names the field.
- Usage rows match on exact type and name. Names as SCMON or ST03N export them do not match yet, see [Usage data](#usage-data).
- The report contains up to 160 characters of source for each finding. Treat it as confidentially as the code.
- `unordered-select` walks each file top to bottom, not in real call order, and can be wrong in both directions.
- Statements the parser cannot read are counted in the report and not checked.
