/**
 * Where a catalog entry comes from, and how far it was checked.
 *
 * - `checked`: every statement in the entry was read in the document named in
 *   `source`.
 * - `partly`: the change was read there, but the advice or the consequence for
 *   custom code is the author's inference.
 * - `unchecked`: written from memory.
 * - `user`: from a catalog file the user supplied. zapscope did not check it.
 *
 * "Read" means the public text of the document. No SAP Note was opened, because
 * notes need a login; a note number on an entry says where SAP sends you, not
 * that the note was read.
 */
export type Verified = "checked" | "partly" | "unchecked" | "user";

export interface Provenance {
  source: string;
  verified: Verified;
}

const LIST = "Simplification List for SAP S/4HANA 2023 FPS03";

/** A section of SAP's Simplification List, the public reprint of the simplification item notes. */
export function list(section: string): string {
  return `${LIST}, ${section}`;
}

export const GUIDE = "Custom Code Migration Guide for SAP S/4HANA 2022";
