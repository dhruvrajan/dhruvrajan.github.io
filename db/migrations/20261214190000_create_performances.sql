-- migrate:up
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

-- migrate:down
drop view if exists recommendations;
drop table if exists request_rate_limits;
drop index if exists performances_status_idx;
drop index if exists song_requests_created_at_idx;
drop index if exists song_requests_song_id_idx;
drop index if exists song_requests_performance_status_idx;
drop index if exists song_requests_performance_id_idx;
drop table if exists song_requests;
drop table if exists performances;
