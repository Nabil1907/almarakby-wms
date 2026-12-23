const ARABIC = /[؀-ۿݐ-ݿ]/;

export interface Run {
  text: string;
  rtl: boolean;
}

/**
 * pdfkit shapes Arabic (joined letters inside a word) but does no bidi: a multi-word Arabic string comes out
 * with its words in reverse order, and a number inside it is reversed too. So the line is cut into runs and
 * each run is drawn on its own, placed right to left in logical order:
 *  - every Arabic word is its own run (a single word shapes correctly);
 *  - consecutive non-Arabic words (digits, Latin, "24", "Line 24") stay together as one left-to-right run.
 */
export function splitRuns(text: string): Run[] {
  const runs: Run[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const rtl = ARABIC.test(word);
    const last = runs.at(-1);
    if (!rtl && last && !last.rtl) last.text += ` ${word}`;
    else runs.push({ text: word, rtl });
  }
  return runs;
}

export const hasArabic = (s: string) => ARABIC.test(s);
