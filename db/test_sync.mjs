import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite(); const q=(s,p)=>db.query(s,p);
await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated; grant usage on schema public to anon, authenticated;`);
for (const f of ['001_schema.sql','002_awards.sql','003_seed.sql','004_public_api.sql','005_week2.sql','006_sync.sql']) await db.exec(fs.readFileSync('db/'+f,'utf8'));
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const U={owner:id(1),cm:id(2),fc:id(3)};
for (const v of Object.values(U)) await q('insert into auth.users values ($1)',[v]);
await q(`insert into profiles(id,name,grade,is_owner,can_sync,active) values ($1,'서정원','SM',true,true,true)`,[U.owner]);
async function as(user, fn){ await db.exec(`select set_config('request.jwt.uid','${user}',false)`); await db.exec('set role authenticated'); try{ return await fn(); } finally { await db.exec('reset role'); } }
await as(U.owner, ()=>q(`insert into profiles(id,name,grade,can_sync,active) values ($1,'총무','스태프',true,true),($2,'김용준','FC',false,true)`,[U.cm,U.fc]));
const rows=[{insurer:'라이나생명',policy_no:'1',kind:'life',premium:50000,canp:600000,canp_source:'az',contract_date:'2026-11-20',receipt_date:'2026-11-20',status:'정상',paid_count:1,last_paid_month:'2026-11',unpaid_count:0,recruiter:'김용준',owner:'김용준',contractor:'홍길동'},
{insurer:'메리츠화재',policy_no:'2',kind:'damage',premium:30000,canp:0,canp_source:'none',contract_date:'2026-11-21',receipt_date:'2026-11-21',status:'정상',recruiter:'모르는사람',owner:'모르는사람'}];
const r=[];
r.push('FC가 동기화: '+await as(U.fc, ()=>q(`select sync_policies($1::jsonb)`,[JSON.stringify(rows)])).then(()=>'됨(문제)',e=>'⛔ '+e.message));
r.push('총무 동기화: '+JSON.stringify((await as(U.cm, ()=>q(`select sync_policies($1::jsonb) j`,[JSON.stringify(rows)]))).rows[0].j));
rows[0].status='실효';
r.push('총무 재동기화: '+JSON.stringify((await as(U.cm, ()=>q(`select sync_policies($1::jsonb) j`,[JSON.stringify(rows)]))).rows[0].j));
r.push('FC 본인 계약: '+JSON.stringify((await as(U.fc, ()=>q(`select policy_no,status,status_date is not null sd from policies`))).rows));
r.push('마지막 동기화: '+((await as(U.fc, ()=>q(`select last_sync() t`))).rows[0].t ? 'ok':'없음'));
console.log(r.join('\n'));
