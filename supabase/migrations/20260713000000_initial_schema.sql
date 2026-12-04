-- Initial schema: followers pipeline (ingest → filter → classify → research → outreach)

create table followers (
  x_id text primary key,                -- X's user id (int64 as string)
  username text not null,
  name text,
  bio text,
  profile_image_url text,
  verified boolean default false,
  verified_type text,
  followers_count integer,
  following_count integer,
  tweet_count integer,
  listed_count integer,
  account_created_at timestamptz,
  website text,
  location text,
  raw jsonb not null,                   -- full API response
  -- Phase 1 quick filter
  filter_status text not null default 'pending'
    check (filter_status in ('pending', 'passed', 'rejected')),
  filter_reason text,
  fetched_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table follower_analysis (
  id uuid primary key default gen_random_uuid(),
  follower_id text not null references followers (x_id) on delete cascade,
  category text not null,
  confidence numeric(3, 2),             -- 0.00–1.00
  summary text,
  why_they_matter text,
  why_reach_out text,
  worth_researching boolean not null default false,
  -- ranking (not just follower count)
  relevance_score numeric(5, 2),
  credibility_score numeric(5, 2),
  reachability_score numeric(5, 2),
  signal_score numeric(5, 2),           -- overall composite
  model text,                           -- which LLM produced this
  raw jsonb,                            -- full structured LLM output
  created_at timestamptz not null default now(),
  unique (follower_id)
);

create table research (
  id uuid primary key default gen_random_uuid(),
  follower_id text not null references followers (x_id) on delete cascade,
  current_company text,
  "current_role" text,   -- quoted: reserved keyword in Postgres
  investment_firm text,
  portfolio jsonb,
  personal_website text,
  linkedin_url text,
  notable_work text,
  recent_activity text,
  sources jsonb,                        -- links used to verify
  raw jsonb,
  created_at timestamptz not null default now(),
  unique (follower_id)
);

create table outreach (
  id uuid primary key default gen_random_uuid(),
  follower_id text not null references followers (x_id) on delete cascade,
  status text not null default 'none'
    check (status in ('none', 'planned', 'contacted', 'responded')),
  notes text,
  contacted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (follower_id)
);

create index followers_filter_status_idx on followers (filter_status);
create index follower_analysis_category_idx on follower_analysis (category);
create index follower_analysis_signal_score_idx on follower_analysis (signal_score desc);

-- RLS: reads allowed with the anon key (dashboard), writes only via service role
alter table followers enable row level security;
alter table follower_analysis enable row level security;
alter table research enable row level security;
alter table outreach enable row level security;

create policy "anon read followers" on followers for select using (true);
create policy "anon read follower_analysis" on follower_analysis for select using (true);
create policy "anon read research" on research for select using (true);
create policy "anon read outreach" on outreach for select using (true);
