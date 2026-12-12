import type { Severity } from "../model.js";

/**
 * Tables whose role changed between ECC and S/4HANA.
 *
 * This catalog is written from general knowledge of SAP's published simplification items and is partly unverified. It is
 * not SAP's Simplification Database and does not replace it. Check every entry
 * against the Simplification Item Catalog for your target release before
 * relying on it.
 *
 * `read` / `write` is the severity of a finding when custom code reads from or
 * writes to the table. `none` means the access is not reported.
 */
export interface TableEntry {
  area: string;
  read: Severity | "none";
  write: Severity | "none";
  change: string;
  replacement?: string;
  note?: string;
}

const FI_NOTE = "1976487";
const SD_NOTE = "2198647";
const PRICING_NOTE = "2220005";
const MM_NOTE = "2206980";

function fiCompat(what: string): TableEntry {
  return {
    area: "FI/CO",
    read: "info",
    write: "high",
    change: `${what} is no longer a table. A compatibility view with the same name reads from the universal journal, so reads keep working (check performance) and writes fail.`,
    replacement: "ACDOCA",
    note: FI_NOTE,
  };
}

function sdRemoved(what: string, replacement: string): TableEntry {
  return {
    area: "SD",
    read: "high",
    write: "high",
    change: `${what} is no longer updated. Code that reads it gets no rows for documents created in S/4HANA.`,
    replacement,
    note: SD_NOTE,
  };
}

function stock(what: string): TableEntry {
  return {
    area: "MM-IM",
    read: "none",
    write: "high",
    change: `Stock quantities in ${what} are calculated from MATDOC at read time. Direct writes to the table no longer change stock.`,
    replacement: "MATDOC (post through BAPI_GOODSMVT_CREATE)",
    note: MM_NOTE,
  };
}

export const TABLES: Readonly<Record<string, TableEntry>> = {
  // FI secondary index tables
  BSIS: fiCompat("G/L open item index BSIS"),
  BSAS: fiCompat("G/L cleared item index BSAS"),
  BSID: fiCompat("Customer open item index BSID"),
  BSAD: fiCompat("Customer cleared item index BSAD"),
  BSIK: fiCompat("Vendor open item index BSIK"),
  BSAK: fiCompat("Vendor cleared item index BSAK"),
  BSIM: fiCompat("Material document index BSIM"),
  FAGLBSIS: fiCompat("New G/L open item index FAGLBSIS"),
  FAGLBSAS: fiCompat("New G/L cleared item index FAGLBSAS"),
  // FI/CO totals and line items
  GLT0: fiCompat("G/L totals table GLT0"),
  FAGLFLEXT: fiCompat("New G/L totals table FAGLFLEXT"),
  FAGLFLEXA: fiCompat("New G/L line item table FAGLFLEXA"),
  KNC1: fiCompat("Customer totals table KNC1"),
  KNC3: fiCompat("Customer special G/L totals table KNC3"),
  LFC1: fiCompat("Vendor totals table LFC1"),
  LFC3: fiCompat("Vendor special G/L totals table LFC3"),
  COSP: fiCompat("CO primary cost totals table COSP"),
  COSS: fiCompat("CO secondary cost totals table COSS"),
  ANEP: fiCompat("Asset line item table ANEP"),
  ANEA: fiCompat("Asset line item table ANEA"),
  ANLP: fiCompat("Asset periodic values table ANLP"),
  ANLC: fiCompat("Asset value fields table ANLC"),

  // SD status and index tables
  VBUK: sdRemoved("Header status table VBUK", "status fields in VBAK, LIKP, VBRK"),
  VBUP: sdRemoved("Item status table VBUP", "status fields in VBAP, LIPS"),
  VAKPA: sdRemoved("Sales order partner index VAKPA", "VBAK joined with VBPA"),
  VAPMA: sdRemoved("Sales order material index VAPMA", "VBAP"),
  VLKPA: sdRemoved("Delivery partner index VLKPA", "LIKP joined with VBPA"),
  VLPMA: sdRemoved("Delivery material index VLPMA", "LIPS"),
  VRKPA: sdRemoved("Billing partner index VRKPA", "VBRK joined with VBPA"),
  VRPMA: sdRemoved("Billing material index VRPMA", "VBRP"),
  VBOX: sdRemoved("Rebate index VBOX", "settlement management"),

  // Pricing
  KONV: {
    area: "SD/MM pricing",
    read: "high",
    write: "high",
    change: "Pricing conditions of new documents are stored in PRCD_ELEMENTS. KONV is not filled for them.",
    replacement: "PRCD_ELEMENTS",
    note: PRICING_NOTE,
  },

  // Inventory management documents
  MKPF: {
    area: "MM-IM",
    read: "info",
    write: "high",
    change: "Material document headers are stored in MATDOC. Reads of MKPF are redirected to a view (check performance and customer append fields); writes do not reach MATDOC.",
    replacement: "MATDOC",
    note: MM_NOTE,
  },
  MSEG: {
    area: "MM-IM",
    read: "info",
    write: "high",
    change: "Material document items are stored in MATDOC. Reads of MSEG are redirected to a view (check performance and customer append fields); writes do not reach MATDOC.",
    replacement: "MATDOC",
    note: MM_NOTE,
  },

  // Stock tables
  MARD: stock("MARD"),
  MCHB: stock("MCHB"),
  MKOL: stock("MKOL"),
  MSLB: stock("MSLB"),
  MSKA: stock("MSKA"),
  MSKU: stock("MSKU"),
  MSPR: stock("MSPR"),
  MSSA: stock("MSSA"),
  MSSQ: stock("MSSQ"),
};
