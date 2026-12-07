/**
 * A small text-only PDF writer (no fonts embedded beyond the standard Helvetica set), so reports
 * can be saved as PDF on the device without any service. Lines wrap; pages break automatically.
 */

export interface PdfLine {
  text: string;
  /** 'title' | 'heading' | 'body' | 'muted' */
  style?: 'title' | 'heading' | 'body' | 'muted';
  /** Right-aligned value on the same line (for "label .... amount"). */
  value?: string;
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54;
const STYLES = { title: { size: 18, font: 'F2', gap: 10 }, heading: { size: 13, font: 'F2', gap: 6 }, body: { size: 10.5, font: 'F1', gap: 3 }, muted: { size: 9.5, font: 'F1', gap: 3 } } as const;

/** Characters outside the standard PDF encoding are replaced with plain ones. */
export function pdfSafe(text: string): string {
  return text
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-')
    .replace(/…/g, '...').replace(/→/g, '->').replace(/ /g, ' ').replace(/•/g, '-')
    .replace(/[^\x20-\x7E]/g, (c) => (/[¡-ÿ]/.test(c) ? c : '?'));
}

const escape = (s: string) => pdfSafe(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** Rough Helvetica width (in points) so lines wrap and values right-align. */
function width(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += /[il.,:;'|!]/.test(ch) ? 0.28 : /[mwMW@]/.test(ch) ? 0.85 : /[A-Z0-9$%&]/.test(ch) ? 0.64 : ch === ' ' ? 0.28 : 0.52;
  return w * size;
}

function wrap(text: string, size: number, max: number): string[] {
  const words = pdfSafe(text).split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (width(next, size) > max && line) { lines.push(line); line = w; } else line = next;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

export function buildPdf(lines: PdfLine[], meta: { title: string } = { title: 'Report' }): Uint8Array {
  const pages: string[] = [];
  let ops: string[] = [];
  let y = PAGE_H - MARGIN;
  const usable = PAGE_W - MARGIN * 2;
  const flush = () => { pages.push(ops.join('\n')); ops = []; y = PAGE_H - MARGIN; };
  for (const line of lines) {
    const st = STYLES[line.style ?? 'body'];
    const valueW = line.value ? width(pdfSafe(line.value), st.size) + 12 : 0;
    const parts = wrap(line.text, st.size, usable - valueW);
    if (line.style === 'heading' && y < MARGIN + 60) flush();
    y -= st.gap;
    parts.forEach((p, i) => {
      if (y - st.size < MARGIN) flush();
      y -= st.size * 1.25;
      const gray = line.style === 'muted' ? '0.35 g ' : '0 g ';
      ops.push(`BT ${gray}/${st.font} ${st.size} Tf ${MARGIN} ${y.toFixed(1)} Td (${escape(p)}) Tj ET`);
      if (i === 0 && line.value) {
        const v = pdfSafe(line.value);
        ops.push(`BT 0 g /${st.font} ${st.size} Tf ${(PAGE_W - MARGIN - width(v, st.size)).toFixed(1)} ${y.toFixed(1)} Td (${escape(v)}) Tj ET`);
      }
    });
  }
  flush();
  if (pages.length > 1 && !pages[pages.length - 1]) pages.pop();

  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const catalog = add('');
  const pagesObj = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  pages.forEach((content, i) => {
    const footer = `BT 0.35 g /F1 8.5 Tf ${MARGIN} 30 Td (${escape(`${meta.title} - page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const stream = `${content}\n${footer}`;
    const c = add(`<< /Length ${latin1Length(stream)} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title (${escape(meta.title)}) /Producer (Steady) >>`);

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => { offsets.push(latin1Length(out)); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = latin1Length(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

function latin1Length(s: string): number { return s.length; }
