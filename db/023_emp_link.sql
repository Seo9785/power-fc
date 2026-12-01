-- 023: ① 보험사 이름 표기 통일(총무 계정 표 기준) + 중복 계약 정리 ② 사원번호로 FC 연결 ③ FC가 가입·승인되면 바로 계약 연결
-- ① 같은 증권번호가 옛 이름·새 이름으로 두 번 들어간 것 → 새 이름 쪽만 남김 (직접 고친 CANP·진행상황은 옮김)
create temp table _pair as
  select o.id oid, n.id nid, o.canp oc, o.canp_source os, o.canp_note onote
  from public.policies o join public.policies n on n.policy_no = o.policy_no and n.id <> o.id
  where (o.insurer, n.insurer) in (('KB생명','KB라이프'), ('교보생명','교보라이프'), ('NH농협생명','농협생명'));
update public.policies n set canp = x.oc, canp_source = 'manual', canp_note = x.onote from _pair x where n.id = x.nid and x.os = 'manual';
update public.deliveries d set policy_id = x.nid from _pair x
  where d.policy_id = x.oid and not exists (select 1 from public.deliveries d2 where d2.policy_id = x.nid);
update public.sales_entries s set policy_id = x.nid from _pair x where s.policy_id = x.oid;
delete from public.policies where id in (select oid from _pair);
-- 짝이 없는 옛 이름 계약도 새 이름으로 바꿔 다음 동기화 때 같은 계약으로 잡히게
update public.policies set insurer = 'KB라이프'  where insurer = 'KB생명';
update public.policies set insurer = '교보라이프' where insurer = '교보생명';
update public.policies set insurer = '농협생명'   where insurer = 'NH농협생명';

-- ② 에즈 모집인 이름·사원번호를 계약에 남겨 둠 → 가입하면 바로 연결
alter table public.policies add column if not exists az_recruiter text;
alter table public.policies add column if not exists az_recruiter_emp text;
create index if not exists policies_az_emp on public.policies (az_recruiter_emp);
create index if not exists policies_az_rec on public.policies (az_recruiter);

create or replace function app.member_by_emp(p_emp text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.profiles where left_at is null and nullif(trim(p_emp), '') is not null and emp_no = trim(p_emp) limit 1
$$;

-- ③ FC가 승인(active)되거나 사원번호·에즈 이름이 바뀌면, 아직 주인이 없는 계약을 바로 연결
create or replace function app.relink_member(p_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare pr record; n int;
begin
  select * into pr from public.profiles where id = p_id;
  if not found or not pr.active or pr.left_at is not null then return 0; end if;
  update public.policies p set recruiter_id = pr.id, owner_id = coalesce(p.owner_id, pr.id)
  where p.recruiter_id is null and (
        (pr.emp_no is not null and p.az_recruiter_emp = pr.emp_no)
     or (p.az_recruiter_emp is null and app.member_by_az_name(p.az_recruiter) = pr.id));
  get diagnostics n = row_count;
  return n;
end $$;
create or replace function app.tg_relink() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active and (tg_op = 'INSERT' or old.active is distinct from new.active or old.emp_no is distinct from new.emp_no or old.az_name is distinct from new.az_name) then
    perform app.relink_member(new.id);
  end if;
  return new;
end $$;
drop trigger if exists relink_on_profile on public.profiles;
create trigger relink_on_profile after insert or update on public.profiles for each row execute function app.tg_relink();

-- 동기화: 사원번호 → 에즈 이름 순으로 연결, 이름·사원번호를 계약에 저장
create or replace function public.sync_policies(p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; n_ins int := 0; n_upd int := 0; unknown jsonb := '{}'::jsonb; rec uuid; own uuid; was boolean;
  old record; c record; guess boolean; has_own boolean;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    rec := coalesce(app.member_by_emp(r->>'recruiter_emp'), app.member_by_az_name(r->>'recruiter'));
    has_own := coalesce(r->>'owner', '') <> '';
    own := coalesce(case when has_own then app.member_by_az_name(r->>'owner') end, rec);
    guess := coalesce((r->>'kind_guess')::boolean, false);
    if rec is null and coalesce(r->>'recruiter', '') <> '' then
      unknown := jsonb_set(unknown, array[r->>'recruiter'], to_jsonb(coalesce((unknown->>(r->>'recruiter'))::int, 0) + 1));
    end if;
    select p.canp, p.canp_source, p.canp_note into old from public.policies p where p.insurer = r->>'insurer' and p.policy_no = r->>'policy_no';
    was := found;
    select * into c from app.resolve_canp(r->>'kind', r->>'product', (r->>'premium')::int, (r->>'contract_date')::date,
                                          (r->>'canp')::int, r->>'canp_source', old.canp, old.canp_source);
    insert into public.policies as p (owner_id, recruiter_id, insurer, policy_no, kind, product, premium, canp, canp_source, canp_note,
                                      contract_date, receipt_date, status, status_date, paid_count, last_paid_month, unpaid_count,
                                      contractor_name, source, synced_at, az_recruiter, az_recruiter_emp)
    values (own, rec, r->>'insurer', r->>'policy_no', r->>'kind', r->>'product', (r->>'premium')::int, c.canp, c.src,
            case when c.src = 'rate' then coalesce(nullif(r->>'canp_note', ''), old.canp_note) else old.canp_note end,
            (r->>'contract_date')::date, coalesce((r->>'receipt_date')::date, (r->>'contract_date')::date), r->>'status', null,
            (r->>'paid_count')::int, r->>'last_paid_month', coalesce((r->>'unpaid_count')::int, 0), r->>'contractor', 'az', now(),
            nullif(r->>'recruiter', ''), nullif(r->>'recruiter_emp', ''))
    on conflict (insurer, policy_no) do update set
      owner_id = case when has_own or p.owner_id is null then excluded.owner_id else p.owner_id end,
      recruiter_id = excluded.recruiter_id,
      kind = case when guess and p.kind is not null then p.kind else excluded.kind end,
      product = excluded.product, premium = excluded.premium, canp = excluded.canp, canp_source = excluded.canp_source,
      canp_note = excluded.canp_note, contract_date = excluded.contract_date,
      receipt_date = case when r->>'receipt_date' is null then coalesce(p.receipt_date, excluded.receipt_date) else excluded.receipt_date end,
      status_date = case when p.status is distinct from excluded.status and excluded.status in ('실효', '해지', '해약', '소멸')
                         then current_date else p.status_date end,
      status = excluded.status, paid_count = excluded.paid_count, last_paid_month = excluded.last_paid_month,
      unpaid_count = excluded.unpaid_count, contractor_name = excluded.contractor_name, synced_at = now(),
      az_recruiter = excluded.az_recruiter, az_recruiter_emp = coalesce(excluded.az_recruiter_emp, p.az_recruiter_emp);
    if was then n_upd := n_upd + 1; else n_ins := n_ins + 1; end if;
  end loop;
  insert into public.branch_settings(key, value) values ('last_sync', to_jsonb(now()))
    on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'unknown_names', unknown);
end $$;
revoke execute on function public.sync_policies(jsonb) from anon, public;
grant  execute on function public.sync_policies(jsonb) to authenticated;
