import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite(); const q=(s,p)=>db.query(s,p);
await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated; grant usage on schema public to anon, authenticated;`);
for (const f of ['001_schema.sql','002_awards.sql','003_seed.sql','004_public_api.sql','005_week2.sql','006_sync.sql','007_3w_public.sql','010_retention_18.sql']) await db.exec(fs.readFileSync('db/'+f,'utf8'));
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const U={owner:id(1),fc:id(2),other:id(3),sm9:id(4)};
for (const v of Object.values(U)) await q('insert into auth.users values ($1)',[v]);
const T=Object.fromEntries((await q('select name,id from teams')).rows.map(r=>[r.name,r.id]));
await q(`insert into profiles(id,name,grade,is_owner,can_sync,team_id,active) values ($1,'서정원','SM',true,true,$2,true)`,[U.owner,T['3팀']]);
async function as(user, fn){ await db.exec(`select set_config('request.jwt.uid','${user}',false)`); await db.exec('set role authenticated'); try{ return await fn(); } finally { await db.exec('reset role'); } }
await as(U.owner, ()=>q(`insert into profiles(id,name,grade,team_id,active) values ($1,'김FC','FC',$4,true),($2,'남FC','FC',$5,true),($3,'추SM','SM',$5,true)`,[U.fc,U.other,U.sm9,T['3팀'],T['9팀']]));
// 오늘 = 2026-11-30(월). 이번 주 시작 = 11-24(화). 지난 25주 동안 주마다 3건(1만원 이상) + 1건 9천원짜리
const today='2026-11-30'; let n=0;
await as(U.owner, async()=>{
  for (let w=1; w<=25; w++){
    for (let k=0;k<3;k++) await q(`insert into policies(recruiter_id,owner_id,insurer,policy_no,kind,status,receipt_date,premium,paid_count) values ($1,$1,'라이나','P'||$2::int,'life','정상', date '2026-11-24' - ($3::int*7) + 1, 50000, 8)`,[U.fc,++n,w]);
    await q(`insert into policies(recruiter_id,owner_id,insurer,policy_no,kind,status,receipt_date,premium) values ($1,$1,'라이나','S'||$2::int,'life','정상', date '2026-11-24' - ($2::int*7), 9000)`,[U.fc,w]);
  }
});
const r=[];
r.push('25주 연속: '+JSON.stringify((await as(U.fc,()=>q(`select * from three_w($1::uuid)`,[U.fc]))).rows[0]));
// 3번째 주(가장 오래된 쪽부터 3째 = w=23) 계약 하나 실효
await as(U.owner, ()=>q(`update policies set status='실효', paid_count=2 where policy_no='P'||(22*3+1)`));
r.push('23주 전 실효 후: '+JSON.stringify((await as(U.fc,()=>q(`select * from three_w($1::uuid)`,[U.fc]))).rows[0]));
// 이번 주 3건 채우면 +1
await as(U.owner, async()=>{ for (let k=0;k<3;k++) await q(`insert into policies(recruiter_id,owner_id,insurer,policy_no,kind,status,receipt_date,premium) values ($1,$1,'라이나','T'||$2::int,'damage','정상','2026-11-25',20000)`,[U.fc,k]); });
r.push('이번 주 손보 3건 추가: '+JSON.stringify((await as(U.fc,()=>q(`select * from three_w($1::uuid)`,[U.fc]))).rows[0]));
r.push('유지율: '+JSON.stringify((await as(U.fc,()=>q(`select * from retention($1::uuid)`,[U.fc]))).rows[0]));
r.push('다른팀 FC가 김FC 3W: '+JSON.stringify((await as(U.other,()=>q(`select * from three_w($1::uuid)`,[U.fc]))).rows));
r.push('9팀 SM 보드: '+(await as(U.sm9,()=>q(`select name from three_w_board()`))).rows.map(x=>x.name).join(','));
r.push('운영자 보드: '+(await as(U.owner,()=>q(`select name,streak from three_w_board() order by streak desc`))).rows.map(x=>x.name+x.streak).join(','));
console.log(r.join('\n'));
