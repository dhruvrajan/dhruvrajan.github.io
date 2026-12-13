import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SongLibraryControls } from '../../core/components/song-library-controls';
import { Song } from '../../core/models/site';
import { KnowFilter, LibraryService } from '../../core/services/library.service';
import { RepertoireService } from '../../core/services/repertoire.service';

@Component({
  selector: 'app-songs',
  imports: [RouterLink, SongLibraryControls],
  templateUrl: './songs.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SongsPage {
  private readonly repertoire = inject(RepertoireService);
  readonly library = inject(LibraryService);

  readonly filter = signal('');
  readonly knowFilter = signal<KnowFilter>('all');

  readonly groups = computed(() => {
    const base = this.repertoire.filterArtistGroups(this.filter());
    const kf = this.knowFilter();
    if (!this.library.authenticated() || kf === 'all') return base;
    return base
      .map((group) => ({
        ...group,
        songs: group.songs.filter((song) =>
          this.library.matchesKnowFilter(this.repertoire.lyricsSlug(song), kf),
        ),
      }))
      .filter((group) => group.songs.length > 0);
  });

  readonly filterStatus = computed(() =>
    this.repertoire.filterStatus(this.filter(), this.groups()),
  );

  constructor() {
    void this.library.ensureLoaded();
  }

  setup(song: Song): string {
    return this.repertoire.formatSetup(song);
  }

  href(song: Song): string | null {
    return this.repertoire.mediaLink(song);
  }

  lyricsSlug(song: Song): string {
    return this.repertoire.lyricsSlug(song);
  }

  onFilter(value: string): void {
    this.filter.set(value);
  }

  setKnowFilter(value: KnowFilter): void {
    this.knowFilter.set(value);
  }
}
