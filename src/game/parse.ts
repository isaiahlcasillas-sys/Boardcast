export type Section = 'main' | 'commander' | 'excluded';
export interface ParsedLine {
  id: number;
  raw: string;
  section: Section;
  /** The heading an excluded card was under. */
  heading: string;
  qty: number;
  name: string;
  set: string;
  number: string;
  error: string;
}

const HEADINGS: [RegExp, Section][] = [
  [/^commanders?$/i, 'commander'],
  [/^(sideboard|maybeboard|considering|tokens?( & extras)?|companions?|attractions|stickers|contraptions|planes|schemes)$/i, 'excluded'],
  [/^(deck|deck ?list|main ?(board|deck)?|lands?|creatures?|artifacts?|enchantments?|instants?|sorcer(y|ies)|planeswalkers?|battles?|spells|other)$/i, 'main'],
];
const CARD = /^(\d+)\s*x?\s+(.+?)(?:\s+[([]([a-z0-9]{2,6})[)\]](?:\s+([^\s*#]+))?)?((?:\s+\*[a-z]+\*)*)((?:\s+#!?.+)?)$/i;

export function parseCardText(text: string): Pick<ParsedLine, 'qty' | 'name' | 'set' | 'number' | 'error'> {
  const bad = (error: string) => ({ qty: 0, name: text.trim(), set: '', number: '', error });
  const m = CARD.exec(text.trim());
  if (!m) return bad(/^\d+\s*x?$/i.test(text.trim()) ? 'No card name' : 'Needs a quantity, like “1 Sol Ring”');
  const qty = Number(m[1]);
  if (qty < 1 || qty > 250) return bad('Quantity must be between 1 and 250');
  return { qty, name: m[2].trim(), set: (m[3] ?? '').toLowerCase(), number: m[4] ?? '', error: '' };
}

export function parseDeck(text: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  let section: Section = 'main';
  let heading = '';
  text.split(/\r\n|\r|\n/).forEach((line, id) => {
    let raw = line.replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').trim();
    if (!raw) return;
    // "Commander", "// Commander (1)", "SIDEBOARD:", "~~Tokens~~"
    const label = raw.replace(/^(\/\/|#+|~+|=+|-+)\s*/, '').replace(/\s*[~=-]+$/, '').replace(/\s*[([]\d+[)\]]\s*:?$/, '').replace(/:$/, '').trim();
    const hit = HEADINGS.find(([re]) => re.test(label));
    if (hit) {
      section = hit[1];
      heading = label;
      return;
    }
    const side = /^SB:\s*/i.exec(raw);
    if (side) raw = raw.slice(side[0].length);
    out.push({ id, raw, section: side ? 'excluded' : section, heading: side ? 'Sideboard' : heading, ...parseCardText(raw) });
  });
  return out;
}
