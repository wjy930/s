-- 宝冠军绘卷 · 组队码复制统计
-- 用法：Supabase Dashboard → SQL Editor → New query → 粘贴整个文件 → Run
-- 说明：每复制一次组队码，App 写一行；某支队伍被复制的次数 = 它的行数。
-- 只记队伍（team_key / rental_code）和一个匿名设备 id（用于以后算去重人数），
-- 不记任何个人信息。App 只写不读，次数在后台用下面的查询语句看。

create table if not exists team_copy_events (
  id bigint generated always as identity primary key,
  team_key text not null,
  rental_code text,
  device_id text,
  created_at timestamptz not null default now()
);

alter table team_copy_events enable row level security;

drop policy if exists "public insert" on team_copy_events;
create policy "public insert" on team_copy_events
  for insert to anon with check (true);

-- 不建读策略：App 不读这张表；查次数在 SQL Editor 里跑下面的语句（登录后台，不受 RLS 限制）。
-- 如以后要在 App 里展示“热门复制榜”，再加一条公开读策略。

-- ── 查次数的语句（建表后在 SQL Editor 里单独跑）──
-- 各队伍被复制次数（前 20）：
-- select team_key, rental_code, count(*) as copies
-- from team_copy_events
-- group by team_key, rental_code
-- order by copies desc
-- limit 20;
--
-- 最近 7 天每天的复制总数：
-- select date_trunc('day', created_at)::date as day, count(*) as copies
-- from team_copy_events
-- where created_at >= now() - interval '7 days'
-- group by day
-- order by day;
