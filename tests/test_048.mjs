// 048 보안 강화 점검 (PGlite) — node tests/test_048.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'fs';
const db = new PGlite({ extensions: { pgcrypto } }); const q = (s, p) => db.query(s, p);
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth; create table auth.users (id uuid primary key, email text);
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
await db.exec(fs.readFileSync('db/043_secretary.sql', 'utf8'));
await db.exec(fs.readFileSync('db/045_sec_request_fields.sql', 'utf8'));
await db.exec(fs.readFileSync('db/046_sec_request_log.sql', 'utf8'));
await db.exec(fs.readFileSync('db/047_cred_extra.sql', 'utf8'));
await db.exec(fs.readFileSync('db/048_security_hardening.sql', 'utf8'));
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const U = { owner: id(1), sm3: id(2), sec: id(3), fc: id(4), x: id(7), y: id(8) };
for (const [k, v] of Object.entries(U)) await q('insert into auth.users values ($1, $2)', [v, k === 'x' ? '26119999@powerfc.app' : k === 'y' ? '26118888@powerfc.app' : null]);
const T = Object.fromEntries((await q('select name,id from teams')).rows.map(r => [r.name, r.id]));
await q(`insert into profiles(id,name,grade,is_owner,can_sync,team_id,active,emp_no,approved_at) values ($1,'서정원','SM',true,true,$2,true,'19110010',now())`, [U.owner, T['3팀']]);
await q(`insert into profiles(id,name,grade,team_id,active,emp_no,approved_at,meritz_no) values ($1,'김SM','SM',$2,true,'20000001',now(),null),($3,'이FC','FC',$2,true,'26110107',now(),'111111111')`, [U.sm3, T['3팀'], U.fc]);
await q(`insert into profiles(id,name,grade,is_secretary,active,approved_at) values ($1,'권비서','스태프',true,true,now())`, [U.sec]);
async function as(user, fn){ await db.exec(`select set_config('request.jwt.uid','${user}',false)`); await db.exec('set role authenticated'); try { return await fn(); } finally { await db.exec('reset role'); await db.exec(`select set_config('request.jwt.uid','',false)`); } }
const r = []; let bad = 0; const t = async (l, fn, want) => { let out; try { out = String(await fn()); } catch (e) { out = 'ERR ' + e.message.slice(0, 70); } const ok = want === undefined || (want instanceof RegExp ? want.test(out) : out === want); if (!ok) bad++; r.push(`${ok ? 'ok ' : 'BAD'}  ${l}: ${out}`); };
const alerts = async (k) => (await q('select count(*) n from security_alerts where kind=$1', [k])).rows[0].n;

// 1) 신청 직급 바꿔 끼우기
await t('가입 신청 (FC)', () => as(U.x, async () => { await q(`insert into profiles(id,name,emp_no,team_id,requested_grade) values ($1,'신입','남의사번',$2,'FC')`, [U.x, T['3팀']]); return 'ok'; }), 'ok');
await t('사번은 로그인 아이디로 맞춰짐', async () => (await q('select emp_no from profiles where id=$1', [U.x])).rows[0].emp_no, '26119999');
await t('승인 전 신청 직급 비서로 바꾸기 막힘', () => as(U.x, () => q(`update profiles set requested_grade='비서' where id=$1`, [U.x]).then(() => 'ok')), /ERR/);
await t('운영자 승인 → FC 그대로', () => as(U.owner, async () => { await q('update profiles set active=true where id=$1', [U.x]); return (await q('select grade, is_secretary from profiles where id=$1', [U.x])).rows.map(x => x.grade + '/' + x.is_secretary)[0]; }), 'FC/false');

// 2) 메리츠 사번 겹침
await t('가입 때 남의 메리츠 사번 막힘', () => as(U.y, () => q(`insert into profiles(id,name,team_id,meritz_no) values ($1,'또신입',$2,'111111111')`, [U.y, T['3팀']]).then(() => 'ok')), /ERR/);
await t('내 정보에서 남의 메리츠 사번 막힘', () => as(U.x, () => q(`update profiles set meritz_no='111111111' where id=$1`, [U.x]).then(() => 'ok')), /ERR/);
await t('내 메리츠 사번 처음 넣기는 됨', () => as(U.x, () => q(`update profiles set meritz_no='222222222' where id=$1`, [U.x]).then(() => 'ok')), 'ok');
await t('바꾸면 운영자 알림', () => as(U.x, () => q(`update profiles set meritz_no='333333333' where id=$1`, [U.x])).then(() => alerts('meritz_change')), '1');

// 3) 이름 바꿔 사칭
await t('승인 뒤 이름을 서정원으로 막힘', () => as(U.x, () => q(`update profiles set name='서 정원' where id=$1`, [U.x]).then(() => 'ok')), /ERR/);
await t('같은 이름 그대로 저장은 됨 (내 정보 저장 버튼)', () => as(U.x, () => q(`update profiles set name='신입', phone='010' where id=$1`, [U.x]).then(() => 'ok')), 'ok');
await t('다른 이름 바꾸면 알림', () => as(U.x, () => q(`update profiles set name='신입이' where id=$1`, [U.x])).then(() => alerts('name_change')), '1');

// 5) 권한 변경 알림
await t('비서 지정 → 알림', () => as(U.owner, () => q(`update profiles set is_secretary=true where id=$1`, [U.x])).then(() => alerts('role_change')), /^[1-9]/);
await as(U.owner, () => q(`update profiles set is_secretary=false where id=$1`, [U.x]));

// 4) 민감정보 열람 속도 제한
let C; await as(U.fc, async () => { C = (await q(`select cred_set(null,'DB손해보험','fc01','pw-123') x`)).rows[0].x; });
await t('비서 열람 1번', () => as(U.sec, async () => (await q('select cred_get($1)->>\'login\' x', [C])).rows[0].x), 'fc01');
let blocked = 0; for (let i = 0; i < 35; i++) { try { await as(U.sec, () => q('select cred_get($1)', [C])); } catch { blocked++; } }
await t('10분 30번 넘으면 막힘', async () => blocked, '6');
await t('20번째에 운영자 알림', () => alerts('bulk_read'), '1');
await t('막힌 건 값이 안 나감 (기록도 30개)', async () => (await q(`select count(*) n from audit_log where tbl='insurer_logins' and action='read'`)).rows[0].n, '30');
await t('FC 본인 열람은 따로 셈', () => as(U.fc, async () => (await q('select cred_get($1)->>\'login\' x', [C])).rows[0].x), 'fc01');

// 6) 빈도 제한
let fb = 0; for (let i = 0; i < 22; i++) { try { await as(U.fc, () => q(`insert into feedback(body) values ('x')`)); } catch { fb++; } }
await t('의견 1시간 20번까지', async () => fb, '2');
await t('서버(SQL 편집기) 작업은 제한 없음', async () => { await q(`insert into feedback(member_id, body) values ($1,'y')`, [U.fc]); return 'ok'; }, 'ok');
await t('AI 추천 쿼터: 앱 사용자는 못 부름', () => as(U.fc, () => q(`select ai_quota_hit($1)`, [U.fc]).then(() => 'ok')), /ERR/);
await t('AI 추천 쿼터: 30번까지', async () => { let ok = 0; for (let i = 0; i < 32; i++) if ((await q('select ai_quota_hit($1) x', [U.fc])).rows[0].x) ok++; return ok; }, '30');
await t('보안 알림은 운영자만 봄', () => as(U.fc, async () => (await q('select count(*) n from security_alerts')).rows[0].n), '0');
await t('운영자는 봄', () => as(U.owner, async () => Number((await q('select count(*) n from security_alerts')).rows[0].n) > 0), 'true');

console.log(r.join('\n')); console.log(bad ? `\n${bad}개 실패` : '\n모두 통과'); process.exit(bad ? 1 : 0);
