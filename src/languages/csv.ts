/** Fields of comma, semicolon or tab separated lines. Knows nothing of Monaco, so it can be tested on its own. */

export type Delimiter = ',' | ';' | '\t';

/** The separator that splits the first lines most evenly, outside quotes. A comma when nothing tells. */
export function guessDelimiter(lines: readonly string[]): Delimiter {
  let best: Delimiter = ',';
  let bestScore = 0;
  for (const delimiter of [',', ';', '\t'] as const) {
    const counts = lines.slice(0, 20).filter((line) => line !== '').map((line) => fieldsOf(line, delimiter).fields.length - 1);
    if (counts.length === 0 || counts[0] === 0) continue;
    // Lines with as many separators as the first one count, others hardly.
    const score = counts.filter((count) => count === counts[0]).length * 1000 + counts[0]!;
    if (score > bestScore) [best, bestScore] = [delimiter, score];
  }
  return best;
}

export interface Field {
  /** Offsets in the line, the end before the separator. */
  readonly start: number;
  readonly end: number;
}

/**
 * The fields of one line. `quoted` says that the line starts inside a quoted field of the line before,
 * and the result whether the next one does.
 */
export function fieldsOf(line: string, delimiter: Delimiter, quoted = false): { fields: Field[]; quoted: boolean } {
  const fields: Field[] = [];
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') i++;
        else quoted = false;
      }
    } else if (char === '"' && line.slice(start, i).trim() === '') {
      quoted = true;
    } else if (char === delimiter) {
      fields.push({ start, end: i });
      start = i + 1;
    }
  }
  fields.push({ start, end: line.length });
  return { fields, quoted };
}
