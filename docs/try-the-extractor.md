# Trying zapscope on an SAP system: setup and use, step by step

zapscope has been run on three public repositories of real ABAP code, about 5,700 source files. Its export program is newer: it passes a syntax check for ABAP 7.00, and its first run on an SAP system is still open. So is reading an SCMON list exactly as a system saves it. If you can reach a development system, the steps below take about 15 minutes and confirm both. Thank you in advance.

Türkçesi: [try-the-extractor.tr.md](try-the-extractor.tr.md)

## Before you start

You need:

- An SAP development system: ECC 6.0 or any later ABAP release.
- A user who may create a program on that system. On ECC this takes a developer key.
- SAP GUI, for Windows or for Java.
- [Node.js](https://nodejs.org) 22 or later on your own computer. If you cannot install it, skip part 2; the results of part 1 are useful on their own.

The program only reads: it reads the object directory (`TADIR`, `TRDIR`, `TSTC`) and the source code, and saves files to your computer through the SAP GUI. It changes nothing in the system. We suggest you read [the source](../extractor/zapscope_export.prog.abap) before you run it; it is under 500 lines.

## Part 1: Export the code from SAP

1. Log on to the development system with SAP GUI and open transaction SE38.
2. Enter `ZAPSCOPE_EXPORT` as the program name and create the program. Choose the type "Executable program" and save it as a local object (`$TMP`).
3. Copy all of [the source](../extractor/zapscope_export.prog.abap) and paste it into the editor. Some lines are longer than 72 characters; if lines are cut off, switch to "Front-End Editor" under Utilities → Settings → ABAP Editor.
4. Save and activate the program (Activate, Ctrl+F3). If an error comes up, note the message and its line number; that is exactly what we need to know.
5. Run the program with F8. Do not run it in the background, because the files are written through the SAP GUI.
6. Fill in the selection screen:
   - **Object name:** you can leave the proposed values (`Z*`, `Y*` and the like) as they are.
   - **Package:** for a first try, enter one package, so the program finishes quickly.
   - **Target folder on this PC:** pick an empty folder on your computer with F4.
7. Press F8 again. The SAP GUI asks whether the program may write files to your computer. Allow it and let it remember your decision; otherwise it asks again for every file.
8. When the program ends it shows a summary: "Objects selected", "Objects exported", "Files written" and the lines below them. Take a screenshot or note the numbers.

The folder you picked now holds source files ending in `.abap`, plus `zapscope-manifest.tsv` and `zapscope-transactions.tsv`.

## Part 2: Scan the folder on your computer

1. Install Node.js from [nodejs.org](https://nodejs.org) if you do not have it.
2. Open a command line (PowerShell on Windows, Terminal on macOS) and check the version. It should print `v22` or higher:

   ```sh
   node --version
   ```

3. Scan the folder you exported. Replace the path in the example with your own:

   ```sh
   npx zapscope "C:\zapscope-export"
   ```

   On the first run `npx` asks whether it may download the zapscope package; type `y` and press Enter. The scan runs on your computer and your code is not sent anywhere.
4. When the command ends, a folder named `zapscope-report` appears in the folder where you ran it. Open `report.html` in it with a browser to see the report.
5. Copy the lines printed on the command line. They hold counts only: files, objects, findings and the estimated range of hours.

## Part 3: Usage data (optional)

If a system you can reach holds SCMON or SUSG data:

1. Display the data and save the list as a local file. Choose the format "Unconverted" or "Text with Tabs".
2. Run the scan again with that file:

   ```sh
   npx zapscope "C:\zapscope-export" --usage "C:\scmon-list.txt"
   ```

3. Copy the line that starts with `Usage file:` and any warnings.

## Part 4: Clean up

Delete the program `ZAPSCOPE_EXPORT` in SE38. Delete the exported folder and the `zapscope-report` folder when you are done with them.

## The results we would like you to share

We do not want your source code or your object names. Leave out anything you would rather not share.

- The SAP_BASIS release and support package level (System → Status), whether the system is Unicode, and which SAP GUI you used.
- Whether the program activated. If not, the message and its line number.
- The summary the program shows at the end, and how long the run took.
- A short spot check: open one exported program and one class. Is the code complete? Are letters such as ş, ğ, ü or ä in comments intact?
- The lines zapscope printed on the command line, without the path of the report.
- If you tried usage data: only the header line of the list you saved, which holds the column names, plus the `Usage file:` line and the warnings.

Please do not send `report.html`; it contains excerpts of your code.

Share the results in a public [issue](https://github.com/ozgursarioglan/zapscope/issues), or privately with the maintainer through the [GitHub profile](https://github.com/ozgursarioglan).
