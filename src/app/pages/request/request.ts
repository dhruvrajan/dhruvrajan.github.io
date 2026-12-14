import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  audienceStatusLabel,
  type RequestStatus,
} from '../../../../shared/performance-requests';
import { popularityTier } from '../../data/song-popularity';
import {
  PerformancesService,
  PublicBoardItem,
  PublicPerformance,
  PublicSong,
} from '../../core/services/performances.service';

type SortMode = 'popular' | 'az';

interface TrackedRequest {
  id: number;
  title: string;
  artist: string;
  status: RequestStatus;
  isRecommendation: boolean;
}

const STORAGE_PREFIX = 'dhruv-perf-req:';

@Component({
  selector: 'app-request',
  imports: [FormsModule],
  templateUrl: './request.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RequestPage {
  private readonly route = inject(ActivatedRoute);
  private readonly performances = inject(PerformancesService);
  private readonly destroyRef = inject(DestroyRef);

  readonly code = signal('');
  readonly loading = signal(true);
  readonly ended = signal(false);
  readonly error = signal<string | null>(null);
  readonly performance = signal<PublicPerformance | null>(null);

  readonly query = signal('');
  readonly sortMode = signal<SortMode>('popular');
  readonly selected = signal<PublicSong | null>(null);
  readonly unknownOpen = signal(false);
  readonly requesterName = signal('');
  readonly note = signal('');
  readonly unknownTitle = signal('');
  readonly unknownArtist = signal('');
  readonly submitting = signal(false);
  readonly confirmMessage = signal<string | null>(null);
  readonly confirmKind = signal<'catalog' | 'unknown' | null>(null);
  readonly myRequests = signal<TrackedRequest[]>([]);

  private pollTimer: ReturnType<typeof setInterval> | null = null;

  readonly board = computed(() => this.performance()?.board || []);

  readonly hiddenSlugs = computed(() => {
    const set = new Set<string>();
    for (const item of this.board()) {
      if ((item.status === 'played' || item.status === 'skipped') && item.songSlug) {
        set.add(item.songSlug);
      }
    }
    return set;
  });

  readonly crowdFavorites = computed(() => {
    const songs = this.performance()?.songs || [];
    const hidden = this.hiddenSlugs();
    const tier1: PublicSong[] = [];
    const tier2: PublicSong[] = [];
    for (const song of songs) {
      if (hidden.has(song.slug)) continue;
      const tier = popularityTier(song.slug);
      if (tier === 1) tier1.push(song);
      else if (tier === 2) tier2.push(song);
    }
    // Mix: all tier 1, then fill with tier 2 up to ~25
    const out = [...sortByTitle(tier1), ...sortByTitle(tier2)];
    return out.slice(0, 25);
  });

  readonly filteredSongs = computed(() => {
    const songs = this.performance()?.songs || [];
    const q = this.query().trim().toLowerCase();
    let list = songs;
    if (q) {
      list = songs.filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.artist.toLowerCase().includes(q),
      );
    }
    if (this.sortMode() === 'az') {
      return sortByTitle(list);
    }
    return [...list].sort((a, b) => {
      const ta = popularityTier(a.slug);
      const tb = popularityTier(b.slug);
      if (ta !== tb) return ta - tb;
      return a.title.localeCompare(b.title);
    });
  });

  constructor() {
    const code = this.route.snapshot.paramMap.get('code') || '';
    this.code.set(code);
    this.myRequests.set(loadTracked(code));
    void this.load();
    this.destroyRef.onDestroy(() => this.stopPolling());
  }

  statusLabel(status: RequestStatus): string {
    return audienceStatusLabel(status);
  }

  selectSong(song: PublicSong): void {
    this.selected.set(song);
    this.unknownOpen.set(false);
    this.confirmMessage.set(null);
  }

  clearSelected(): void {
    this.selected.set(null);
  }

  openUnknown(): void {
    this.unknownOpen.set(true);
    this.selected.set(null);
    this.confirmMessage.set(null);
  }

  closeUnknown(): void {
    this.unknownOpen.set(false);
  }

  async submitCatalog(): Promise<void> {
    const song = this.selected();
    if (!song || this.submitting()) return;
    this.submitting.set(true);
    this.error.set(null);
    try {
      const result = await this.performances.submitRequest(this.code(), {
        songSlug: song.slug,
        title: song.title,
        artist: song.artist,
        requesterName: this.requesterName().trim() || undefined,
        note: this.note().trim() || undefined,
      });
      this.track(result.request);
      this.confirmKind.set(result.kind);
      this.confirmMessage.set(result.message);
      this.selected.set(null);
      this.note.set('');
      await this.load(false);
    } catch (err) {
      this.error.set(describeErr(err));
    } finally {
      this.submitting.set(false);
    }
  }

  async submitUnknown(): Promise<void> {
    const title = this.unknownTitle().trim();
    const artist = this.unknownArtist().trim();
    if (!title || !artist || this.submitting()) return;
    this.submitting.set(true);
    this.error.set(null);
    try {
      const result = await this.performances.submitRequest(this.code(), {
        title,
        artist,
        requesterName: this.requesterName().trim() || undefined,
        note: this.note().trim() || undefined,
      });
      this.track(result.request);
      this.confirmKind.set(result.kind);
      this.confirmMessage.set(result.message);
      this.unknownOpen.set(false);
      this.unknownTitle.set('');
      this.unknownArtist.set('');
      this.note.set('');
      await this.load(false);
    } catch (err) {
      this.error.set(describeErr(err));
    } finally {
      this.submitting.set(false);
    }
  }

  private track(req: TrackedRequest): void {
    const next = [req, ...this.myRequests().filter((r) => r.id !== req.id)].slice(0, 20);
    this.myRequests.set(next);
    saveTracked(this.code(), next);
  }

  private async load(initial = true): Promise<void> {
    if (initial) this.loading.set(true);
    try {
      const data = await this.performances.loadPublic(this.code());
      this.performance.set(data);
      this.ended.set(data.status !== 'live');
      this.error.set(null);
      this.syncMyStatuses(data.board);
      if (data.status === 'live') this.startPolling();
      else this.stopPolling();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 404 || status === 410) {
        this.ended.set(true);
        this.performance.set(null);
      } else {
        this.error.set(describeErr(err));
      }
      this.stopPolling();
    } finally {
      this.loading.set(false);
    }
  }

  private syncMyStatuses(board: PublicBoardItem[]): void {
    const mine = this.myRequests();
    if (!mine.length) return;
    // Board has grouped statuses; match by title+artist for catalog requests.
    const byTitle = new Map(
      board.map((b) => [`${b.title.toLowerCase()}|${b.artist.toLowerCase()}`, b.status]),
    );
    let changed = false;
    const next = mine.map((r) => {
      if (r.isRecommendation) return r;
      const st = byTitle.get(`${r.title.toLowerCase()}|${r.artist.toLowerCase()}`);
      if (st && st !== r.status) {
        changed = true;
        return { ...r, status: st };
      }
      return r;
    });
    if (changed) {
      this.myRequests.set(next);
      saveTracked(this.code(), next);
    }
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => void this.load(false), 5000);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

function sortByTitle(songs: PublicSong[]): PublicSong[] {
  return [...songs].sort((a, b) => a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist));
}

function storageKey(code: string): string {
  return `${STORAGE_PREFIX}${code}`;
}

function loadTracked(code: string): TrackedRequest[] {
  if (!code || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(storageKey(code));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TrackedRequest[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r.id === 'number')
      .map((r) => ({
        id: r.id,
        title: String(r.title || ''),
        artist: String(r.artist || ''),
        status: (r.status || 'pending') as RequestStatus,
        isRecommendation: !!r.isRecommendation,
      }));
  } catch {
    return [];
  }
}

function saveTracked(code: string, rows: TrackedRequest[]): void {
  if (!code || typeof localStorage === 'undefined') return;
  try {
    // Store request ids + display fields only — never lyrics.
    localStorage.setItem(
      storageKey(code),
      JSON.stringify(
        rows.map((r) => ({
          id: r.id,
          title: r.title,
          artist: r.artist,
          status: r.status,
          isRecommendation: r.isRecommendation,
        })),
      ),
    );
  } catch {
    /* ignore quota */
  }
}

function describeErr(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { error?: string } | null;
    if (body && typeof body.error === 'string') return body.error;
    if (err.status === 0) return 'Network error — check your connection.';
  }
  return 'Something went wrong. Please try again.';
}
