-- migrate:up
create table fitness_exercises (
  id integer primary key autoincrement,
  name text not null,
  name_key text not null unique,
  created_at text not null
);

create table fitness_plans (
  id text primary key not null,
  name text not null,
  notes text not null default '',
  raw_text text not null default '',
  items_json text not null default '[]',
  created_at text not null,
  updated_at text not null
);

create table fitness_workouts (
  id text primary key not null,
  performed_at text not null,
  title text not null default '',
  notes text not null default '',
  raw_text text not null default '',
  workout_type text not null default 'mixed' check (
    workout_type in ('strength', 'bodyweight', 'crossfit', 'cardio', 'mixed')
  ),
  plan_id text,
  created_at text not null,
  updated_at text not null,
  foreign key (plan_id) references fitness_plans (id) on delete set null
);

create index fitness_workouts_performed_at_idx on fitness_workouts (performed_at desc);
create index fitness_workouts_plan_id_idx on fitness_workouts (plan_id);

create table fitness_sets (
  id integer primary key autoincrement,
  workout_id text not null,
  exercise_id integer not null,
  sort_order integer not null default 0,
  set_kind text not null default 'strength' check (
    set_kind in ('strength', 'bodyweight', 'cardio', 'amrap', 'for_time', 'other')
  ),
  reps integer,
  weight real,
  weight_unit text check (weight_unit in ('lb', 'kg') or weight_unit is null),
  distance real,
  distance_unit text check (
    distance_unit in ('mi', 'km', 'm') or distance_unit is null
  ),
  duration_sec integer,
  rpe real,
  notes text not null default '',
  created_at text not null,
  foreign key (workout_id) references fitness_workouts (id) on delete cascade,
  foreign key (exercise_id) references fitness_exercises (id)
);

create index fitness_sets_workout_id_idx on fitness_sets (workout_id);
create index fitness_sets_exercise_id_idx on fitness_sets (exercise_id);

create table fitness_prs (
  id integer primary key autoincrement,
  exercise_id integer not null,
  workout_id text not null,
  set_id integer,
  pr_kind text not null check (
    pr_kind in ('weight_reps', 'max_weight', 'max_reps', 'time', 'distance')
  ),
  reps integer,
  weight real,
  weight_unit text check (weight_unit in ('lb', 'kg') or weight_unit is null),
  weight_lb real,
  distance real,
  distance_unit text check (
    distance_unit in ('mi', 'km', 'm') or distance_unit is null
  ),
  distance_m real,
  duration_sec integer,
  achieved_at text not null,
  created_at text not null,
  foreign key (exercise_id) references fitness_exercises (id),
  foreign key (workout_id) references fitness_workouts (id) on delete cascade,
  foreign key (set_id) references fitness_sets (id) on delete set null
);

create index fitness_prs_exercise_id_idx on fitness_prs (exercise_id);
create index fitness_prs_achieved_at_idx on fitness_prs (achieved_at desc);
create index fitness_prs_exercise_kind_idx on fitness_prs (exercise_id, pr_kind);

-- migrate:down
drop index if exists fitness_prs_exercise_kind_idx;
drop index if exists fitness_prs_achieved_at_idx;
drop index if exists fitness_prs_exercise_id_idx;
drop table if exists fitness_prs;
drop index if exists fitness_sets_exercise_id_idx;
drop index if exists fitness_sets_workout_id_idx;
drop table if exists fitness_sets;
drop index if exists fitness_workouts_plan_id_idx;
drop index if exists fitness_workouts_performed_at_idx;
drop table if exists fitness_workouts;
drop table if exists fitness_plans;
drop table if exists fitness_exercises;
