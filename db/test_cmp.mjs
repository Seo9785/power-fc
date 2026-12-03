// db/042 비교확인서 미완료 목록·전송 요청 시험 (PGlite)  — node db/test_cmp.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite(); const q = (s, p) => db.query(s, p);
await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated; grant usage on schema public to anon, authenticated;
create schema cron; create function cron.schedule(a text, b text, c text) returns int language sql as $$ select 1 $$;`);
for (const f of ['001_schema.sql', '002_awards.sql', '003_seed.sql', '042_cmp_todo.sql']) await db.exec(fs.readFileSync('db/' + f, 'utf8'));
await db.exec(`alter table profiles add column if not exists az_name text`);   // 023 에서 생기는 칸
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const U = { owner: id(1), fc: id(2), other: id(3), sync: id(4) };
for (const v of Object.values(U)) await q('insert into auth.users values ($1)', [v]);
const T = Object.fromEntries((await q('select name,id from teams')).rows.map(r => [r.name, r.id]));
await q(`insert into profiles(id,name,grade,is_owner,can_sync,team_id,active) values ($1,'서정원','SM',true,true,$2,true)`, [U.owner, T['3팀']]);
await q(`insert into profiles(id,name,grade,team_id,active) values ($1,'김FC','FC',$3,true),($2,'남FC','FC',$4,true)`, [U.fc, U.other, T['3팀'], T['9팀']]);
await q(`insert into profiles(id,name,grade,can_sync,active) values ($1,'이현정','스태프',true,true)`, [U.sync]).catch(async () =>
  q(`insert into profiles(id,name,grade,can_sync,active) values ($1,'이현정','FC',true,true)`, [U.sync]));
await q(`insert into policies(owner_id,recruiter_id,insurer,policy_no,kind,status,contract_date) values ($1,$1,'메리츠화재','A111','damage','정상','2026-11-21'),($2,$2,'삼성화재','B222','damage','정상','2026-11-10')`, [U.fc, U.other]);
async function as(user, fn) { await db.exec(`select set_config('request.jwt.uid','${user}',false)`); await db.exec('set role authenticated'); try { return await fn(); } finally { await db.exec('reset role'); } }
const ok = (c, m) => { if (!c) { console.error('실패: ' + m); process.exit(1); } console.log('ok  ' + m); };
const err = async (p) => { try { await p; return null; } catch (e) { return e.message; } };
const rows = [
  { policy_no: 'A111', insurer: '메리츠화재', product: '통합간편', contract_date: '2026-11-21', contractor: '손가나', insured: '손가나', ez_status: '정상', docs: '비교설명', fc_name: '김FC' },
  { policy_no: 'B 222', insurer: '삼성화재', product: '운전자', contract_date: '2026-11-10', contractor: '박다라', insured: '박다라', ez_status: '정상', docs: '비교설명', fc_name: '남FC', sent: true },
  { policy_no: 'C333', insurer: 'KB손해', product: '실손', contract_date: '2026-11-02', contractor: '최마바', insured: '최마바', ez_status: '정상', docs: '비교설명', fc_name: '김FC' },
  { policy_no: 'D444', insurer: 'KB손해', product: '실손', contract_date: '2026-11-02', contractor: '오사아', insured: '오사아', ez_status: '정상', docs: '비교설명', fc_name: '없는사람' },
];
ok((await err(as(U.fc, () => q(`select cmp_todo_upload($1::jsonb)`, [JSON.stringify(rows)]))))?.includes('동기화 권한'), 'FC는 목록을 못 올림');
let r = (await as(U.sync, () => q(`select cmp_todo_upload($1::jsonb) j`, [JSON.stringify(rows)]))).rows[0].j;
ok(r.new === 4 && r.unmatched.length === 1 && r.unmatched[0].policy_no === 'D444', '총무가 4건 올림, 못 맞춘 1건(끝 4자리만): ' + JSON.stringify(r));
const t = Object.fromEntries((await q(`select policy_no, member_id, state from cmp_todo`)).rows.map(x => [x.policy_no, x]));
ok(t.A111.member_id === U.fc && t.C333.member_id === U.fc && t.B222.member_id === U.other && t.B222.state === 'sent', '증권번호·이름으로 담당 FC 배정, 이미 보낸 건은 sent');
ok((await as(U.fc, () => q(`select policy_no from cmp_todo order by 1`))).rows.map(x => x.policy_no).join() === 'A111,C333', 'FC는 내 것만 보임');
ok((await as(U.other, () => q(`select count(*)::int n from cmp_todo`))).rows[0].n === 1, '다른 팀 FC도 자기 것만');
const tid = (await q(`select id from cmp_todo where policy_no='A111'`)).rows[0].id;
const otherTid = (await q(`select id from cmp_todo where policy_no='B222'`)).rows[0].id;
const sealed = '{"epk":{"x":"a","y":"b"},"iv":"c","ct":"d"}', pub = '{"x":"' + 'a'.repeat(43) + '","y":"' + 'b'.repeat(43) + '"}';
ok(await err(as(U.fc, () => q(`insert into cmp_requests(id,todo_id,sealed,pubkey) values ($1,$2,$3,$4)`, [id(901), otherTid, sealed, pub]))), '남의 계약은 요청 못 함');
ok((await err(as(U.fc, () => q(`insert into cmp_requests(id,todo_id,sealed,pubkey) values ($1,$2,$3,$4)`, [id(902), tid, '{"phone":"010"}', pub]))))?.includes('잠긴'), '번호를 잠그지 않으면 거절');
await as(U.fc, () => q(`insert into cmp_requests(id,todo_id,sealed,pubkey) values ($1,$2,$3,$4)`, [id(903), tid, sealed, pub]));
ok((await q(`select state from cmp_todo where id=$1`, [tid])).rows[0].state === 'requested', '요청하면 requested');
ok((await err(as(U.fc, () => q(`insert into cmp_requests(id,todo_id,sealed,pubkey) values ($1,$2,$3,$4)`, [id(904), tid, sealed, pub]))))?.includes('이미 보내는 중'), '같은 계약 두 번 요청 막음');
ok((await as(U.fc, () => q(`select cmp_ahead($1) n`, [id(903)]))).rows[0].n === 0, '내 앞 대기 0');
ok(await err(as(U.fc, () => q(`select * from cmp_next()`))), 'FC는 cmp_next 못 부름');
let nx = (await as(U.sync, () => q(`select * from cmp_next()`))).rows[0];
ok(nx.id === id(903) && nx.todo.policy_no === 'A111' && nx.todo.insured === '손가나' && nx.retry === false && nx.requester_name === '김FC' && nx.requester_emp === null, 'PC가 요청 1건 + 계약 정보 받음');
ok((await as(U.sync, () => q(`select * from cmp_next()`))).rows.length === 0, '다음은 없음');
await q(`update cmp_requests set picked_at = now() - interval '11 minutes' where id=$1`, [id(903)]);
nx = (await as(U.sync, () => q(`select * from cmp_next()`))).rows[0];
ok(nx.id === id(903) && nx.retry === true, '10분 멈춘 건은 retry=true 로 다시');
await as(U.sync, () => q(`select cmp_set($1,'fail',null,'에즈 로그인 끊김')`, [id(903)]));
let req = (await q(`select status, sealed, msg from cmp_requests where id=$1`, [id(903)])).rows[0];
ok(req.status === 'fail' && req.sealed === null && (await q(`select state from cmp_todo where id=$1`, [tid])).rows[0].state === 'open', '실패: 잠긴 번호 지움, 목록은 다시 open');
await as(U.fc, () => q(`delete from cmp_requests where id=$1`, [id(903)]));
await as(U.fc, () => q(`insert into cmp_requests(id,todo_id,sealed,pubkey) values ($1,$2,$3,$4)`, [id(905), tid, sealed, pub]));
await as(U.sync, () => q(`select * from cmp_next()`));
await as(U.sync, () => q(`select cmp_set($1,'done',$2,null)`, [id(905), sealed]));
req = (await q(`select status, sealed, payload from cmp_requests where id=$1`, [id(905)])).rows[0];
const t2 = (await q(`select state, sent_by from cmp_todo where id=$1`, [tid])).rows[0];
ok(req.status === 'done' && req.sealed === null && req.payload === sealed && t2.state === 'sent' && t2.sent_by === U.fc, '성공: sent + 보낸 사람 기록');
ok(await err(as(U.sync, () => q(`select cmp_set($1,'done','https://azm.kr/x',null)`, [id(905)]))), '결과도 잠긴 형태만');
// 다음 목록: A111 은 작성됨(목록에서 빠짐) → cleared. C333 은 그대로
r = (await as(U.sync, () => q(`select cmp_todo_upload($1::jsonb) j`, [JSON.stringify(rows.slice(1))]))).rows[0].j;
ok(r.cleared === 1 && (await q(`select state from cmp_todo where policy_no='A111'`)).rows[0].state === 'cleared', '목록에서 빠진 건 확인 끝');
ok((await err(as(U.fc, () => q(`insert into cmp_requests(id,todo_id,sealed,pubkey) values ($1,$2,$3,$4)`, [id(906), tid, sealed, pub]))))?.includes('이미 작성'), '확인 끝 건은 요청 못 함');
r = (await as(U.sync, () => q(`select cmp_todo_upload($1::jsonb, false) j`, [JSON.stringify(rows.slice(2, 3))]))).rows[0].j;
ok(r.cleared === 0, '일부만 올릴 때(p_full=false)는 지우지 않음');
console.log('\n비교확인서 DB 시험 모두 통과');
