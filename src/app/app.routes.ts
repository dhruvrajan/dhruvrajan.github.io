import { Routes } from '@angular/router';
import { lyricsUrlMatcher } from './core/utils/lyrics-routes';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./pages/home/home').then((m) => m.HomePage),
    title: 'Music · Dhruv Rajan',
  },
  {
    path: 'events',
    loadComponent: () => import('./pages/events/events').then((m) => m.EventsPage),
    title: 'Past Performances · Dhruv Rajan',
  },
  {
    path: 'setlists',
    loadComponent: () => import('./pages/setlists/setlists').then((m) => m.SetlistsPage),
    title: 'Setlists & Recordings · Dhruv Rajan',
  },
  {
    path: 'perform',
    loadComponent: () => import('./pages/perform/perform').then((m) => m.PerformPage),
    title: 'Live requests · Dhruv Rajan',
  },
  {
    path: 'request/:code',
    loadComponent: () => import('./pages/request/request').then((m) => m.RequestPage),
    title: 'Request a song · Dhruv Rajan',
  },
  {
    path: 'songs',
    loadComponent: () => import('./pages/songs/songs').then((m) => m.SongsPage),
    title: 'Songs by Artist · Dhruv Rajan',
  },
  { path: 'playlists', redirectTo: 'setlists', pathMatch: 'full' },
  // One matcher so /lyrics, /lyrics/artists/…, /lyrics/song/… reuse LyricsPage
  // (keeps the in-memory unlock CryptoKey across in-app navigations).
  {
    matcher: lyricsUrlMatcher,
    loadComponent: () => import('./pages/lyrics/lyrics').then((m) => m.LyricsPage),
    title: 'Lyrics · Dhruv Rajan',
  },
  {
    path: 'fitness',
    loadComponent: () => import('./pages/fitness/fitness').then((m) => m.FitnessPage),
    title: 'Fitness · Dhruv',
  },
  {
    path: 'fitness/weeks',
    loadComponent: () => import('./pages/fitness/fitness').then((m) => m.FitnessPage),
    title: 'Weeks · Fitness',
  },
  {
    path: 'fitness/history',
    loadComponent: () => import('./pages/fitness/fitness').then((m) => m.FitnessPage),
    title: 'History · Fitness',
  },
  {
    path: 'fitness/prs',
    loadComponent: () => import('./pages/fitness/fitness').then((m) => m.FitnessPage),
    title: 'PRs · Fitness',
  },
  {
    path: 'fitness/plans',
    loadComponent: () => import('./pages/fitness/fitness').then((m) => m.FitnessPage),
    title: 'Plans · Fitness',
  },
  // Legacy static-site URL redirects (bookmarks / external links)
  { path: 'pages/events.html', redirectTo: 'events', pathMatch: 'full' },
  { path: 'pages/setlists.html', redirectTo: 'setlists', pathMatch: 'full' },
  { path: 'pages/songs_by_artist.html', redirectTo: 'songs', pathMatch: 'full' },
  { path: 'pages/lyrics.html', redirectTo: 'lyrics', pathMatch: 'full' },
  {
    path: '**',
    loadComponent: () => import('./pages/not-found/not-found').then((m) => m.NotFoundPage),
    title: 'Page not found · Dhruv Rajan',
  },
];
