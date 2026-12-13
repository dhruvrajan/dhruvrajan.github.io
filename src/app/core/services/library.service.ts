import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CatalogService } from './catalog.service';
import { RepertoireService } from './repertoire.service';

export interface SongRef {
  songId: number;
  slug: string;
}

export interface CustomSetlist {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  songs: SongRef[];
  createdAt?: string;
  updatedAt?: string;
}

export interface LibrarySnapshot {
  authenticated: boolean;
  email?: string;
  setlists: CustomSetlist[];
  dontKnowYet: SongRef[];
  warning?: string;
}

export type KnowFilter = 'all' | 'know' | 'dont_know_yet';

export interface DhruvLibraryBridge {
  authenticated: boolean;
  email: string | null;
  setlists: CustomSetlist[];
  dontKnowYet: SongRef[];
  signInHref: (returnTo?: string) => string;
  isDontKnowYet: (slug: string) => boolean;
  toggleDontKnowYet: (slug: string) => Promise<void>;
  addToSetlist: (setlistId: string, slug: string) => Promise<void>;
  removeFromSetlist: (setlistId: string, slug: string) => Promise<void>;
  setlistIdsForSong: (slug: string) => string[];
  subscribe: (listener: () => void) => () => void;
  refresh: () => Promise<void>;
}

declare global {
  interface Window {
    DhruvLibrary?: DhruvLibraryBridge;
  }
}

const EMPTY: LibrarySnapshot = {
  authenticated: false,
  setlists: [],
  dontKnowYet: [],
};

function asSongRefs(raw: unknown): SongRef[] {
  if (!Array.isArray(raw)) return [];
  const out: SongRef[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      out.push({ songId: 0, slug: item });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const rec = item as { songId?: unknown; slug?: unknown };
    if (typeof rec.slug !== 'string' || !rec.slug) continue;
    const songId = typeof rec.songId === 'number' ? rec.songId : 0;
    out.push({ songId, slug: rec.slug });
  }
  return out;
}

function asSetlists(raw: unknown): CustomSetlist[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === 'object' && typeof (item as CustomSetlist).id === 'string')
    .map((item) => {
      const rec = item as CustomSetlist & { songSlugs?: string[] };
      const songs = Array.isArray(rec.songs)
        ? asSongRefs(rec.songs)
        : asSongRefs((rec.songSlugs || []).map((slug) => ({ songId: 0, slug })));
      return {
        id: rec.id,
        name: rec.name,
        description: rec.description || '',
        sortOrder: rec.sortOrder || 0,
        songs,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
      };
    });
}

@Injectable({ providedIn: 'root' })
export class LibraryService {
  private readonly http = inject(HttpClient);
  private readonly catalog = inject(CatalogService);
  private readonly repertoire = inject(RepertoireService);

  private readonly snapshot = signal<LibrarySnapshot>(EMPTY);
  private readonly loadError = signal<string | null>(null);
  private readonly saveError = signal<string | null>(null);
  private readonly busy = signal(false);
  private readonly listeners = new Set<() => void>();
  private loaded = false;

  readonly state = this.snapshot.asReadonly();
  readonly error = this.loadError.asReadonly();
  readonly mutationError = this.saveError.asReadonly();
  readonly loading = this.busy.asReadonly();

  readonly authenticated = computed(() => this.snapshot().authenticated);
  readonly email = computed(() => this.snapshot().email || null);
  readonly setlists = computed(() => this.snapshot().setlists);
  readonly dontKnowYetSet = computed(
    () => new Set(this.snapshot().dontKnowYet.map((s) => s.slug)),
  );

  signInHref(returnTo?: string): string {
    const path =
      returnTo || (typeof location !== 'undefined' ? location.pathname + location.search : '/lyrics');
    if (path.startsWith('/lyrics')) return path;
    return `/lyrics?returnTo=${encodeURIComponent(path)}`;
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    await this.refresh();
  }

  async refresh(): Promise<void> {
    this.busy.set(true);
    this.loadError.set(null);
    try {
      const data = await firstValueFrom(this.http.get<LibrarySnapshot>('/api/library'));
      this.snapshot.set({
        authenticated: !!data?.authenticated,
        email: data?.email,
        setlists: asSetlists(data?.setlists),
        dontKnowYet: asSongRefs(data?.dontKnowYet),
        warning: data?.warning,
      });
      this.loaded = true;
      this.installBridge();
      this.emit();
    } catch (err) {
      this.snapshot.set(EMPTY);
      this.loadError.set(this.describeError(err, 'Could not load library'));
      this.installBridge();
      this.emit();
    } finally {
      this.busy.set(false);
    }
  }

  isDontKnowYet(slug: string): boolean {
    return this.dontKnowYetSet().has(slug);
  }

  setlistIdsForSong(slug: string): string[] {
    return this.setlists()
      .filter((s) => s.songs.some((song) => song.slug === slug))
      .map((s) => s.id);
  }

  slugsOf(setlist: CustomSetlist): string[] {
    return setlist.songs.map((s) => s.slug);
  }

  async toggleDontKnowYet(slug: string): Promise<void> {
    const next = !this.isDontKnowYet(slug);
    const prev = this.snapshot();
    this.optimisticDontKnow(slug, next);
    try {
      await firstValueFrom(
        this.http.put<{ songId: number; songSlug: string; dontKnowYet: boolean }>(
          '/api/song-status',
          {
            songSlug: slug,
            dontKnowYet: next,
            ...this.metaForSlug(slug),
          },
        ),
      );
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not save song status'));
      this.emit();
      throw err;
    }
  }

  async createSetlist(name: string, description = ''): Promise<CustomSetlist> {
    const prev = this.snapshot();
    try {
      const created = await firstValueFrom(
        this.http.post<CustomSetlist>('/api/setlists', { name, description }),
      );
      this.snapshot.set({
        ...prev,
        setlists: [...prev.setlists, created].sort(
          (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
        ),
      });
      this.saveError.set(null);
      this.emit();
      return created;
    } catch (err) {
      this.saveError.set(this.describeError(err, 'Could not create setlist'));
      throw err;
    }
  }

  async renameSetlist(id: string, name: string, description?: string): Promise<void> {
    const prev = this.snapshot();
    const body: { name: string; description?: string } = { name };
    if (description !== undefined) body.description = description;
    this.snapshot.set({
      ...prev,
      setlists: prev.setlists.map((s) =>
        s.id === id
          ? { ...s, name, description: description !== undefined ? description : s.description }
          : s,
      ),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(
        this.http.patch<CustomSetlist>(`/api/setlists/${id}`, body),
      );
      this.replaceSetlist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not rename setlist'));
      this.emit();
      throw err;
    }
  }

  async deleteSetlist(id: string): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      setlists: prev.setlists.filter((s) => s.id !== id),
    });
    this.emit();
    try {
      await firstValueFrom(this.http.delete(`/api/setlists/${id}`));
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not delete setlist'));
      this.emit();
      throw err;
    }
  }

  async setSetlistSongs(id: string, songSlugs: string[]): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      setlists: prev.setlists.map((s) =>
        s.id === id
          ? {
              ...s,
              songs: songSlugs.map((slug) => ({
                songId: s.songs.find((x) => x.slug === slug)?.songId || 0,
                slug,
              })),
            }
          : s,
      ),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(
        this.http.put<CustomSetlist>(`/api/setlists/${id}/songs`, {
          songs: songSlugs.map((slug) => ({ slug, ...this.metaForSlug(slug) })),
        }),
      );
      this.replaceSetlist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not update setlist songs'));
      this.emit();
      throw err;
    }
  }

  async addToSetlist(setlistId: string, songSlug: string): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      setlists: prev.setlists.map((s) => {
        if (s.id !== setlistId || s.songs.some((x) => x.slug === songSlug)) return s;
        return { ...s, songs: [...s.songs, { songId: 0, slug: songSlug }] };
      }),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(
        this.http.post<CustomSetlist>(`/api/setlists/${setlistId}/songs`, {
          songSlug,
          ...this.metaForSlug(songSlug),
        }),
      );
      this.replaceSetlist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not add song to setlist'));
      this.emit();
      throw err;
    }
  }

  async removeFromSetlist(setlistId: string, songSlug: string): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      setlists: prev.setlists.map((s) =>
        s.id === setlistId ? { ...s, songs: s.songs.filter((x) => x.slug !== songSlug) } : s,
      ),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(
        this.http.delete<CustomSetlist>(`/api/setlists/${setlistId}/songs`, {
          params: { songSlug },
        }),
      );
      this.replaceSetlist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not remove song from setlist'));
      this.emit();
      throw err;
    }
  }

  matchesKnowFilter(slug: string, filter: KnowFilter): boolean {
    if (filter === 'all') return true;
    const flagged = this.isDontKnowYet(slug);
    return filter === 'dont_know_yet' ? flagged : !flagged;
  }

  clearMutationError(): void {
    this.saveError.set(null);
  }

  private metaForSlug(slug: string): { title?: string; artist?: string } {
    const song = this.catalog.songs().find((s) => this.repertoire.lyricsSlug(s) === slug);
    if (!song) return {};
    return { title: song.title, artist: song.artist };
  }

  private optimisticDontKnow(slug: string, next: boolean): void {
    const prev = this.snapshot();
    const map = new Map(prev.dontKnowYet.map((s) => [s.slug, s]));
    if (next) map.set(slug, map.get(slug) || { songId: 0, slug });
    else map.delete(slug);
    this.snapshot.set({ ...prev, dontKnowYet: [...map.values()].sort((a, b) => a.slug.localeCompare(b.slug)) });
    this.emit();
  }

  private replaceSetlist(updated: CustomSetlist): void {
    const prev = this.snapshot();
    const normalized: CustomSetlist = {
      ...updated,
      songs: asSongRefs(updated.songs),
    };
    this.snapshot.set({
      ...prev,
      setlists: prev.setlists.map((s) => (s.id === normalized.id ? normalized : s)),
    });
    this.emit();
  }

  private describeError(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 401) {
        return 'Session expired — sign in again to save changes.';
      }
      const body = err.error as { error?: string } | null;
      if (body && typeof body.error === 'string') return body.error;
    }
    return fallback;
  }

  private emit(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        /* ignore */
      }
    });
  }

  private installBridge(): void {
    if (typeof window === 'undefined') return;
    const self = this;
    window.DhruvLibrary = {
      get authenticated() {
        return self.authenticated();
      },
      get email() {
        return self.email();
      },
      get setlists() {
        return self.setlists();
      },
      get dontKnowYet() {
        return self.snapshot().dontKnowYet;
      },
      signInHref: (returnTo) => self.signInHref(returnTo),
      isDontKnowYet: (slug) => self.isDontKnowYet(slug),
      toggleDontKnowYet: (slug) => self.toggleDontKnowYet(slug),
      addToSetlist: (setlistId, slug) => self.addToSetlist(setlistId, slug),
      removeFromSetlist: (setlistId, slug) => self.removeFromSetlist(setlistId, slug),
      setlistIdsForSong: (slug) => self.setlistIdsForSong(slug),
      subscribe: (listener) => {
        self.listeners.add(listener);
        return () => self.listeners.delete(listener);
      },
      refresh: () => self.refresh(),
    };
  }
}
