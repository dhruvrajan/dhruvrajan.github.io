import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

/** One row in a gig-ready setlist PDF. Setup is preformatted; never invent tunings. */
export interface SetlistPdfSong {
  title: string;
  artist?: string;
  setup?: string;
}

export interface SetlistPdfInput {
  title: string;
  description?: string;
  songs: SetlistPdfSong[];
}

export interface SetlistPdfResult {
  blob: Blob;
  filename: string;
  bytes: Uint8Array;
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 48;
const FOOTER_Y = 28;
const CONTENT_BOTTOM = 52;
const INK = rgb(26 / 255, 22 / 255, 20 / 255);
const MUTED = rgb(92 / 255, 82 / 255, 72 / 255);
const ACCENT = rgb(158 / 255, 50 / 255, 40 / 255);
const RULE = rgb(214 / 255, 203 / 255, 184 / 255);

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

export function todayStamp(d = new Date()): string {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

export function setlistPdfFilename(title: string, d = new Date()): string {
  const slug = String(title || 'setlist')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return 'dhruv-setlist-' + (slug || 'setlist') + '-' + todayStamp(d) + '.pdf';
}

/** StandardFonts are WinAnsi — fold curly punctuation, drop other non-latin1. */
function winAnsi(text: string): string {
  return String(text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, '');
}

function wrapText(font: PDFFont, text: string, size: number, width: number): string[] {
  const raw = winAnsi(text).trim();
  if (!raw) return [];
  const words = raw.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  for (const word of words) {
    const next = current ? current + ' ' + word : word;
    if (fits(next)) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    if (fits(word)) {
      current = word;
      continue;
    }
    let chunk = '';
    for (const ch of word) {
      if (chunk && !fits(chunk + ch)) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    current = chunk;
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Build a standalone setlist PDF (title, optional description, numbered songs).
 * Client-side only — no lyrics, no passphrases. Tuning/capo text is passed in
 * already formatted; this never invents setup strings.
 */
export async function buildSetlistPdf(input: SetlistPdfInput): Promise<SetlistPdfResult> {
  const doc = await PDFDocument.create();
  const timesBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const helvetica = await doc.embedFont(StandardFonts.Helvetica);
  const helveticaOblique = await doc.embedFont(StandardFonts.HelveticaOblique);

  const filename = setlistPdfFilename(input.title);
  const songs = Array.isArray(input.songs) ? input.songs : [];
  const contentWidth = PAGE_W - MARGIN * 2;
  const titleWidth = contentWidth - 28;

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN - 8;

  const addPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN - 8;
  };

  const ensure = (height: number) => {
    if (y - height >= CONTENT_BOTTOM) return;
    addPage();
  };

  const drawLines = (
    lines: string[],
    font: PDFFont,
    size: number,
    color: ReturnType<typeof rgb>,
    x: number,
    gap: number,
  ) => {
    for (const line of lines) {
      ensure(gap);
      page.drawText(line, { x, y, size, font, color });
      y -= gap;
    }
  };

  const titleLines = wrapText(timesBold, input.title || 'Setlist', 22, contentWidth);
  drawLines(titleLines, timesBold, 22, INK, MARGIN, 26);

  if (input.description) {
    y -= 2;
    const descLines = wrapText(helvetica, input.description, 11, contentWidth);
    drawLines(descLines, helvetica, 11, MUTED, MARGIN, 15);
  }

  y -= 4;
  const countLabel =
    songs.length + (songs.length === 1 ? ' song' : ' songs') + '  ·  ' + todayStamp();
  ensure(18);
  page.drawText(countLabel, { x: MARGIN, y, size: 9, font: helvetica, color: MUTED });
  y -= 10;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness: 0.9,
    color: ACCENT,
  });
  y -= 18;

  if (!songs.length) {
    ensure(16);
    page.drawText('No songs in this setlist.', {
      x: MARGIN,
      y,
      size: 11,
      font: helveticaOblique,
      color: MUTED,
    });
    y -= 16;
  }

  songs.forEach((song, i) => {
    const title = String(song.title || '').trim() || 'Untitled';
    const artist = String(song.artist || '').trim();
    const setup = String(song.setup || '').trim();
    const meta = [artist, setup].filter(Boolean).join('  ·  ');
    const tLines = wrapText(timesBold, title, 13, titleWidth);
    const mLines = meta ? wrapText(helvetica, meta, 10, titleWidth) : [];
    const blockH = tLines.length * 16 + mLines.length * 13 + 14;
    ensure(blockH);

    page.drawText(String(i + 1) + '.', {
      x: MARGIN,
      y,
      size: 10,
      font: helvetica,
      color: MUTED,
    });
    drawLines(tLines, timesBold, 13, INK, MARGIN + 28, 16);
    if (mLines.length) drawLines(mLines, helvetica, 10, MUTED, MARGIN + 28, 13);

    y -= 6;
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE_W - MARGIN, y },
      thickness: 0.4,
      color: RULE,
    });
    y -= 12;
  });

  const total = doc.getPageCount();
  const pages = doc.getPages();
  pages.forEach((p: PDFPage, idx: number) => {
    p.drawText('Dhruv Rajan', {
      x: MARGIN,
      y: FOOTER_Y,
      size: 8,
      font: helvetica,
      color: MUTED,
    });
    const label = String(idx + 1) + ' / ' + String(total);
    const w = helvetica.widthOfTextAtSize(label, 8);
    p.drawText(label, {
      x: (PAGE_W - w) / 2,
      y: FOOTER_Y,
      size: 8,
      font: helvetica,
      color: MUTED,
    });
  });

  const saved = await doc.save();
  const bytes = new Uint8Array(saved.byteLength);
  bytes.set(saved);
  const blob = new Blob([bytes.buffer], { type: 'application/pdf' });
  return { blob, filename, bytes };
}

export async function downloadSetlistPdf(input: SetlistPdfInput): Promise<SetlistPdfResult> {
  const result = await buildSetlistPdf(input);
  if (typeof document === 'undefined') return result;
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return result;
}

export function isPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}
