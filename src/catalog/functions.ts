import type { Confidence, Severity } from "../model.js";
import { list, type Provenance } from "./source.js";

/**
 * Function modules that SAP stopped supporting or changed incompatibly.
 *
 * This list is tiny on purpose: it holds only what was read in the source. The
 * full list is in SAP's Simplification Database.
 */
export interface FunctionEntry extends Provenance {
  area: string;
  severity: Severity;
  confidence?: Confidence;
  change: string;
  advice: string;
  note?: string;
}

const releaseRevoked: FunctionEntry = {
  area: "PP",
  severity: "low",
  confidence: "medium",
  change: "SAP revoked the released status of this RFC function module, because fields of its parameter structures were extended (the material number among them).",
  advice: "If the calling code does not type its data with the material number domain, adjust the data types (note 2199837).",
  note: "2268112",
  source: list("30.6 Release status for different RFC function modules revoked"),
  verified: "checked",
};

export const FUNCTIONS: Readonly<Record<string, FunctionEntry>> = {
  RFC_CVI_EI_INBOUND_MAIN: {
    area: "Business Partner",
    severity: "high",
    change: "SAP never released this function module and stopped supporting it from S/4HANA 1709 FPS2.",
    advice: "Maintain business partners in one of the ways SAP Note 2417298 describes.",
    note: "2506041",
    source: list("3.16 API RFC_CVI_EI_INBOUND_MAIN is obsolete"),
    verified: "checked",
  },
  COCF_SN_CREATE_EAM: releaseRevoked,
  COCF_SN_CREATE_PP: releaseRevoked,
  COCF_SN_GET_LIST_EAM: releaseRevoked,
  COCF_SN_GET_LIST_PP: releaseRevoked,
};
