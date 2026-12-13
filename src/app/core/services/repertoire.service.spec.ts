import { TestBed } from '@angular/core/testing';
import { CatalogService } from './catalog.service';
import { RepertoireService } from './repertoire.service';

describe('RepertoireService', () => {
  let repertoire: RepertoireService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    repertoire = TestBed.inject(RepertoireService);
  });

  it('groups events by year', () => {
    const groups = repertoire.groupEventsByYear([
      { event_name: 'A', date: 'January 1st, 2024', location: 'Palo Alto' },
      { event_name: 'B', date: 'March 2nd, 2025' },
      { event_name: 'C', date: 'April 3rd, 2024' },
    ]);
    expect(groups.map((g) => g.year)).toEqual(['2024', '2025']);
    expect(groups[0].items.map((i) => i.event.event_name)).toEqual(['A', 'C']);
    expect(groups[0].items[0].dateLabel).toBe('January 1st');
  });

  it('finds a catalog song by lyrics slug', () => {
    const catalog = TestBed.inject(CatalogService);
    const sample = catalog.songs()[0];
    expect(sample).toBeTruthy();
    if (!sample) return;
    const slug = repertoire.lyricsSlug(sample);
    expect(repertoire.findSongBySlug(slug)?.title).toBe(sample.title);
  });

  it('resolves every static setlist song to a catalog entry', () => {
    const resolved = repertoire.resolveSetlists();
    const names = resolved.map((setlist) => setlist.name);
    expect(names).toEqual([
      'Setlist 1 (Solo Guitar, ~1hr)',
      'Setlist 2 (Solo Clawhammer Banjo, ~40min)',
      'Setlist 3 (Solo Guitar, ~1hr)',
      'Setlist 4 (British Acoustic)',
      'Alternate Tunings (Guitar)',
      'Octave Mandolin',
      'Christmas',
      'American Classics',
      'British Folk',
      'Cat Stevens',
      'British Rock',
      'Modern Folk',
      'Singalongs',
    ]);

    for (const setlist of resolved) {
      expect(setlist.songs.length).toBeGreaterThan(0);
      for (const entry of setlist.songs) {
        expect(entry.song?.title).toBe(entry.title);
      }
    }
  });

  it('includes themed setlists in the section payload', () => {
    const sections = JSON.parse(repertoire.songbookSectionsJson()) as {
      name: string;
      titles: string[];
    }[];
    const christmas = sections.find((section) => section.name === 'Christmas');
    expect(christmas?.titles.length).toBeGreaterThan(0);
    expect(sections.map((section) => section.name)).toContain('American Classics');
    expect(sections.map((section) => section.name)).toContain('British Folk');
  });

  it('filters songs by title or artist', () => {
    const catalog = TestBed.inject(CatalogService);
    const groups = repertoire.filterArtistGroups('zzzz-no-match');
    expect(groups.length).toBe(0);

    const sample = catalog.songs()[0];
    if (sample) {
      const hit = repertoire.filterArtistGroups(sample.title.slice(0, 4));
      expect(hit.length).toBeGreaterThan(0);
    }
  });
});
