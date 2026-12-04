// 049 퇴사 차단 점검 (PGlite) — node tests/test_049.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'fs';
const db = new PGlite({ extensions: { pgcrypto } }); const q = (s, p) => db.query(s, p);
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated; grant usage on schema public to anon, authenticated;
create schema extensions; create schema cron; create table cron.job (jobname text);
create function cron.schedule(a text, b text, c text) returns int language sql as $$ insert into cron.job values (a); select 1 $$;
create function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname = a; select true $$;
create schema storage; create table storage.buckets (id text primary key, name text, public boolean); create table storage.objects (bucket_id text, name text); alter table storage.objects enable row level security;`);
for (const f of ['001_schema.sql', '002_awards.sql', '003_seed.sql', '004_public_api.sql', '011_requested_grade.sql', '015_no_team_staff.sql']) await db.exec(fs.readFileSync('db/' + f, 'utf8'));
await db.exec(`create table public.daily_plans (member_id uuid, day date); alter table public.daily_plans enable row level security;
create table public.leads (id uuid primary key default gen_random_uuid(), member_id uuid, name text); alter table public.leads enable row level security; grant select on public.leads to authenticated;
create table public.lead_logs (id uuid primary key default gen_random_uuid(), member_id uuid); alter table public.lead_logs enable row level security;`);
await db.exec(fs.readFileSync('db/030_notices_happycall.sql', 'utf8').split('-- 아침 영업방향')[0]);
await db.exec(fs.readFileSync('db/043_secretary.sql', 'utf8'));
await db.exec(fs.readFileSync('db/044_chongmu.sql', 'utf8'));
await db.exec(fs.readFileSync('db/048_ack.sql', 'utf8'));
await db.exec(`alter table auth.users add column banned_until timestamptz; create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid); create table auth.refresh_tokens (id serial, user_id varchar(255), session_id uuid);
create table public.push_subs (id serial, member_id uuid); alter table public.push_subs enable row level security; grant select on public.push_subs to authenticated; create policy ps on public.push_subs for select to authenticated using (member_id = auth.uid());`);
await db.exec(fs.readFileSync('db/049_leave_block.sql', 'utf8'));
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const U = { owner: id(1), sm3: id(2), ops: id(3), fc: id(4), fc4: id(5), sec: id(6) };
for (const v of Object.values(U)) await q('insert into auth.users values ($1)', [v]);
const T = Object.fromEntries((await q('select name,id from teams')).rows.map(r => [r.name, r.id]));
await q(`insert into profiles(id,name,grade,is_owner,can_sync,team_id,active,emp_no) values ($1,'서정원','SM',true,true,$2,true,'19110010')`, [U.owner, T['3팀']]);
await q(`insert into profiles(id,name,grade,team_id,active,emp_no) values ($1,'김SM','SM',$2,true,'20000001'),($3,'이FC','FC',$2,true,'26110107'),($4,'박FC','FC',$5,true,'25120085')`, [U.sm3, T['3팀'], U.fc, U.fc4, T['4팀']]);
await q(`insert into profiles(id,name,grade,can_sync,active) values ($1,'정총무','스태프',true,true)`, [U.ops]);
await q(`insert into profiles(id,name,grade,is_secretary,active) values ($1,'권비서','스태프',true,true)`, [U.sec]);
async function as(user, fn){ await db.exec(`select set_config('request.jwt.uid','${user}',false)`); await db.exec('set role authenticated'); try { return await fn(); } finally { await db.exec('reset role'); } }
const r = []; let bad = 0; const t = async (l, fn, want) => { let out; try { out = String(await fn()); } catch (e) { out = 'ERR ' + e.message.slice(0, 60); } const ok = want === undefined || (want instanceof RegExp ? want.test(out) : out === want); if (!ok) bad++; r.push((ok ? 'ok   ' : 'FAIL ') + l + ': ' + out); };



await q(`insert into auth.sessions(user_id) values ($1),($2)`, [U.fc, U.fc4]); await q(`insert into auth.refresh_tokens(user_id) values ($1),($2)`, [U.fc, U.fc4]); await q(`insert into push_subs(member_id) values ($1),($2)`, [U.fc, U.fc4]);
await t('퇴사 전 FC 공지 읽기', () => as(U.fc, async () => { await db.exec('reset role'); await q(`insert into notices(kind,title) values ('notice','공지')`); await db.exec('set role authenticated'); return (await q('select count(*) n from notices')).rows[0].n; }), '1');
await t('SM이 팀원 퇴사 처리', () => as(U.sm3, async () => { await q(`update profiles set active=false, left_at=current_date where id=$1`, [U.fc]); return 'ok'; }), 'ok');
await t('로그인 막힘(banned)', async () => (await q('select banned_until > now() + interval \'50 years\' b from auth.users where id=$1', [U.fc])).rows[0].b, 'true');
await t('세션·토큰 삭제', async () => (await q('select (select count(*) from auth.sessions where user_id=$1) + (select count(*) from auth.refresh_tokens where user_id=$1::text) n', [U.fc])).rows[0].n, '0');
await t('알림 구독 삭제', async () => (await q('select count(*) n from push_subs where member_id=$1', [U.fc])).rows[0].n, '0');
await t('다른 사람 세션은 그대로', async () => (await q('select count(*) n from auth.sessions where user_id=$1', [U.fc4])).rows[0].n, '1');
await t('남은 토큰으로 공지 못 읽음', () => as(U.fc, async () => (await q('select count(*) n from notices')).rows[0].n), '0');
await t('남은 토큰으로 본인 프로필만', () => as(U.fc, async () => (await q('select count(*) n from profiles')).rows[0].n), '1');
await t('남은 토큰으로 쓰기 막힘', () => as(U.fc, () => q(`update profiles set phone='x' where id=$1`, [U.fc]).then(r => String(r.affectedRows))), /ERR|^0$/);
await t('다른 FC는 그대로 읽음', () => as(U.fc4, async () => (await q('select count(*) n from notices')).rows[0].n), '1');
await t('복직(다시 승인) → 로그인 풀림', () => as(U.sm3, async () => { await q(`update profiles set active=true, left_at=null where id=$1`, [U.fc]); await db.exec('reset role'); return (await q('select banned_until from auth.users where id=$1', [U.fc])).rows[0].banned_until; }), 'null');
await t('복직 뒤 공지 읽기', () => as(U.fc, async () => (await q('select count(*) n from notices')).rows[0].n), '1');
console.log(r.join('\n')); console.log(bad ? `\n${bad} FAIL` : '\nall ok'); process.exit(bad ? 1 : 0);
