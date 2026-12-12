/**
 * Reads delimited text as SAP systems and spreadsheets write it: CSV with
 * comma, semicolon, tab or pipe, and the text export of an ALV list, which
 * frames every row with pipes and separates blocks with lines of dashes.
 */

export interface Line {
  text: string;
  /** 1-based line number in the file, for error messages. */
  number: number;
}

export interface Row {
  cells: string[];
  number: number;
}

const DELIMITERS = [";", "\t", "|", ","] as const;

/** How many lines at the top of the file may come before the header: list titles, dates, selection texts. */
const HEADER_SEARCH_LINES = 30;

/** Splits one line. Quoted cells may contain the delimiter; `""` is a quote. */
export function splitLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (char === delimiter) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("a quoted cell is never closed");
  cells.push(cell.trim());
  // An ALV list frames each row: |A|B|C|
  if (delimiter === "|" && cells.length > 2 && cells[0] === "" && cells[cells.length - 1] === "") return cells.slice(1, -1);
  return cells;
}

/** The lines that carry data: not blank, and not a rule of dashes as ALV lists draw them. */
export function dataLines(text: string): Line[] {
  return text
    .split(/\r\n|\n|\r/)
    .map((line, index) => ({ text: line, number: index + 1 }))
    .filter(({ text: line }) => line.trim() !== "" && !/^[\s|+-]*-[\s|+-]*$/.test(line));
}

/** The delimiter that splits the line into the most cells. Ties go to the earlier entry of DELIMITERS. */
export function detectDelimiter(line: string): string {
  let best: string = ",";
  let most = 0;
  for (const delimiter of DELIMITERS) {
    let cells = 0;
    try {
      cells = splitLine(line, delimiter).length;
    } catch {
      // A broken quote: still pick this delimiter if it is the one in use, so the error names the right problem.
      cells = line.split(delimiter).length;
    }
    if (cells > most) {
      best = delimiter;
      most = cells;
    }
  }
  return best;
}

/** A column heading reduced to letters and digits, so that `OBJ_NAME`, `Obj. Name` and `obj name` are the same. */
export function heading(cell: string): string {
  return cell.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface Header {
  /** Headings as `heading()` returns them. */
  cells: string[];
  delimiter: string;
  /** Index into the data lines. */
  index: number;
  number: number;
}

/**
 * Finds the header row: the first of the top lines that `accept` recognises.
 * Lines above it are list titles and are skipped.
 */
export function findHeader(lines: readonly Line[], accept: (cells: readonly string[]) => boolean): Header | undefined {
  for (let index = 0; index < Math.min(lines.length, HEADER_SEARCH_LINES); index++) {
    const line = lines[index] as Line;
    for (const delimiter of DELIMITERS) {
      let cells: string[];
      try {
        cells = splitLine(line.text, delimiter).map(heading);
      } catch {
        continue;
      }
      if (cells.length > 1 && accept(cells)) return { cells, delimiter, index, number: line.number };
    }
  }
  return undefined;
}

export function splitRows(lines: readonly Line[], delimiter: string): Row[] {
  return lines.map((line) => {
    try {
      return { cells: splitLine(line.text, delimiter), number: line.number };
    } catch (error) {
      throw new Error(`line ${line.number}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
