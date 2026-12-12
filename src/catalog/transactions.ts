import type { Severity } from "../model.js";
import { list, type Provenance } from "./source.js";

/**
 * Transactions that are replaced, redirected or unavailable in S/4HANA.
 *
 * Not SAP's Simplification Database; see `source.ts` for what `source` and
 * `verified` mean.
 */
export interface TransactionEntry extends Provenance {
  area: string;
  /** What changed, as the source states it. */
  change: string;
  /** What to use in place of a plain call. */
  advice: string;
  /** Severity of a plain CALL TRANSACTION or LEAVE TO TRANSACTION. */
  call: Severity;
  /** Severity when the transaction is driven by batch input. */
  batchInput: Severity;
  /** Added to the message for batch input. */
  batchInputChange?: string;
  note?: string;
  /** The note to read for batch input, when it differs from `note`. */
  batchInputNote?: string;
}

const BP = list("3.19 Business Partner Approach");
const BP_NOTE = "2265093";
const BP_BATCH_NOTE = "2492904";

const BP_BATCH_CHANGE =
  "Batch input for customer and supplier master data is not supported from S/4HANA 1809. SAP names the business partner SOAP services (note 2472030), the DEBMAS and CREMAS IDocs and the mass transactions XD99 and XK99 as alternatives.";

const redirectedToBp: TransactionEntry = {
  area: "Business Partner",
  change: "Customer and supplier master data is maintained through the business partner, and this transaction is redirected to BP.",
  advice: "A plain call keeps working through the redirect. Check anything that relies on the old screens.",
  call: "info",
  batchInput: "high",
  batchInputChange: BP_BATCH_CHANGE,
  note: BP_NOTE,
  batchInputNote: BP_BATCH_NOTE,
  source: `${BP} and 3.15 Batch Input for Customer Master/Supplier Master`,
  verified: "checked",
};

const obsoleteInBp: TransactionEntry = {
  ...redirectedToBp,
  change: "Customer and supplier master data is maintained through the business partner, and SAP lists this transaction as obsolete.",
  advice: "Use transaction BP or the business partner APIs.",
  call: "medium",
};

const MB = list("27.6 Availability of Transactions in MM-IM");

function goodsMovement(advice: string): TransactionEntry {
  return {
    area: "MM-IM",
    change:
      "The MB transactions are replaced by MIGO and the goods movement BAPIs. The codes still exist, but SAP says not to use them in custom code: they use the old lock concept, so a posting made in parallel with MIGO or BAPI_GOODSMVT_CREATE can leave stock inconsistent (from S/4HANA 1610).",
    advice,
    call: "medium",
    batchInput: "high",
    note: "2210569",
    source: MB,
    verified: "checked",
  };
}

const CREDIT = list("18.1 Credit Management");

function credit(advice: string): TransactionEntry {
  return {
    area: "Credit management",
    change: "Credit management in FI-AR-CR is not available in S/4HANA, and SAP lists this transaction as not available. Its equivalent is SAP Credit Management (FIN-FSCM-CR).",
    advice,
    call: "medium",
    batchInput: "high",
    note: "2270544",
    source: CREDIT,
    verified: "checked",
  };
}

const rebate: TransactionEntry = {
  area: "SD",
  change: "SD rebate processing is not available in S/4HANA, and SAP lists this transaction as not available. Settlement management with condition contracts replaces it.",
  advice: "Create condition contracts in settlement management.",
  call: "medium",
  batchInput: "high",
  note: "2267377",
  source: list("39.5 SD Rebate Processing replaced by Settlement Management"),
  verified: "checked",
};

function entries(codes: readonly string[], entry: TransactionEntry): Record<string, TransactionEntry> {
  return Object.fromEntries(codes.map((code) => [code, entry]));
}

export const TRANSACTIONS: Readonly<Record<string, TransactionEntry>> = {
  ...entries(
    [
      ...["FD01", "FD02", "FD03", "FK01", "FK02", "FK03", "MAP1", "MAP2", "MAP3", "MK01", "MK02", "MK03"],
      ...["V-03", "V-04", "V-05", "V-06", "V-07", "V-08", "V-09", "V-11", "VAP1", "VAP2", "VAP3"],
      ...["VD01", "VD02", "VD03", "XD01", "XD02", "XD03", "XK01", "XK02", "XK03", "XK06", "XK07"],
    ],
    redirectedToBp,
  ),
  ...entries(["FD06", "FK06", "MK06", "MK12", "MK18", "MK19", "VD06", "XD06", "V+21", "V+22", "V+23"], obsoleteInBp),

  ...entries(
    ["MB01", "MB04", "MB05", "MB0A", "MB11", "MB1A", "MB1B", "MB1C", "MB31", "MBNL", "MBRL", "MBSF", "MBSL", "MBSU"],
    goodsMovement("Use function module BAPI_GOODSMVT_CREATE."),
  ),
  ...entries(["MB02", "MB03"], goodsMovement("Use function module MIGO_DIALOG.")),
  MBST: goodsMovement("Use function module BAPI_GOODSMVT_CANCEL."),
  MBBM: goodsMovement("Use MIGO or the goods movement BAPIs."),

  FD32: credit("Use UKM_BP to maintain credit master data."),
  VKM1: credit("Use UKM_MY_DCDS to release blocked sales documents."),
  ...entries(
    [
      ...["F.28", "F.31", "F.32", "F.33", "F.34", "FCV1", "FCV2", "FCV3", "FD24", "FDK43"],
      ...["S_ALR_87012215", "S_ALR_87012218", "VKM2", "VKM3", "VKM4", "VKM5"],
    ],
    credit("Use the functions of SAP Credit Management."),
  ),

  ...entries(["VBO1", "VB(D"], rebate),
};
