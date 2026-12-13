-- migrate:up
create table songs (
  id integer primary key autoincrement,
  slug text not null unique,
  title text,
  artist text,
  dont_know_yet integer not null default 0 check (dont_know_yet in (0, 1)),
  created_at text not null,
  updated_at text not null
);

create table setlists (
  id text primary key not null,
  name text not null,
  description text not null default '',
  sort_order integer not null default 0,
  created_at text not null,
  updated_at text not null
);

create table setlist_songs (
  setlist_id text not null,
  song_id integer not null,
  sort_order integer not null default 0,
  primary key (setlist_id, song_id),
  foreign key (setlist_id) references setlists (id) on delete cascade,
  foreign key (song_id) references songs (id) on delete cascade
);

create index setlist_songs_song_id_idx on setlist_songs (song_id);

-- migrate:down
drop index if exists setlist_songs_song_id_idx;
drop table if exists setlist_songs;
drop table if exists setlists;
drop table if exists songs;
