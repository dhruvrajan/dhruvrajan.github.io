import {
  UNKNOWN_SONG_MESSAGE,
  audienceStatusLabel,
  matchKnownCatalogSong,
  normalizeOptionalName,
  normalizeOptionalNote,
  normalizeRequiredTitle,
  validatePublicRequest,
} from '../../../../shared/performance-requests';

const CATALOG = [
  { slug: 'hey-jude-the-beatles', title: 'Hey Jude', artist: 'The Beatles' },
  { slug: 'wild-world-cat-stevens', title: 'Wild World', artist: 'Cat Stevens' },
  { slug: 'jolene-dolly-parton', title: 'Jolene', artist: 'Dolly Parton' },
] as const;

describe('performance-requests validation', () => {
  it('caps title, artist, name, and note lengths', () => {
    const long = 'x'.repeat(250);
    expect(normalizeRequiredTitle(long)?.length).toBe(100);
    expect(normalizeOptionalName(long)?.length).toBe(100);
    expect(normalizeOptionalNote(long)?.length).toBe(200);
  });

  it('rejects missing unknown-song fields', () => {
    expect(validatePublicRequest({ title: 'Nope' }, CATALOG)).toEqual({
      error: 'artist is required',
    });
    expect(validatePublicRequest({ artist: 'Someone' }, CATALOG)).toEqual({
      error: 'title is required',
    });
  });

  it('accepts a catalog request by songSlug', () => {
    const result = validatePublicRequest(
      {
        songSlug: 'hey-jude-the-beatles',
        requesterName: 'Alex',
        note: 'please!',
      },
      CATALOG,
    );
    expect(result).toMatchObject({
      kind: 'catalog',
      songSlug: 'hey-jude-the-beatles',
      title: 'Hey Jude',
      artist: 'The Beatles',
      requesterName: 'Alex',
      note: 'please!',
    });
  });

  it('rejects invalid songSlug', () => {
    expect(validatePublicRequest({ songSlug: 'Hey Jude!!' }, CATALOG)).toEqual({
      error: 'invalid songSlug',
    });
  });
});

describe('unknown-song matching', () => {
  it('matches catalog titles case-insensitively and treats as catalog request', () => {
    const result = validatePublicRequest(
      { title: 'hey jude', artist: 'Someone Else' },
      CATALOG,
    );
    expect(result).toMatchObject({
      kind: 'catalog',
      songSlug: 'hey-jude-the-beatles',
      title: 'Hey Jude',
      artist: 'The Beatles',
    });
  });

  it('prefers artist match when multiple titles could collide', () => {
    const catalog = [
      ...CATALOG,
      { slug: 'jolene-other', title: 'Jolene', artist: 'Other Band' },
    ];
    expect(matchKnownCatalogSong('Jolene', 'Other Band', catalog)?.slug).toBe('jolene-other');
    expect(matchKnownCatalogSong('Jolene', 'Dolly Parton', catalog)?.slug).toBe(
      'jolene-dolly-parton',
    );
  });

  it('returns unknown when title is not in the catalog', () => {
    const result = validatePublicRequest(
      { title: 'Totally Obscure Tune', artist: 'New Artist' },
      CATALOG,
    );
    expect(result).toEqual({
      kind: 'unknown',
      title: 'Totally Obscure Tune',
      artist: 'New Artist',
      requesterName: null,
      note: null,
    });
  });

  it('keeps the fixed unknown-song confirmation copy', () => {
    expect(UNKNOWN_SONG_MESSAGE).toBe(
      "I don't know this song yet, but thanks for the recommendation. I'll learn it for next time.",
    );
  });

  it('maps statuses to audience labels', () => {
    expect(audienceStatusLabel('pending')).toBe('Requested');
    expect(audienceStatusLabel('next')).toBe('Up next');
    expect(audienceStatusLabel('played')).toBe('Played');
    expect(audienceStatusLabel('skipped')).toBe('Skipped');
  });
});
