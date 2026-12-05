// 057 공용 상담자료실 권한 점검 (PGlite) — node tests/test_057.mjs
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
create schema storage; grant usage on schema storage to authenticated;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant execute on function storage.foldername(text) to authenticated;
alter table storage.objects enable row level security; grant select, insert, delete on storage.objects to authenticated;`);
for (const f of ['001_schema.sql', '002_awards.sql', '003_seed.sql', '004_public_api.sql', '011_requested_grade.sql', '015_no_team_staff.sql']) await db.exec(fs.readFileSync('db/' + f, 'utf8'));
await db.exec(fs.readFileSync('db/057_counsel_docs.sql', 'utf8'));
await db.exec(fs.readFileSync('db/057_counsel_docs.sql', 'utf8'));   // 두 번 돌려도 됨
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const U = { owner: id(1), fc: id(2), fc2: id(3), ops: id(4), pend: id(5) };
for (const v of Object.values(U)) await q('insert into auth.users values ($1)', [v]);
const T = Object.fromEntries((await q('select name,id from teams')).rows.map(r => [r.name, r.id]));
await q(`insert into profiles(id,name,grade,is_owner,team_id,active,emp_no) values ($1,'서정원','SM',true,$2,true,'19110010')`, [U.owner, T['3팀']]);
await q(`insert into profiles(id,name,grade,team_id,active) values ($1,'이FC','FC',$2,true),($3,'박FC','FC',$2,true),($4,'대기','FC',$2,false)`, [U.fc, T['3팀'], U.fc2, U.pend]);
await q(`insert into profiles(id,name,grade,active) values ($1,'이총무','스태프',true)`, [U.ops]);
async function as(user, fn){ await db.exec(`select set_config('request.jwt.uid','${user}',false)`); await db.exec('set role authenticated'); try { return await fn(); } finally { await db.exec('reset role'); await db.exec(`select set_config('request.jwt.uid','',false)`); } }
const r = []; let bad = 0; const t = async (l, fn, want) => { let out; try { out = String(await fn()); } catch (e) { out = 'ERR ' + e.message.slice(0, 70); } const ok = want === undefined || (want instanceof RegExp ? want.test(out) : out === want); if (!ok) bad++; r.push((ok ? 'ok   ' : 'FAIL ') + l + ': ' + out); };
const ins = (u, title = '표적항암 치료비') => q(`insert into counsel_docs(title,topic,storage_path,mime) values ($1,'암',$2,'image/jpeg') returning id`, [title, u + '/a.jpg']).then(r => r.rows[0].id);

let D;
await t('FC 자료 올리기', () => as(U.fc, async () => { D = await ins(U.fc); return 'ok'; }), 'ok');
await t('올린 사람 = 나', async () => (await q('select uploaded_by from counsel_docs where id=$1', [D])).rows[0].uploaded_by, U.fc);
await t('남 이름으로 올리기 막힘', () => as(U.fc, () => q(`insert into counsel_docs(title,storage_path,uploaded_by) values ('x','x',$1)`, [U.fc2]).then(() => 'ok')), /ERR/);
await t('승인 전 사람 올리기 막힘', () => as(U.pend, () => ins(U.pend).then(() => 'ok')), /ERR/);
await t('승인 전 사람은 못 봄', () => as(U.pend, async () => (await q('select count(*) n from counsel_docs')).rows[0].n), '0');
await t('다른 FC도 봄', () => as(U.fc2, async () => (await q('select count(*) n from counsel_docs')).rows[0].n), '1');
await t('다른 FC 고치기 안 됨', () => as(U.fc2, async () => (await q(`update counsel_docs set topic='기타' returning id`)).rows.length), '0');
await t('다른 FC 지우기 안 됨', () => as(U.fc2, async () => (await q('delete from counsel_docs returning id')).rows.length), '0');
await t('보낸 횟수 (다른 FC)', () => as(U.fc2, async () => { await q(`select counsel_count($1,'share')`, [D]); await q(`select counsel_count($1,'view')`, [D]); return Object.values((await q('select shares, views from counsel_docs where id=$1', [D])).rows[0]).join('/'); }), '1/1');
await t('승인 전 사람 횟수 안 올라감', () => as(U.pend, async () => { await q(`select counsel_count($1,'share')`, [D]); return 'ok'; }), 'ok');
await t('횟수 그대로', async () => (await q('select shares from counsel_docs where id=$1', [D])).rows[0].shares, '1');
await t('올린 사람 고치기', () => as(U.fc, async () => (await q(`update counsel_docs set topic='상담 화법' returning id`)).rows.length), '1');
await t('총무 고치기', () => as(U.ops, async () => (await q(`update counsel_docs set topic='암' returning id`)).rows.length), '1');
await t('운영자 지우기', () => as(U.owner, async () => (await q('delete from counsel_docs returning id')).rows.length), '1');
await t('하루 30개 제한', () => as(U.fc2, async () => { for (let i = 0; i < 30; i++) await ins(U.fc2, 'a' + i); return ins(U.fc2, 'over').then(() => 'ok'); }), /ERR.*30/);
// 저장소
await t('내 폴더에 파일 올리기', () => as(U.fc, async () => (await q(`insert into storage.objects(bucket_id,name) values ('counsel-docs',$1)`, [U.fc + '/a.jpg'])).affectedRows), '1');
await t('남 폴더에 올리기 막힘', () => as(U.fc, () => q(`insert into storage.objects(bucket_id,name) values ('counsel-docs',$1)`, [U.fc2 + '/b.jpg']).then(() => 'ok')), /ERR/);
await t('승인 전 사람 파일 올리기 막힘', () => as(U.pend, () => q(`insert into storage.objects(bucket_id,name) values ('counsel-docs',$1)`, [U.pend + '/c.jpg']).then(() => 'ok')), /ERR/);
await t('다른 FC 파일 봄', () => as(U.fc2, async () => (await q(`select count(*) n from storage.objects where bucket_id='counsel-docs'`)).rows[0].n), '1');
await t('승인 전 사람 파일 못 봄', () => as(U.pend, async () => (await q(`select count(*) n from storage.objects where bucket_id='counsel-docs'`)).rows[0].n), '0');
await t('다른 FC 파일 지우기 안 됨', () => as(U.fc2, async () => (await q(`delete from storage.objects where bucket_id='counsel-docs' returning id`)).rows.length), '0');
await t('총무 파일 지우기', () => as(U.ops, async () => (await q(`delete from storage.objects where bucket_id='counsel-docs' returning id`)).rows.length), '1');
await t('버킷 비공개', async () => (await q(`select public from storage.buckets where id='counsel-docs'`)).rows[0].public, 'false');
console.log(r.join('\n')); console.log(bad ? `\n${bad}개 실패` : '\n모두 통과'); process.exit(bad ? 1 : 0);
