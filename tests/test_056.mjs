// 055 교육생·FC 전환 점검 (PGlite) — node tests/test_050.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'fs';
const db = new PGlite({ extensions: { pgcrypto } }); const q = (s, p) => db.query(s, p);
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth; create table auth.users (id uuid primary key, email text, updated_at timestamptz); create table auth.identities (user_id uuid, provider text, identity_data jsonb, updated_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated; grant usage on schema public to anon, authenticated;
create schema extensions; create schema cron; create table cron.job (jobname text);
create function cron.schedule(a text, b text, c text) returns int language sql as $$ insert into cron.job values (a); select 1 $$;
create function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname = a; select true $$;`);
for (const f of ['001_schema.sql', '002_awards.sql', '003_seed.sql', '004_public_api.sql', '011_requested_grade.sql', '015_no_team_staff.sql']) await db.exec(fs.readFileSync('db/' + f, 'utf8'));
await db.exec(`alter table public.profiles add column if not exists meritz_no text;
create table public.daily_plans (member_id uuid, day date); alter table public.daily_plans enable row level security;
create table public.leads (id uuid primary key default gen_random_uuid(), member_id uuid, name text); alter table public.leads enable row level security; grant select on public.leads to authenticated;
create table public.lead_logs (id uuid primary key default gen_random_uuid(), member_id uuid); alter table public.lead_logs enable row level security;
create table public.feedback (id uuid primary key default gen_random_uuid(), member_id uuid not null default auth.uid(), body text not null);
alter table public.feedback enable row level security; grant select, insert on public.feedback to authenticated;
create policy fb_ins on public.feedback for insert to authenticated with check (member_id = auth.uid());`);
for (const f of ['005_week2.sql', '007_3w_public.sql', '016_push_rank.sql', '019_3w_mon_sun.sql']) { try { await db.exec(fs.readFileSync('db/' + f, 'utf8')); } catch (e) { console.log('skip', f, e.message.slice(0, 80)); } }
await db.exec(`alter table profiles drop constraint if exists profiles_grade_check`);
await db.exec(fs.readFileSync('db/056_trainee_no_rank.sql', 'utf8'));
await db.exec(fs.readFileSync('db/056_trainee_no_rank.sql', 'utf8'));   // 두 번 돌려도 됨
let bad = 0;
for (const f of ['perf', 'rank_board', 'three_w_board']) { const r = await q(`select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app' and p.proname=$1`, [f]); const ok = r.rows.length && r.rows[0].d.includes("'교육생'"); if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + f); }
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const T = (await q('select id from teams limit 1')).rows[0].id;
await q(`insert into auth.users(id) values ($1),($2)`, [id(1), id(2)]);
await q(`insert into profiles(id,name,grade,team_id,active,emp_no) values ($1,'김FC','FC',$3,true,'1001'),($2,'정교육','교육생',$3,true,'0101')`, [id(1), id(2), T]);
const rb = (await q(`select app.rank_board('2026-12-01','2026-12-31') x`)).rows[0].x;
const names = rb.fc.map(x => x.name).join(','); const ok = names === '김FC'; if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + 'rank_board 사람: ' + names);
console.log(bad ? `${bad}개 실패` : '모두 통과'); process.exit(bad ? 1 : 0);
