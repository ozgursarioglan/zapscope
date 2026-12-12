import { readFileSync } from "node:fs";

// Compiled to dist/src/version.js, so package.json is two levels up.
const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { name: string; version: string };

export const TOOL_NAME = pkg.name;
export const TOOL_VERSION = pkg.version;
