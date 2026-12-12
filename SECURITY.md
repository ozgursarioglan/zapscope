# Security

zapscope runs offline and sends nothing anywhere. It reads the files you point it at and writes a report next to them. The extractor in `extractor/` only reads from the SAP system.

## Reporting a problem

Please do not open a public issue for a security problem. Use GitHub's private form instead: on the repository page, open **Security**, then **Report a vulnerability**.

Examples of what counts: a crafted source or usage file that makes the report run script code, a way to make the tool write outside the output folder, or anything in the extractor that changes data in the SAP system.

You can expect a first answer within a week. This is a one-person project without a support contract.

## Handling the report

`report.html`, `report.json` and `findings.csv` contain excerpts of the scanned source code. Treat them as confidentially as the code itself.
