import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Song } from '../../core/models/site';
import { CustomSetlist, LibraryService } from '../../core/services/library.service';
import { RepertoireService, ResolvedSetlist } from '../../core/services/repertoire.service';
import { downloadSetlistPdf } from '../../core/utils/setlist-pdf';

@Component({
  selector: 'app-setlists',
  imports: [RouterLink, FormsModule],
  templateUrl: './setlists.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SetlistsPage {
  readonly library = inject(LibraryService);
  private readonly repertoire = inject(RepertoireService);

  readonly resolved = this.repertoire.resolveSetlists();
  readonly newName = signal('');
  readonly editingId = signal<string | null>(null);
  readonly editName = signal('');
  readonly pdfNotice = signal<string | null>(null);

  constructor() {
    void this.library.ensureLoaded();
  }

  songForSlug(slug: string): Song | undefined {
    return this.repertoire.findSongBySlug(slug);
  }

  lyricsHref(slug: string): string {
    return `/lyrics/song/${slug}`;
  }

  setup(song: Song | undefined): string {
    return this.repertoire.formatSetup(song);
  }

  async create(): Promise<void> {
    const name = this.newName().trim();
    if (!name) return;
    try {
      await this.library.createSetlist(name);
      this.newName.set('');
    } catch {
      /* mutationError */
    }
  }

  startRename(setlist: CustomSetlist): void {
    this.editingId.set(setlist.id);
    this.editName.set(setlist.name);
  }

  async saveRename(setlist: CustomSetlist): Promise<void> {
    const name = this.editName().trim();
    if (!name) return;
    try {
      await this.library.renameSetlist(setlist.id, name);
      this.editingId.set(null);
    } catch {
      /* mutationError */
    }
  }

  cancelRename(): void {
    this.editingId.set(null);
  }

  async remove(setlist: CustomSetlist): Promise<void> {
    if (!confirm(`Delete setlist “${setlist.name}”?`)) return;
    try {
      await this.library.deleteSetlist(setlist.id);
    } catch {
      /* mutationError */
    }
  }

  async removeSong(setlist: CustomSetlist, slug: string): Promise<void> {
    try {
      await this.library.removeFromSetlist(setlist.id, slug);
    } catch {
      /* mutationError */
    }
  }

  async moveSong(setlist: CustomSetlist, slug: string, delta: number): Promise<void> {
    const slugs = this.library.slugsOf(setlist);
    const i = slugs.indexOf(slug);
    if (i < 0) return;
    const j = i + delta;
    if (j < 0 || j >= slugs.length) return;
    const tmp = slugs[i]!;
    slugs[i] = slugs[j]!;
    slugs[j] = tmp;
    try {
      await this.library.setSetlistSongs(setlist.id, slugs);
    } catch {
      /* mutationError */
    }
  }

  async downloadCustom(setlist: CustomSetlist): Promise<void> {
    this.pdfNotice.set(null);
    try {
      const result = await downloadSetlistPdf({
        title: setlist.name,
        description: setlist.description,
        songs: setlist.songs.map((ref) => {
          const song = this.songForSlug(ref.slug);
          return {
            title: song?.title || ref.slug,
            artist: song?.artist,
            setup: this.setup(song),
          };
        }),
      });
      this.pdfNotice.set('Saved ' + result.filename);
    } catch {
      this.pdfNotice.set('Could not build PDF.');
    }
  }

  async downloadStatic(setlist: ResolvedSetlist): Promise<void> {
    this.pdfNotice.set(null);
    try {
      const result = await downloadSetlistPdf({
        title: setlist.name,
        description: setlist.instruments?.length ? setlist.instruments.join(', ') : '',
        songs: setlist.songs.map((entry) => ({
          title: entry.title,
          artist: entry.song?.artist,
          setup: this.setup(entry.song),
        })),
      });
      this.pdfNotice.set('Saved ' + result.filename);
    } catch {
      this.pdfNotice.set('Could not build PDF.');
    }
  }
}
