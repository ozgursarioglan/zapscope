import { dbHints, nativeSql } from "./native-sql.js";
import { obsoleteFunction } from "./obsolete-function.js";
import { dynamicTransaction, obsoleteTransaction } from "./obsolete-transaction.js";
import type { Rule } from "./rule.js";
import { dynamicSql, tableAccess } from "./table-access.js";
import { unorderedSelect } from "./unordered-select.js";

export type { Rule } from "./rule.js";

export const RULES: readonly Rule[] = [
  tableAccess,
  unorderedSelect,
  nativeSql,
  dbHints,
  obsoleteTransaction,
  obsoleteFunction,
  dynamicSql,
  dynamicTransaction,
];
