import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { CatalogService } from '../../core/services/catalog.service';
import { LibraryService, Playlist } from '../../core/services/library.service';
import { RepertoireService } from '../../core/services/repertoire.service';
import { Song } from '../../core/models/site';

@Component({
  selector: 'app-playlists',
  imports: [RouterLink, FormsModule],
  templateUrl: './playlists.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaylistsPage {
  readonly library = inject(LibraryService);
  private readonly catalog = inject(CatalogService);
  private readonly repertoire = inject(RepertoireService);

  readonly newName = signal('');
  readonly editingId = signal<string | null>(null);
  readonly editName = signal('');
  readonly selectedId = signal<string | null>(null);

  readonly selected = computed(() => {
    const id = this.selectedId();
    if (!id) return null;
    return this.library.playlists().find((p) => p.id === id) || null;
  });

  constructor() {
    void this.library.ensureLoaded();
  }

  songForSlug(slug: string): Song | undefined {
    return this.catalog.songs().find((s) => this.repertoire.lyricsSlug(s) === slug);
  }

  lyricsHref(slug: string): string {
    return `/lyrics/song/${slug}`;
  }

  select(id: string): void {
    this.selectedId.set(id);
    this.editingId.set(null);
  }

  async create(): Promise<void> {
    const name = this.newName().trim();
    if (!name) return;
    try {
      const created = await this.library.createPlaylist(name);
      this.newName.set('');
      this.selectedId.set(created.id);
    } catch {
      /* mutationError */
    }
  }

  startRename(pl: Playlist): void {
    this.editingId.set(pl.id);
    this.editName.set(pl.name);
  }

  async saveRename(pl: Playlist): Promise<void> {
    const name = this.editName().trim();
    if (!name) return;
    try {
      await this.library.renamePlaylist(pl.id, name);
      this.editingId.set(null);
    } catch {
      /* mutationError */
    }
  }

  cancelRename(): void {
    this.editingId.set(null);
  }

  async remove(pl: Playlist): Promise<void> {
    if (!confirm(`Delete playlist “${pl.name}”?`)) return;
    try {
      await this.library.deletePlaylist(pl.id);
      if (this.selectedId() === pl.id) this.selectedId.set(null);
    } catch {
      /* mutationError */
    }
  }

  async removeSong(pl: Playlist, slug: string): Promise<void> {
    try {
      await this.library.removeFromPlaylist(pl.id, slug);
    } catch {
      /* mutationError */
    }
  }

  async moveSong(pl: Playlist, slug: string, delta: number): Promise<void> {
    const slugs = [...pl.songSlugs];
    const i = slugs.indexOf(slug);
    if (i < 0) return;
    const j = i + delta;
    if (j < 0 || j >= slugs.length) return;
    const tmp = slugs[i]!;
    slugs[i] = slugs[j]!;
    slugs[j] = tmp;
    try {
      await this.library.setPlaylistSongs(pl.id, slugs);
    } catch {
      /* mutationError */
    }
  }
}
