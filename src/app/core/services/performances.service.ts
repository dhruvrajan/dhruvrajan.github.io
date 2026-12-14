import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { RequestStatus } from '../../../../shared/performance-requests';

export interface Performance {
  id: string;
  name: string;
  status: 'live' | 'ended';
  startedAt: string;
  endedAt: string | null;
  requestUrlPath: string;
}

export interface GroupedRequest {
  key: string;
  songId: number | null;
  songSlug: string | null;
  title: string;
  artist: string;
  status: RequestStatus;
  count: number;
  newestAt: string;
  requestIds: number[];
  requesters: { name: string | null; note: string | null; createdAt: string; id: number }[];
  isRecommendation: boolean;
}

export interface Recommendation {
  id: number;
  performanceId: string;
  title: string;
  artist: string;
  requesterName: string | null;
  note: string | null;
  status: RequestStatus;
  createdAt: string;
  isRecommendation: boolean;
}

export interface QueueSnapshot {
  performance: Performance;
  pending: GroupedRequest[];
  history: GroupedRequest[];
  recommendations: Recommendation[];
  pendingCount: number;
}

export interface PublicSong {
  id: number | null;
  slug: string;
  title: string;
  artist: string;
}

export interface PublicBoardItem {
  key: string;
  title: string;
  artist: string;
  status: RequestStatus;
  count: number;
  songSlug: string | null;
  isRecommendation: boolean;
}

export interface PublicPerformance {
  id: string;
  name: string;
  status: 'live' | 'ended';
  startedAt?: string;
  endedAt?: string | null;
  songs: PublicSong[];
  board: PublicBoardItem[];
}

export interface SubmitResult {
  ok: boolean;
  kind: 'catalog' | 'unknown';
  message: string;
  request: {
    id: number;
    status: RequestStatus;
    title: string;
    artist: string;
    isRecommendation: boolean;
  };
}

@Injectable({ providedIn: 'root' })
export class PerformancesService {
  private readonly http = inject(HttpClient);

  private readonly listState = signal<Performance[]>([]);
  private readonly queueState = signal<QueueSnapshot | null>(null);
  private readonly errState = signal<string | null>(null);
  private readonly busyState = signal(false);

  readonly performances = this.listState.asReadonly();
  readonly queue = this.queueState.asReadonly();
  readonly error = this.errState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly live = computed(() => this.listState().find((p) => p.status === 'live') || null);
  readonly past = computed(() => this.listState().filter((p) => p.status === 'ended'));

  async refreshList(): Promise<void> {
    this.busyState.set(true);
    try {
      const data = await firstValueFrom(
        this.http.get<{ performances: Performance[] }>('/api/performances'),
      );
      this.listState.set(data.performances || []);
      this.errState.set(null);
    } catch (err) {
      this.errState.set(this.describe(err, 'Could not load performances'));
      throw err;
    } finally {
      this.busyState.set(false);
    }
  }

  async start(name?: string): Promise<Performance> {
    try {
      const created = await firstValueFrom(
        this.http.post<Performance>('/api/performances', name ? { name } : {}),
      );
      this.errState.set(null);
      await this.refreshList();
      return created;
    } catch (err) {
      this.errState.set(this.describe(err, 'Could not start performance'));
      throw err;
    }
  }

  async end(id: string): Promise<Performance> {
    try {
      const ended = await firstValueFrom(
        this.http.post<Performance>(`/api/performances/${id}/end`, {}),
      );
      this.errState.set(null);
      await this.refreshList();
      return ended;
    } catch (err) {
      this.errState.set(this.describe(err, 'Could not end performance'));
      throw err;
    }
  }

  async refreshQueue(id: string): Promise<QueueSnapshot> {
    try {
      const data = await firstValueFrom(
        this.http.get<QueueSnapshot>(`/api/performances/${id}/requests`),
      );
      this.queueState.set(data);
      this.errState.set(null);
      return data;
    } catch (err) {
      this.errState.set(this.describe(err, 'Could not load requests'));
      throw err;
    }
  }

  async setStatus(requestId: number, status: RequestStatus): Promise<void> {
    try {
      await firstValueFrom(
        this.http.patch(`/api/requests/${requestId}`, { status }),
      );
      this.errState.set(null);
    } catch (err) {
      this.errState.set(this.describe(err, 'Could not update request'));
      throw err;
    }
  }

  async loadPublic(code: string): Promise<PublicPerformance> {
    return firstValueFrom(this.http.get<PublicPerformance>(`/api/public/performances/${code}`));
  }

  async submitRequest(
    code: string,
    body: Record<string, unknown>,
  ): Promise<SubmitResult> {
    return firstValueFrom(
      this.http.post<SubmitResult>(`/api/public/performances/${code}/requests`, body),
    );
  }

  clearError(): void {
    this.errState.set(null);
  }

  private describe(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 401) return 'Session expired — sign in again.';
      const body = err.error as { error?: string } | null;
      if (body && typeof body.error === 'string') return body.error;
    }
    return fallback;
  }
}
