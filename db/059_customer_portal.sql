-- 059 · 고객용 '내 보험' 페이지 + 지인 소개 + 소개 랭킹 (초안, 2026-12-05) — 운영 DB에 아직 실행하지 않음
--  · FC가 '보장 보기'에서 고객 페이지 링크를 만들면, 고객은 자기 폰에서 링크 + 생년월일 6자리로 엶 (앱 설치·회원가입 없음)
--  · 보장 요약은 암호화(app.pii_key)해서 저장. 고객이 처음 열 때 동의해야 보여 줌
--      동의 안 하고 7일 지나면 자동 삭제 · 고객이 '동의 철회'를 누르면 바로 삭제
--  · 지인 소개: 지인이 소개 링크를 열고 본인이 이름·연락처·동의를 직접 넣음 → 담당 FC에게만 보임(암호화), 90일 지나면 삭제
--  · 랭킹 점수는 계약과 무관: 소개 신청 10점, 소개한 분이 상담까지 받으면 +10점. 랭킹엔 별명만
--  · 보상은 아직 없음 (서정원 2026-12-05: 랭킹 먼저, 보상은 나중에)
--  · 열람·동의·철회·소개는 audit_log에 남김 (누가 무엇을 열었는지만, 내용은 안 남김)

-- 고객 페이지 하나 = 고객 한 명
create table if not exists public.customer_portals (
  id            uuid primary key default gen_random_uuid(),
  fc_id         uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  code          text not null unique check (code ~ '^[A-Za-z0-9]{12}$'),       -- 고객 본인 링크 글자 (추측 못 하게 12자리)
  ref_code      text not null unique check (ref_code ~ '^[A-Za-z0-9]{8}$'),    -- 지인에게 보내는 소개 링크 글자 (본인 링크와 따로: 소개 링크로는 본인 페이지를 못 엶)
  birth_hash    text not null,                                                -- sha256(code + 생년월일6) — 생년월일 자체는 안 둠
  enc           bytea not null,                                               -- 보장 요약(JSON) 암호화
  consent_at    timestamptz,                                                  -- 고객 동의 (없으면 요약을 보여 주지 않음)
  consent_ver   text,
  nickname      text check (length(nickname) between 1 and 12),
  fails         int not null default 0,
  locked_until  timestamptz,
  opened_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists customer_portals_fc on public.customer_portals (fc_id);
comment on table public.customer_portals is '고객용 내 보험 페이지. 보장 요약은 암호화, 고객 동의 전엔 안 보여 줌, 미동의 7일·철회 시 삭제';

-- 지인 소개 신청
create table if not exists public.customer_referrals (
  id          uuid primary key default gen_random_uuid(),
  portal_id   uuid references public.customer_portals(id) on delete set null,   -- 소개한 고객 (철회하면 비워짐, 지인 신청은 지인 본인 동의라 남김)
  fc_id       uuid not null references public.profiles(id) on delete cascade,
  enc         bytea not null,                                                   -- {name, phone, memo} 암호화
  consent_at  timestamptz not null,
  status      text not null default 'new' check (status in ('new', 'contacted', 'consulted', 'closed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists customer_referrals_fc on public.customer_referrals (fc_id, created_at desc);
create index if not exists customer_referrals_portal on public.customer_referrals (portal_id, created_at);
comment on table public.customer_referrals is '고객 소개로 들어온 지인 신청. 지인 본인이 입력·동의, 담당 FC만 봄, 90일 뒤 삭제';

-- 표(테이블)는 아무도 직접 못 읽음. 아래 함수로만
alter table public.customer_portals enable row level security;
alter table public.customer_referrals enable row level security;
revoke all on public.customer_portals, public.customer_referrals from anon, authenticated;

create or replace function app.portal_code(n int) returns text
language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789', 1 + (get_byte(b, i) % 55), 1), '')
  from (select extensions.gen_random_bytes(n) b) x, generate_series(0, n - 1) i
$$;

create or replace function app.portal_hash(p_code text, p_birth text) returns text
language sql immutable as $$ select encode(extensions.digest(p_code || ':' || p_birth, 'sha256'), 'hex') $$;

create or replace function app.portal_enc(v jsonb) returns bytea
language sql security definer set search_path = public as $$ select extensions.pgp_sym_encrypt(v::text, (select k from app.pii_key)) $$;
create or replace function app.portal_dec(e bytea) returns jsonb
language sql security definer set search_path = public as $$ select extensions.pgp_sym_decrypt(e, (select k from app.pii_key))::jsonb $$;
revoke all on function app.portal_enc(jsonb), app.portal_dec(bytea) from public, anon, authenticated;

-- 고객 확인 (링크 글자 + 생년월일). 5번 틀리면 30분 잠금
create or replace function app.portal_check(p_code text, p_birth text) returns public.customer_portals
language plpgsql security definer set search_path = public as $$
declare r public.customer_portals;
begin
  select * into r from public.customer_portals where code = p_code;
  if not found then raise exception '링크가 없거나 지워졌어요. 담당자에게 새 링크를 받아 주세요'; end if;
  if r.locked_until is not null and r.locked_until > now() then raise exception '여러 번 틀려서 30분 동안 잠겼어요'; end if;
  if r.birth_hash <> app.portal_hash(p_code, coalesce(p_birth, '')) then
    update public.customer_portals set fails = fails + 1, locked_until = case when fails + 1 >= 5 then now() + interval '30 minutes' end where id = r.id;
    raise exception '생년월일이 맞지 않아요';
  end if;
  if r.fails > 0 then update public.customer_portals set fails = 0, locked_until = null where id = r.id; end if;
  return r;
end $$;

-- ── FC: 고객 페이지 만들기·고치기 (보장 요약은 폰에서 만든 9가지 합계·예상 금액만, 계약 상세·병력 없음) ──
create or replace function public.portal_publish(p_summary jsonb, p_birth6 text, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.customer_portals; c text := app.portal_code(12);
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if coalesce(p_birth6, '') !~ '^\d{6}$' then raise exception '생년월일 6자리를 넣어 주세요'; end if;
  if length(p_summary::text) > 20000 then raise exception '요약이 너무 커요'; end if;
  if p_id is not null then
    select * into r from public.customer_portals where id = p_id and fc_id = auth.uid();
    if not found then raise exception '고객 페이지를 찾지 못했어요'; end if;
    update public.customer_portals set enc = app.portal_enc(p_summary), birth_hash = app.portal_hash(code, p_birth6), updated_at = now() where id = r.id returning * into r;
  else
    insert into public.customer_portals (code, ref_code, birth_hash, enc) values (c, app.portal_code(8), app.portal_hash(c, p_birth6), app.portal_enc(p_summary)) returning * into r;
  end if;
  insert into public.audit_log (actor_id, tbl, row_id, action) values (auth.uid(), 'customer_portals', r.id, 'publish');
  return jsonb_build_object('id', r.id, 'code', r.code, 'ref_code', r.ref_code, 'consented', r.consent_at is not null);
end $$;

-- FC: 내 고객 페이지 목록 (이름만 복호화) + 들어온 소개
create or replace function public.portal_fc_list() returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'portals', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', app.portal_dec(p.enc)->>'name', 'consented', p.consent_at is not null,
                 'nickname', p.nickname, 'opened_at', p.opened_at, 'updated_at', p.updated_at) order by p.updated_at desc)
               from public.customer_portals p where p.fc_id = auth.uid()), '[]'::jsonb),
    'referrals', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'from', p.nickname, 'from_name', app.portal_dec(p.enc)->>'name', 'status', f.status, 'created_at', f.created_at) || app.portal_dec(f.enc) order by f.created_at desc)
               from public.customer_referrals f left join public.customer_portals p on p.id = f.portal_id where f.fc_id = auth.uid()), '[]'::jsonb))
$$;

create or replace function public.portal_fc_referral_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('new', 'contacted', 'consulted', 'closed') then raise exception '상태가 맞지 않아요'; end if;
  update public.customer_referrals set status = p_status, updated_at = now() where id = p_id and fc_id = auth.uid();
  if not found then raise exception '소개 신청을 찾지 못했어요'; end if;
end $$;

create or replace function public.portal_fc_delete(p_id uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.customer_portals where id = p_id and fc_id = auth.uid();
$$;

-- ── 이번 달 소개 랭킹 (같은 지점 전체, 별명만) ──
create or replace function app.portal_rank(p_me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul' as since),
  s as (
    select p.id, p.nickname, sum(10 + case when f.status = 'consulted' then 10 else 0 end) as pts, min(f.created_at) as first_at
    from public.customer_referrals f join public.customer_portals p on p.id = f.portal_id, m
    where f.created_at >= m.since and p.consent_at is not null and p.nickname is not null
    group by p.id, p.nickname
  ), r as (select *, rank() over (order by pts desc, first_at) as rk from s)
  select jsonb_build_object(
    'top', coalesce((select jsonb_agg(jsonb_build_object('rank', rk, 'nickname', nickname, 'points', pts, 'me', id = p_me) order by rk) from r where rk <= 10), '[]'::jsonb),
    'me', (select jsonb_build_object('rank', rk, 'points', pts) from r where id = p_me),
    'people', (select count(*) from r))
$$;

-- ── 고객(로그인 없음): 열기 · 동의 · 별명 · 철회 ──
create or replace function public.portal_open(p_code text, p_birth6 text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.customer_portals; fc public.profiles;
begin
  r := app.portal_check(p_code, p_birth6);
  select * into fc from public.profiles where id = r.fc_id;
  update public.customer_portals set opened_at = now() where id = r.id;
  insert into public.audit_log (actor_name, tbl, row_id, action) values ('고객', 'customer_portals', r.id, case when r.consent_at is null then 'open_consent' else 'open' end);
  return jsonb_build_object('fc', jsonb_build_object('name', fc.name, 'phone', fc.phone),
    'consented', r.consent_at is not null, 'nickname', r.nickname, 'ref_code', case when r.consent_at is not null then r.ref_code end,
    'summary', case when r.consent_at is not null then app.portal_dec(r.enc) else jsonb_build_object('name', app.portal_dec(r.enc)->>'name') end,
    'rank', case when r.consent_at is not null then app.portal_rank(r.id) end,
    'my_referrals', (select count(*) from public.customer_referrals where portal_id = r.id));
end $$;

create or replace function public.portal_consent(p_code text, p_birth6 text, p_ver text, p_nickname text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.customer_portals;
begin
  r := app.portal_check(p_code, p_birth6);
  update public.customer_portals set consent_at = coalesce(consent_at, now()), consent_ver = left(p_ver, 20),
    nickname = coalesce(nullif(left(trim(p_nickname), 12), ''), nickname) where id = r.id;
  insert into public.audit_log (actor_name, tbl, row_id, action) values ('고객', 'customer_portals', r.id, 'consent');
end $$;

create or replace function public.portal_nickname(p_code text, p_birth6 text, p_nickname text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.customer_portals;
begin
  r := app.portal_check(p_code, p_birth6);
  if length(trim(coalesce(p_nickname, ''))) not between 1 and 12 then raise exception '별명은 1~12자로 넣어 주세요'; end if;
  update public.customer_portals set nickname = trim(p_nickname) where id = r.id;
end $$;

create or replace function public.portal_withdraw(p_code text, p_birth6 text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.customer_portals;
begin
  r := app.portal_check(p_code, p_birth6);
  insert into public.audit_log (actor_name, tbl, row_id, action) values ('고객', 'customer_portals', r.id, 'withdraw');
  delete from public.customer_portals where id = r.id;
end $$;

-- ── 지인: 소개 링크 열기 · 신청 (지인 본인이 입력·동의) ──
create or replace function public.referral_info(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('from', coalesce(p.nickname, left(app.portal_dec(p.enc)->>'name', 1) || 'OO'), 'fc', fc.name)
  from public.customer_portals p join public.profiles fc on fc.id = p.fc_id
  where p.ref_code = p_code and p.consent_at is not null
$$;

create or replace function public.referral_submit(p_code text, p_name text, p_phone text, p_memo text, p_agree boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p public.customer_portals; ph text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if not coalesce(p_agree, false) then raise exception '개인정보 수집·이용에 동의해 주셔야 신청돼요'; end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 20 then raise exception '이름을 넣어 주세요'; end if;
  if ph !~ '^01\d{8,9}$' then raise exception '휴대폰 번호를 확인해 주세요'; end if;
  select * into p from public.customer_portals where ref_code = p_code and consent_at is not null;
  if not found then raise exception '소개 링크가 없거나 지워졌어요'; end if;
  if (select count(*) from public.customer_referrals where portal_id = p.id and created_at > now() - interval '1 day') >= 10 then
    raise exception '오늘은 더 받을 수 없어요. 내일 다시 신청해 주세요'; end if;
  insert into public.customer_referrals (portal_id, fc_id, enc, consent_at)
    values (p.id, p.fc_id, app.portal_enc(jsonb_build_object('name', left(trim(p_name), 20), 'phone', ph, 'memo', left(coalesce(p_memo, ''), 200))), now());
  insert into public.audit_log (actor_name, tbl, row_id, action) values ('지인', 'customer_referrals', p.id, 'referral');
end $$;

-- 자동 삭제: 동의 없이 7일 지난 고객 페이지, 90일 지난 소개 신청
create or replace function app.portal_cleanup() returns void
language sql security definer set search_path = public as $$
  delete from public.customer_portals where consent_at is null and created_at < now() - interval '7 days';
  delete from public.customer_referrals where created_at < now() - interval '90 days';
$$;
select cron.schedule('pf_portal_cleanup', '20 3 * * *', $$select app.portal_cleanup()$$);

grant execute on function public.portal_publish(jsonb, text, uuid), public.portal_fc_list(), public.portal_fc_referral_status(uuid, text), public.portal_fc_delete(uuid) to authenticated;
grant execute on function public.portal_open(text, text), public.portal_consent(text, text, text, text), public.portal_nickname(text, text, text), public.portal_withdraw(text, text),
  public.referral_info(text), public.referral_submit(text, text, text, text, boolean) to anon, authenticated;
revoke execute on function public.portal_publish(jsonb, text, uuid), public.portal_fc_list(), public.portal_fc_referral_status(uuid, text), public.portal_fc_delete(uuid) from anon;
