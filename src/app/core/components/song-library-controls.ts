import { ChangeDetectionStrategy, Component, input, inject, signal } from '@angular/core';
import { LibraryService } from '../services/library.service';

@Component({
  selector: 'app-song-library-controls',
  template: `
    @if (library.authenticated()) {
      <div class="lib-controls" (click)="$event.stopPropagation()">
        <button
          type="button"
          class="lib-chip"
          [class.lib-chip--on]="library.isDontKnowYet(slug())"
          [attr.aria-pressed]="library.isDontKnowYet(slug())"
          [attr.aria-label]="
            library.isDontKnowYet(slug())
              ? 'Clear don’t know yet'
              : 'Mark don’t know yet'
          "
          (click)="onToggleKnow()"
        >
          Don't know yet
        </button>
        <details class="lib-playlists" [open]="menuOpen()" (toggle)="onMenuToggle($event)">
          <summary class="lib-chip lib-chip--menu">Playlists</summary>
          <div class="lib-playlists__panel">
            @if (library.playlists().length === 0) {
              <p class="lib-playlists__empty">No playlists yet. Create one under Playlists.</p>
            } @else {
              <ul class="lib-playlists__list">
                @for (pl of library.playlists(); track pl.id) {
                  <li>
                    <label class="lib-playlists__item">
                      <input
                        type="checkbox"
                        [checked]="pl.songSlugs.includes(slug())"
                        (change)="onPlaylistToggle(pl.id, $any($event.target).checked)"
                      />
                      <span>{{ pl.name }}</span>
                    </label>
                  </li>
                }
              </ul>
            }
          </div>
        </details>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SongLibraryControls {
  readonly library = inject(LibraryService);
  readonly slug = input.required<string>();

  readonly menuOpen = signal(false);

  async onToggleKnow(): Promise<void> {
    try {
      await this.library.toggleDontKnowYet(this.slug());
    } catch {
      /* error surfaced via library.mutationError */
    }
  }

  onMenuToggle(event: Event): void {
    const el = event.target as HTMLDetailsElement;
    this.menuOpen.set(el.open);
  }

  async onPlaylistToggle(playlistId: string, checked: boolean): Promise<void> {
    try {
      if (checked) await this.library.addToPlaylist(playlistId, this.slug());
      else await this.library.removeFromPlaylist(playlistId, this.slug());
    } catch {
      /* error surfaced via library.mutationError */
    }
  }
}
