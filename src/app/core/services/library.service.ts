import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Playlist {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  songSlugs: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface LibrarySnapshot {
  authenticated: boolean;
  email?: string;
  playlists: Playlist[];
  dontKnowYet: string[];
  warning?: string;
}

export type KnowFilter = 'all' | 'know' | 'dont_know_yet';

export interface DhruvLibraryBridge {
  authenticated: boolean;
  email: string | null;
  playlists: Playlist[];
  dontKnowYet: string[];
  signInHref: (returnTo?: string) => string;
  isDontKnowYet: (slug: string) => boolean;
  toggleDontKnowYet: (slug: string) => Promise<void>;
  addToPlaylist: (playlistId: string, slug: string) => Promise<void>;
  removeFromPlaylist: (playlistId: string, slug: string) => Promise<void>;
  playlistIdsForSong: (slug: string) => string[];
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
  playlists: [],
  dontKnowYet: [],
};

@Injectable({ providedIn: 'root' })
export class LibraryService {
  private readonly http = inject(HttpClient);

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
  readonly playlists = computed(() => this.snapshot().playlists);
  readonly dontKnowYetSet = computed(() => new Set(this.snapshot().dontKnowYet));

  signInHref(returnTo?: string): string {
    const path = returnTo || (typeof location !== 'undefined' ? location.pathname + location.search : '/lyrics');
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
        playlists: Array.isArray(data?.playlists) ? data.playlists : [],
        dontKnowYet: Array.isArray(data?.dontKnowYet) ? data.dontKnowYet : [],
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

  playlistIdsForSong(slug: string): string[] {
    return this.playlists()
      .filter((p) => p.songSlugs.includes(slug))
      .map((p) => p.id);
  }

  async toggleDontKnowYet(slug: string): Promise<void> {
    const next = !this.isDontKnowYet(slug);
    const prev = this.snapshot();
    this.optimisticDontKnow(slug, next);
    try {
      await firstValueFrom(
        this.http.put<{ songSlug: string; dontKnowYet: boolean }>('/api/song-status', {
          songSlug: slug,
          dontKnowYet: next,
        }),
      );
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not save song status'));
      this.emit();
      throw err;
    }
  }

  async createPlaylist(name: string, description = ''): Promise<Playlist> {
    const prev = this.snapshot();
    try {
      const created = await firstValueFrom(
        this.http.post<Playlist>('/api/playlists', { name, description }),
      );
      this.snapshot.set({
        ...prev,
        playlists: [...prev.playlists, created].sort(
          (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
        ),
      });
      this.saveError.set(null);
      this.emit();
      return created;
    } catch (err) {
      this.saveError.set(this.describeError(err, 'Could not create playlist'));
      throw err;
    }
  }

  async renamePlaylist(id: string, name: string, description?: string): Promise<void> {
    const prev = this.snapshot();
    const body: { name: string; description?: string } = { name };
    if (description !== undefined) body.description = description;
    this.snapshot.set({
      ...prev,
      playlists: prev.playlists.map((p) =>
        p.id === id
          ? { ...p, name, description: description !== undefined ? description : p.description }
          : p,
      ),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(this.http.patch<Playlist>(`/api/playlists/${id}`, body));
      this.replacePlaylist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not rename playlist'));
      this.emit();
      throw err;
    }
  }

  async deletePlaylist(id: string): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      playlists: prev.playlists.filter((p) => p.id !== id),
    });
    this.emit();
    try {
      await firstValueFrom(this.http.delete(`/api/playlists/${id}`));
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not delete playlist'));
      this.emit();
      throw err;
    }
  }

  async setPlaylistSongs(id: string, songSlugs: string[]): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      playlists: prev.playlists.map((p) => (p.id === id ? { ...p, songSlugs: [...songSlugs] } : p)),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(
        this.http.put<Playlist>(`/api/playlists/${id}/songs`, { songSlugs }),
      );
      this.replacePlaylist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not update playlist songs'));
      this.emit();
      throw err;
    }
  }

  async addToPlaylist(playlistId: string, songSlug: string): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      playlists: prev.playlists.map((p) => {
        if (p.id !== playlistId || p.songSlugs.includes(songSlug)) return p;
        return { ...p, songSlugs: [...p.songSlugs, songSlug] };
      }),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(
        this.http.post<Playlist>(`/api/playlists/${playlistId}/songs`, { songSlug }),
      );
      this.replacePlaylist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not add song to playlist'));
      this.emit();
      throw err;
    }
  }

  async removeFromPlaylist(playlistId: string, songSlug: string): Promise<void> {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      playlists: prev.playlists.map((p) =>
        p.id === playlistId
          ? { ...p, songSlugs: p.songSlugs.filter((s) => s !== songSlug) }
          : p,
      ),
    });
    this.emit();
    try {
      const updated = await firstValueFrom(
        this.http.delete<Playlist>(`/api/playlists/${playlistId}/songs`, {
          params: { songSlug },
        }),
      );
      this.replacePlaylist(updated);
      this.saveError.set(null);
    } catch (err) {
      this.snapshot.set(prev);
      this.saveError.set(this.describeError(err, 'Could not remove song from playlist'));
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

  private optimisticDontKnow(slug: string, next: boolean): void {
    const prev = this.snapshot();
    const set = new Set(prev.dontKnowYet);
    if (next) set.add(slug);
    else set.delete(slug);
    this.snapshot.set({ ...prev, dontKnowYet: [...set].sort() });
    this.emit();
  }

  private replacePlaylist(updated: Playlist): void {
    const prev = this.snapshot();
    this.snapshot.set({
      ...prev,
      playlists: prev.playlists.map((p) => (p.id === updated.id ? updated : p)),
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
      get playlists() {
        return self.playlists();
      },
      get dontKnowYet() {
        return self.snapshot().dontKnowYet;
      },
      signInHref: (returnTo) => self.signInHref(returnTo),
      isDontKnowYet: (slug) => self.isDontKnowYet(slug),
      toggleDontKnowYet: (slug) => self.toggleDontKnowYet(slug),
      addToPlaylist: (playlistId, slug) => self.addToPlaylist(playlistId, slug),
      removeFromPlaylist: (playlistId, slug) => self.removeFromPlaylist(playlistId, slug),
      playlistIdsForSong: (slug) => self.playlistIdsForSong(slug),
      subscribe: (listener) => {
        self.listeners.add(listener);
        return () => self.listeners.delete(listener);
      },
      refresh: () => self.refresh(),
    };
  }
}
