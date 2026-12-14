-- schema for local sqlite (kept in sync with db/migrations; all lowercase).
-- do not store lyrics or passphrases here.
-- note: `dbmate dump` may rewrite keywords in uppercase; prefer this hand-maintained file.

create table if not exists schema_migrations (version varchar(128) primary key);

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

create table performances (
  id text primary key not null,
  name text not null,
  status text not null check (status in ('live', 'ended')),
  started_at text not null,
  ended_at text
);

create table song_requests (
  id integer primary key autoincrement,
  performance_id text not null,
  song_id integer,
  requested_title text,
  requested_artist text,
  requester_name text,
  note text,
  status text not null default 'pending' check (status in ('pending', 'next', 'played', 'skipped')),
  created_at text not null,
  foreign key (performance_id) references performances (id) on delete cascade,
  foreign key (song_id) references songs (id)
);

create index song_requests_performance_id_idx on song_requests (performance_id);
create index song_requests_performance_status_idx on song_requests (performance_id, status);
create index song_requests_song_id_idx on song_requests (song_id);
create index song_requests_created_at_idx on song_requests (created_at);
create index performances_status_idx on performances (status);

create table request_rate_limits (
  performance_id text not null,
  ip_hash text not null,
  window_start text not null,
  request_count integer not null default 0,
  primary key (performance_id, ip_hash, window_start),
  foreign key (performance_id) references performances (id) on delete cascade
);

create view recommendations as
select
  id,
  performance_id,
  requested_title,
  requested_artist,
  requester_name,
  note,
  status,
  created_at
from song_requests
where song_id is null;

-- dbmate schema migrations
insert into schema_migrations (version) values
  ('20261213170000'),
  ('20261214190000');
