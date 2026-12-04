-- 宝冠军绘卷 Supabase 建表 SQL（项目 exsrzmuadx，新加坡区）
-- 用法：Supabase 控制台左侧 SQL Editor → New query → 粘贴全部 → Run。
-- 可重复执行（建表用 if not exists，策略先删后建）。
-- 注意：只需要 anon public key，永远不要把 service_role key 发给任何人。

-- ============ 1. 玩家上传的队伍 ============
create table if not exists public.user_teams (
  id text primary key,
  title text not null,
  format text not null check (format in ('double','single')),
  source text not null default 'user',
  rank int,
  win_rate numeric,
  battles int,
  players int,
  rental_code text,
  regulation text,
  members jsonb not null,
  updated_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.user_teams enable row level security;
drop policy if exists "public read" on public.user_teams;
create policy "public read" on public.user_teams for select using (true);
drop policy if exists "anon insert" on public.user_teams;
create policy "anon insert" on public.user_teams for insert with check (true);

-- ============ 2. 留言板 ============
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  nickname text,
  type text not null default '反馈问题' check (type in ('反馈问题','提建议','提供收款码','其他')),
  content text not null check (char_length(content) <= 1000),
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
drop policy if exists "public read" on public.feedback;
create policy "public read" on public.feedback for select using (true);
drop policy if exists "anon insert" on public.feedback;
create policy "anon insert" on public.feedback for insert with check (true);

-- ============ 3. 留言点赞（每人每条一次；点赞数 = 行数，客户端不直接改计数） ============
create table if not exists public.feedback_likes (
  id bigint generated always as identity primary key,
  message_id uuid not null references public.feedback(id) on delete cascade,
  voter text not null,
  created_at timestamptz not null default now(),
  unique (message_id, voter)
);
create index if not exists feedback_likes_message_id_idx on public.feedback_likes (message_id);
alter table public.feedback_likes enable row level security;
drop policy if exists "public read" on public.feedback_likes;
create policy "public read" on public.feedback_likes for select using (true);
drop policy if exists "anon insert" on public.feedback_likes;
create policy "anon insert" on public.feedback_likes for insert with check (true);
-- 注意：不给 update/delete 策略，任何人改不了别人的赞。
