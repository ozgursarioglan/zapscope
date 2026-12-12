import type { Severity } from "../model.js";
import { GUIDE, list, type Provenance } from "./source.js";

/**
 * Tables whose role changed between ECC and S/4HANA.
 *
 * This is not SAP's Simplification Database and does not replace it. Each
 * entry names the public SAP document it was checked against and how far the
 * check went; see `source.ts`. The documents describe one release, so check an
 * entry against the Simplification Item Catalog for your own target release
 * before relying on it.
 *
 * `read` / `write` is the severity of a finding when custom code reads from or
 * writes to the table. `none` means the access is not reported. A read that
 * keeps working is `info`: it is reported and carries no hours.
 */
export interface TableEntry extends Provenance {
  area: string;
  read: Severity | "none";
  write: Severity | "none";
  /** What changed, as the source states it. */
  change: string;
  /** What that means for a statement that reads the table. */
  onRead?: string;
  /** What that means for a statement that writes to the table. */
  onWrite?: string;
  note?: string;
  /** Report an access only when the statement names one of these fields. */
  fields?: readonly string[];
}

const FIN = list("8.2 Data Model Changes in FIN");
const ASSETS = `${FIN} and 10.1 Data Structure Changes in Asset Accounting`;
const CONTROLLING = `${FIN} and 12.9 Technical Changes in Controlling`;
const CREDIT = list("18.1 Credit Management");
const STOCK = list("27.5 Data Model in Inventory Management (MM-IM)");
const SD = list("39.8 SD Simplified Data Models");
const PRICING = list("39.10 Data Model Changes in SD Pricing");

const FI_NOTE = "1976487";
const CO_NOTE = "2185026";
const SD_NOTE = "2198647";
const PRICING_NOTE = "2220005";
const MM_NOTE = "2206980";
const CREDIT_NOTE = "2270544";

const WRITE_REMOVED = "SAP removed write access from its own code and requires the same of custom code. Remove the write.";
const WRITE_ADAPTED = "SAP requires write access in custom code to be adapted.";
const CO_READ =
  "SELECTs keep working, but SAP says the view can be slow and recommends reading ACDOCA directly for actual values (value types 04 and 11).";

/** A table that was replaced by a view with the same name. */
function sameNameView(what: string): TableEntry {
  return {
    area: "FI/CO",
    read: "info",
    write: "high",
    change: `${what} was replaced by a compatibility view with the same name.`,
    onRead: "SELECTs work as before through the view.",
    onWrite: WRITE_REMOVED,
    note: FI_NOTE,
    source: FIN,
    verified: "checked",
  };
}

/** A table that still exists, with every SELECT redirected to a view of another name. */
function redirected(what: string, view: string): TableEntry {
  return {
    area: "FI/CO",
    read: "info",
    write: "high",
    change: `${what} still exists as a table, but every SELECT is redirected to the compatibility view ${view}, which reads the new data model.`,
    onRead: "SELECTs keep working through the redirect.",
    onWrite: WRITE_ADAPTED,
    note: FI_NOTE,
    source: FIN,
    verified: "checked",
  };
}

function asset(what: string, view: string): TableEntry {
  const entry = redirected(what, view);
  return { ...entry, change: `${entry.change} The table itself is no longer updated.`, source: ASSETS };
}

function status(what: string, moved: string): TableEntry {
  return {
    area: "SD",
    read: "high",
    write: "high",
    change: `${what} is eliminated: the status fields moved to ${moved}, and the table is not updated for new documents.`,
    onRead: "Read the status fields from the document tables, or use the read function modules SAP describes in its note.",
    onWrite: "Write the status through the document, not to this table.",
    note: SD_NOTE,
    source: `${SD}; SAP knowledge base article 3563944 (preview)`,
    verified: "checked",
  };
}

function documentIndex(what: string, instead: string): TableEntry {
  return {
    area: "SD",
    read: "high",
    write: "high",
    change: `${what} is eliminated as a redundancy.`,
    onRead: `Read the document tables instead, probably ${instead}. What a SELECT on the old table returns was not checked.`,
    onWrite: "Remove the write.",
    note: SD_NOTE,
    source: SD,
    verified: "partly",
  };
}

/**
 * Billing documents. Not read in a SAP document: the entry rests on the marks
 * SAP's own check left in a public codebase that went through a conversion,
 * where 175 SELECTs from VBRK carry the note number below.
 */
function billing(name: string): TableEntry {
  return {
    area: "SD",
    read: "info",
    write: "info",
    change: `SAP's own check reports database operations on ${name} and points to its note on billing document drafts. From memory, not checked: from S/4HANA 1909 the billing tables can also hold draft documents, which a SELECT has to leave out.`,
    onRead: "Read the note before changing anything.",
    onWrite: "Read the note before changing anything.",
    note: "2768887",
    source: "SAP check marks in a public converted codebase; no SAP document was read for this entry",
    verified: "unchecked",
  };
}

function credit(what: string): TableEntry {
  return {
    area: "Credit management",
    read: "high",
    write: "high",
    change: `${what} Credit management in FI-AR-CR is not available in S/4HANA; its equivalent is SAP Credit Management (FIN-FSCM-CR), which keeps its data in UKMBP_CMS and UKMBP_CMS_SGM.`,
    onRead: "SAP requires custom code built on the old credit management to be adapted (notes 2217124 and 2227014).",
    onWrite: "SAP requires custom code built on the old credit management to be adapted (notes 2217124 and 2227014).",
    note: CREDIT_NOTE,
    source: CREDIT,
    verified: "checked",
  };
}

const SLOWER_READ = "Reads work but are slower. SAP strongly recommends adjusting performance-critical code and calls it optional elsewhere";

/** A table that keeps material master fields while its stock quantities are calculated. */
function hybrid(name: string, masterData: string): TableEntry {
  return {
    area: "MM-IM",
    read: "info",
    write: "medium",
    change: `${name} keeps its material master fields, but its stock quantities are no longer stored: they are calculated from MATDOC when the table is read.`,
    onRead: `${SLOWER_READ}: read ${masterData} when only master data is needed, or use class CL_NSDM_SELECT_${name}.`,
    onWrite: "Writes to stock quantity fields have no effect; writes to material master fields are still possible. Check which fields this statement changes.",
    note: MM_NOTE,
    source: STOCK,
    verified: "checked",
  };
}

/** A table that only held stock quantities. */
function stockOnly(name: string): TableEntry {
  return {
    area: "MM-IM",
    read: "info",
    write: "high",
    change: `The stock quantities in ${name} are no longer stored: they are calculated from MATDOC when the table is read.`,
    onRead: `${SLOWER_READ}.`,
    onWrite: "Writes are still possible but have no effect. SAP says to remove them.",
    note: MM_NOTE,
    source: STOCK,
    verified: "checked",
  };
}

function materialDocument(name: string, what: string): TableEntry {
  return {
    area: "MM-IM",
    read: "info",
    write: "high",
    change: `${what} are stored in MATDOC. ${name} still exists and SELECTs are redirected to a view over MATDOC.`,
    onRead: `${SLOWER_READ}. A customer database view on ${name} returns no new documents; this scan cannot see such views.`,
    onWrite: "Writes are still possible but have no effect. SAP says to remove them.",
    note: MM_NOTE,
    source: STOCK,
    verified: "checked",
  };
}

function conditionHeader(name: string): TableEntry {
  return {
    area: "SD/MM pricing",
    read: "medium",
    write: "medium",
    change: `The fields VAKEY and VADAT were removed from the condition header tables, ${name} among them.`,
    onRead: "Determine the key at run time with class CL_COND_VAKEY_SRV.",
    onWrite: "Determine the key at run time with class CL_COND_VAKEY_SRV.",
    note: PRICING_NOTE,
    fields: ["VAKEY", "VADAT"],
    source: PRICING,
    verified: "checked",
  };
}

function entries(names: readonly string[], make: (name: string) => TableEntry): Record<string, TableEntry> {
  return Object.fromEntries(names.map((name) => [name, make(name)]));
}

/** Hybrid tables and the view or table that holds only their material master fields. */
const HYBRID: Readonly<Record<string, string>> = {
  MARC: "V_MARC_MD",
  MARD: "V_MARD_MD",
  MCHB: "V_MCHB_MD",
  MKOL: "V_MKOL_MD",
  MSLB: "V_MSLB_MD",
  MSKA: "V_MSKA_MD",
  MSPR: "V_MSPR_MD",
  MSKU: "V_MSKU_MD",
  MCSD: "MCSD_MD",
  MCSS: "MCSS_MD",
  MSCD: "MSCD_MD",
  MSCS: "MSCS_MD",
  MSFD: "MSFD_MD",
  MSFS: "MSFS_MD",
  MSID: "MSID_MD",
  MSIS: "MSIS_MD",
  MSRD: "MSRD_MD",
  MSRS: "MSRS_MD",
};

const STOCK_ONLY = [
  ...["MSSA", "MSSL", "MSSQ", "MSTB", "MSTE", "MSTQ"],
  // History tables
  ...["MARCH", "MARDH", "MCHBH", "MKOLH", "MSLBH", "MSKAH", "MSSAH", "MSPRH", "MSSQH", "MSKUH"],
  ...["MSTBH", "MSTEH", "MSTQH", "MCSDH", "MCSSH", "MSCDH", "MSFDH", "MSIDH", "MSRDH"],
];

export const TABLES: Readonly<Record<string, TableEntry>> = {
  // FI index and totals tables, replaced by views of the same name
  BSIS: sameNameView("G/L open item index BSIS"),
  BSAS: sameNameView("G/L cleared item index BSAS"),
  BSID: sameNameView("Customer open item index BSID"),
  BSAD: sameNameView("Customer cleared item index BSAD"),
  BSIK: sameNameView("Vendor open item index BSIK"),
  BSAK: sameNameView("Vendor cleared item index BSAK"),
  FAGLBSIS: sameNameView("New G/L open item index FAGLBSIS"),
  FAGLBSAS: sameNameView("New G/L cleared item index FAGLBSAS"),
  GLT0: sameNameView("G/L totals table GLT0"),
  FAGLFLEXT: sameNameView("New G/L totals table FAGLFLEXT"),
  KNC1: sameNameView("Customer totals table KNC1"),
  KNC3: sameNameView("Customer special G/L totals table KNC3"),
  LFC1: sameNameView("Vendor totals table LFC1"),
  LFC3: sameNameView("Vendor special G/L totals table LFC3"),
  COSP: {
    ...sameNameView("CO primary cost totals table COSP"),
    change:
      "CO primary cost totals table COSP was replaced by a compatibility view with the same name. Actual values are in ACDOCA; other value types are in COSP_BAK.",
    onRead: CO_READ,
    note: CO_NOTE,
    source: CONTROLLING,
  },
  COSS: {
    ...sameNameView("CO secondary cost totals table COSS"),
    change:
      "CO secondary cost totals table COSS was replaced by a compatibility view with the same name. Actual values are in ACDOCA; other value types are in COSS_BAK.",
    onRead: CO_READ,
    note: CO_NOTE,
    source: CONTROLLING,
  },

  // FI/CO tables that remain, with SELECTs redirected to a view of another name
  ANEA: asset("Asset line item table ANEA", "FAAV_ANEA"),
  ANEK: asset("Asset document header table ANEK", "FAAV_ANEK"),
  ANEP: asset("Asset line item table ANEP", "FAAV_ANEP"),
  ANLC: asset("Asset value fields table ANLC", "FAAV_ANLC"),
  ANLP: asset("Asset periodic values table ANLP", "FAAV_ANLP"),
  BSIM: redirected("BSIM, the index of accounting documents for materials,", "V_BSIM"),
  FAGLFLEXA: redirected("New G/L line item table FAGLFLEXA", "FGLV_FAGLFLEXA"),
  T012K: redirected("House bank account table T012K", "V_T012K_BAM"),
  T012T: redirected("House bank account text table T012T", "V_T012T_BAM"),
  COEP: {
    ...redirected("CO line item table COEP", "V_COEP"),
    change:
      "CO line item table COEP still exists, but every SELECT is redirected to the compatibility view V_COEP. Actual values are in ACDOCA; other value types are still in COEP.",
    onRead: CO_READ,
    note: CO_NOTE,
    source: CONTROLLING,
  },
  BSEG: {
    area: "FI/CO",
    read: "info",
    write: "info",
    change:
      "SAP's own check reports database operations on BSEG and points to its note on incompatible changes in the general ledger. One change read in the source: from S/4HANA 1809 the depreciation run no longer updates BSEG.",
    onRead: "This catalog does not know which reads are affected. Read the note.",
    onWrite: "This catalog does not know which writes are affected. Read the note.",
    note: "2431747",
    source: `${GUIDE}, quick fix table; ${list("10.2 Asset Accounting")}`,
    verified: "partly",
  },

  // SD status, index and document flow tables
  VBUK: status("Header status table VBUK", "VBAK, LIKP and VBRK"),
  VBUP: status("Item status table VBUP", "VBAP and LIPS"),
  VAKPA: documentIndex("Sales order partner index VAKPA", "VBAK joined with VBPA"),
  VAPMA: documentIndex("Sales order material index VAPMA", "VBAP"),
  VLKPA: documentIndex("Delivery partner index VLKPA", "LIKP joined with VBPA"),
  VLPMA: documentIndex("Delivery material index VLPMA", "LIPS"),
  VRKPA: documentIndex("Billing partner index VRKPA", "VBRK joined with VBPA"),
  VRPMA: documentIndex("Billing material index VRPMA", "VBRP"),
  VBRK: billing("VBRK"),
  VBRP: billing("VBRP"),
  VBOX: {
    area: "SD",
    read: "high",
    write: "high",
    change:
      "Rebate index table VBOX is eliminated. SD rebate processing is not available in S/4HANA; settlement management with condition contracts replaces it.",
    onRead: "Code built on rebate processing needs a new design on settlement management. There is no table to swap in.",
    onWrite: "Code built on rebate processing needs a new design on settlement management. There is no table to swap in.",
    note: "2267377",
    source: `${SD} and 39.5 SD Rebate Processing replaced by Settlement Management`,
    verified: "checked",
  },
  VBFA: {
    area: "SD",
    read: "low",
    write: "low",
    change:
      "Document flow table VBFA and its content changed incompatibly. Whether indirect relationships and the field STUFE are stored depends on the release and support package.",
    onRead: "SAP says code that selects from VBFA must be checked and in some cases adapted (note 2470721).",
    onWrite: "SAP says code that works on VBFA directly must be checked and in some cases adapted (note 2470721).",
    note: SD_NOTE,
    source: `${SD} and 39.9 VBFA - Indirect Docflow Relationships`,
    verified: "checked",
  },

  // Pricing
  KONV: {
    area: "SD/MM pricing",
    read: "high",
    write: "high",
    change:
      "PRCD_ELEMENTS replaces KONV as the store of pricing results, and existing content is migrated to it. KONV remains only as a structure for data declarations. ZAEHK and KOLNR grew from two to three digits; KOLNR3, STUFE and WEGXX are obsolete.",
    onRead: "Adapt the code as SAP Note 2220005 describes. Swapping the table name is not enough, because fields changed.",
    onWrite: "Adapt the code as SAP Note 2220005 describes. Swapping the table name is not enough, because fields changed.",
    note: PRICING_NOTE,
    source: PRICING,
    verified: "checked",
  },
  ...entries(["KONH", "NACH", "KOND3", "KONDN", "KONHM"], conditionHeader),

  // Credit management
  KNKK: credit("Credit master data was stored in KNKK."),
  KNKA: credit("Credit master data was stored in KNKA."),
  S066: { ...credit("Credit exposure was kept in the LIS table S066, which SAP lists as eliminated."), source: `${CREDIT}; ${SD}` },
  S067: { ...credit("Credit exposure was kept in the LIS table S067, which SAP lists as eliminated."), source: `${CREDIT}; ${SD}` },

  // Inventory management
  MKPF: materialDocument("MKPF", "Material document headers"),
  MSEG: materialDocument("MSEG", "Material document items"),
  ...Object.fromEntries(Object.entries(HYBRID).map(([name, masterData]) => [name, hybrid(name, masterData)])),
  ...entries(STOCK_ONLY, stockOnly),
};
