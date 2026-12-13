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
        <details class="lib-setlists" [open]="menuOpen()" (toggle)="onMenuToggle($event)">
          <summary class="lib-chip lib-chip--menu">Setlists</summary>
          <div class="lib-setlists__panel">
            @if (library.setlists().length === 0) {
              <p class="lib-setlists__empty">No custom setlists yet. Create one under Setlists.</p>
            } @else {
              <ul class="lib-setlists__list">
                @for (setlist of library.setlists(); track setlist.id) {
                  <li>
                    <label class="lib-setlists__item">
                      <input
                        type="checkbox"
                        [checked]="setlist.songs.some((s) => s.slug === slug())"
                        (change)="onSetlistToggle(setlist.id, $any($event.target).checked)"
                      />
                      <span>{{ setlist.name }}</span>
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

  async onSetlistToggle(setlistId: string, checked: boolean): Promise<void> {
    try {
      if (checked) await this.library.addToSetlist(setlistId, this.slug());
      else await this.library.removeFromSetlist(setlistId, this.slug());
    } catch {
      /* error surfaced via library.mutationError */
    }
  }
}
