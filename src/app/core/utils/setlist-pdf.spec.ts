import { buildSetlistPdf, isPdfMagic, setlistPdfFilename } from './setlist-pdf';

describe('setlist PDF', () => {
  it('names files from the setlist title', () => {
    const name = setlistPdfFilename(
      'Setlist 1 (Solo Guitar, ~1hr)',
      new Date('2026-12-13T00:00:00Z'),
    );
    expect(name).toMatch(/^dhruv-setlist-setlist-1-solo-guitar-1hr-2026-12-13\.pdf$/);
  });

  it('builds a valid PDF blob for a custom setlist', async () => {
    const result = await buildSetlistPdf({
      title: 'Gig warmups',
      description: 'Openers',
      songs: [
        { title: "Don't Be Shy", artist: 'Cat Stevens', setup: 'CGCFGC' },
        { title: 'Moonshadow', artist: 'Cat Stevens' },
      ],
    });
    expect(isPdfMagic(result.bytes)).toBe(true);
    expect(result.filename).toContain('gig-warmups');
    expect(result.blob.type).toBe('application/pdf');
    expect(result.bytes.byteLength).toBeGreaterThan(400);
    expect(result.blob.size).toBe(result.bytes.byteLength);
  });

  it('builds a valid PDF when songs have no setup rather than inventing a tuning', async () => {
    const result = await buildSetlistPdf({
      title: 'Empty setup',
      songs: [{ title: 'Mystery Tune', artist: 'Unknown' }],
    });
    expect(isPdfMagic(result.bytes)).toBe(true);
    expect(result.filename).toContain('empty-setup');
    expect(result.bytes.byteLength).toBeGreaterThan(400);
  });
});
