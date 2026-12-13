# Trying the extractor on an SAP system

The extractor and the reading of SCMON lists have never run against a real system. If you can reach a development system, about 15 minutes of your time settles that. Thank you.

Türkçesi: [try-the-extractor.tr.md](try-the-extractor.tr.md)

## What you need

- A development system, ECC 6.0 or any later ABAP release, and a user who may create a program there. On ECC that means a developer key.
- SAP GUI for Windows or for Java.
- For step 3, [Node.js](https://nodejs.org) 22 or later on your PC.

## What the program does

It reads the object directory (`TADIR`, `TRDIR`, `TSTC`), reads source with `READ REPORT` and saves files to your PC through the SAP GUI. It changes nothing in the system. Please read [the source](../extractor/zapscope_export.prog.abap) before you run it; it is under 500 lines.

## Steps

1. **Create the program.** In SE38, create the executable program `ZAPSCOPE_EXPORT` as a local object (`$TMP`), paste the source and activate. Some lines are longer than 72 characters, so use the front-end editor (Utilities → Settings → ABAP Editor).
2. **Run it in the foreground.** For a first try, enter one package so it finishes quickly. Pick a target folder with F4. When the SAP GUI asks whether the program may write files, allow it and let it remember the decision, or it asks again for every file.
3. **Scan the folder.**

   ```sh
   npx zapscope path/to/target-folder
   ```

4. **Usage data, if you have it.** Display the SCMON or SUSG data, save the list as a local file (unconverted, or text with tabs), then run:

   ```sh
   npx zapscope path/to/target-folder --usage path/to/list.txt
   ```

5. **Clean up.** Delete `ZAPSCOPE_EXPORT` in SE38.

## What to send back

No source code and no object names are needed. Leave out anything you would rather not share.

- The SAP_BASIS release and support package (System → Status), whether the system is Unicode, and which SAP GUI you used.
- Whether the program activated. If not, the message and its line number.
- The list the program shows at the end: objects selected, objects exported, files written and the lines below them.
- How long the run took.
- A spot check of one exported program and one class: is the code complete, and are letters such as ş, ğ, ü or ä in comments intact?
- The lines zapscope prints on the console, without the report path. They hold counts only.
- For usage data: the header line of the saved list, which holds the column names, and the `Usage file:` line and warnings zapscope prints.

Do not send `report.html`: it contains excerpts of your code.

Send it as an [issue](https://github.com/ozgursarioglan/zapscope/issues), which is public, or privately to the maintainer through the [GitHub profile](https://github.com/ozgursarioglan).
