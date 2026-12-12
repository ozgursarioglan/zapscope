/**
 * Transactions that are replaced in S/4HANA.
 *
 * Written from general knowledge of SAP's published simplification items; partly unverified. Check every entry
 * against the Simplification Item Catalog for your target release.
 */
export interface TransactionEntry {
  area: string;
  change: string;
  replacement: string;
  note?: string;
}

const BP_NOTE = "2265093";
const CREDIT_NOTE = "2270544";
const MB_NOTE = "1804812";

function businessPartner(what: string): TransactionEntry {
  return {
    area: "Business Partner",
    change: `${what} maintenance is done through the business partner. The old transaction redirects to BP, so batch input recorded against its screens no longer works.`,
    replacement: "BP (or the business partner API)",
    note: BP_NOTE,
  };
}

function goodsMovement(): TransactionEntry {
  return {
    area: "MM-IM",
    change: "The old MB goods movement transactions are not available.",
    replacement: "MIGO (or BAPI_GOODSMVT_CREATE)",
    note: MB_NOTE,
  };
}

function entries(codes: string[], entry: TransactionEntry): Record<string, TransactionEntry> {
  return Object.fromEntries(codes.map((code) => [code, entry]));
}

export const TRANSACTIONS: Readonly<Record<string, TransactionEntry>> = {
  ...entries(["XD01", "XD02", "XD03", "FD01", "FD02", "FD03", "VD01", "VD02", "VD03"], businessPartner("Customer")),
  ...entries(["XK01", "XK02", "XK03", "FK01", "FK02", "FK03", "MK01", "MK02", "MK03"], businessPartner("Vendor")),
  ...entries(["MB01", "MB0A", "MB11", "MB1A", "MB1B", "MB1C", "MB31", "MBST"], goodsMovement()),
  ...entries(["FD32", "FD33"], {
    area: "Credit management",
    change: "FI-AR credit management is replaced by SAP Credit Management (FSCM).",
    replacement: "UKM_BP",
    note: CREDIT_NOTE,
  }),
};
