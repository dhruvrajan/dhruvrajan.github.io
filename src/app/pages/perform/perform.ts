import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { renderSVG } from 'uqr';
import { LibraryService } from '../../core/services/library.service';
import {
  GroupedRequest,
  PerformancesService,
  Recommendation,
} from '../../core/services/performances.service';
import type { RequestStatus } from '../../../../shared/performance-requests';

@Component({
  selector: 'app-perform',
  imports: [RouterLink, FormsModule],
  templateUrl: './perform.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PerformPage {
  readonly library = inject(LibraryService);
  readonly performances = inject(PerformancesService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly sanitizer = inject(DomSanitizer);

  readonly newName = signal('');
  readonly historyOpen = signal(false);
  readonly seenKeys = signal(new Set<string>());
  readonly newArrivalKeys = signal(new Set<string>());
  readonly qrHtml = signal<SafeHtml | null>(null);
  readonly copyNotice = signal<string | null>(null);

  readonly live = this.performances.live;
  readonly past = this.performances.past;
  readonly queue = this.performances.queue;

  readonly publicUrl = computed(() => {
    const live = this.live();
    if (!live || typeof location === 'undefined') return '';
    return `${location.origin}${live.requestUrlPath}`;
  });

  readonly pendingCards = computed(() => this.queue()?.pending || []);
  readonly historyCards = computed(() => this.queue()?.history || []);
  readonly recommendations = computed(() => this.queue()?.recommendations || []);
  readonly pendingCount = computed(() => this.queue()?.pendingCount || 0);
  readonly newCount = computed(() => this.newArrivalKeys().size);

  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    void this.bootstrap();
    this.destroyRef.onDestroy(() => this.stopPolling());
  }

  async bootstrap(): Promise<void> {
    await this.library.ensureLoaded();
    if (!this.library.authenticated()) return;
    try {
      await this.performances.refreshList();
      const live = this.live();
      if (live) {
        await this.openQueue(live.id);
      }
    } catch {
      /* error signal */
    }
  }

  async start(): Promise<void> {
    const name = this.newName().trim();
    try {
      const created = await this.performances.start(name || undefined);
      this.newName.set('');
      this.seenKeys.set(new Set());
      this.newArrivalKeys.set(new Set());
      await this.openQueue(created.id);
    } catch {
      /* error signal */
    }
  }

  async endLive(): Promise<void> {
    const live = this.live();
    if (!live) return;
    if (!confirm(`End performance “${live.name}”?`)) return;
    try {
      await this.performances.end(live.id);
      this.stopPolling();
      this.qrHtml.set(null);
    } catch {
      /* error signal */
    }
  }

  async openQueue(id: string): Promise<void> {
    await this.refreshQueue(id, true);
    this.buildQr();
    this.startPolling(id);
  }

  async setStatus(card: GroupedRequest | Recommendation, status: RequestStatus): Promise<void> {
    const id = 'requestIds' in card ? card.requestIds[0] : (card as Recommendation).id;
    if (!id) return;
    try {
      await this.performances.setStatus(id, status);
      const live = this.live();
      if (live) await this.refreshQueue(live.id, false);
    } catch {
      /* error signal */
    }
  }

  relativeTime(iso: string): string {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (sec < 60) return `${sec}s ago`;
    const min = Math.round(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.round(min / 60);
    return `${hr}h ago`;
  }

  dateLabel(iso: string): string {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  requesterLine(card: GroupedRequest): string {
    const names = card.requesters.map((r) => r.name).filter((n): n is string => !!n);
    const unique = [...new Set(names)];
    if (!unique.length) return '';
    if (unique.length <= 3) return unique.join(', ');
    return `${unique.slice(0, 2).join(', ')} +${unique.length - 2}`;
  }

  notes(card: GroupedRequest): string[] {
    return card.requesters
      .map((r) => r.note)
      .filter((n): n is string => !!n)
      .slice(0, 4);
  }

  isNew(card: GroupedRequest): boolean {
    return this.newArrivalKeys().has(card.key);
  }

  async copyLink(): Promise<void> {
    const url = this.publicUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.copyNotice.set('Link copied');
      setTimeout(() => this.copyNotice.set(null), 2000);
    } catch {
      this.copyNotice.set(url);
    }
  }

  private async refreshQueue(id: string, initial: boolean): Promise<void> {
    try {
      const snap = await this.performances.refreshQueue(id);
      const keys = new Set(snap.pending.map((p) => p.key));
      if (initial) {
        this.seenKeys.set(keys);
        this.newArrivalKeys.set(new Set());
      } else {
        const seen = this.seenKeys();
        const arrivals = new Set<string>();
        for (const k of keys) {
          if (!seen.has(k)) arrivals.add(k);
        }
        this.newArrivalKeys.set(arrivals);
        this.seenKeys.set(new Set([...seen, ...keys]));
      }
    } catch {
      /* error signal */
    }
  }

  private startPolling(id: string): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      void this.refreshQueue(id, false);
    }, 5000);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private buildQr(): void {
    const url = this.publicUrl();
    if (!url) {
      this.qrHtml.set(null);
      return;
    }
    try {
      const svg = renderSVG(url, { ecc: 'M', border: 1 });
      this.qrHtml.set(this.sanitizer.bypassSecurityTrustHtml(svg));
    } catch {
      this.qrHtml.set(null);
    }
  }
}
