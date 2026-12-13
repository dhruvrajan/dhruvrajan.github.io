import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map, startWith } from 'rxjs/operators';
import { LibraryService } from './core/services/library.service';

const NARROW_PATHS = new Set(['/events', '/setlists', '/songs', '/playlists']);

function isNarrowPath(path: string): boolean {
  if (NARROW_PATHS.has(path)) return true;
  return path === '/lyrics' || path.startsWith('/lyrics/');
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly router = inject(Router);
  readonly library = inject(LibraryService);

  readonly year = new Date().getFullYear();

  readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects.split('?')[0].split('#')[0]),
      startWith(this.router.url.split('?')[0].split('#')[0]),
    ),
    { initialValue: '/' },
  );

  readonly narrow = computed(() => isNarrowPath(this.url() || '/'));

  readonly lyricsActive = computed(() => {
    const path = this.url() || '/';
    return path === '/lyrics' || path.startsWith('/lyrics/');
  });

  readonly playlistsActive = computed(() => (this.url() || '/') === '/playlists');
}

