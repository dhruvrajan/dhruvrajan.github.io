-- migrate:up
create table playlists (
  id text primary key not null,
  name text not null,
  description text not null default '',
  sort_order integer not null default 0,
  created_at text not null,
  updated_at text not null
);

create table playlist_songs (
  playlist_id text not null,
  song_slug text not null,
  sort_order integer not null default 0,
  primary key (playlist_id, song_slug),
  foreign key (playlist_id) references playlists (id) on delete cascade
);

create index playlist_songs_slug_idx on playlist_songs (song_slug);

create table song_status (
  song_slug text primary key not null,
  dont_know_yet integer not null default 0 check (dont_know_yet in (0, 1))
);

-- migrate:down
drop index if exists playlist_songs_slug_idx;
drop table if exists playlist_songs;
drop table if exists song_status;
drop table if exists playlists;
