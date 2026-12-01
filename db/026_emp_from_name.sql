-- 026: 계약관리 표에는 사원번호가 없음 → 이미 받은 사원번호(유지건별 조회에서 온 이름↔사원번호)로 채움
--   같은 이름에 사원번호가 둘 이상이면(동명이인) 채우지 않음
create or replace function app.emp_by_az_name(p_name text) returns text
language sql stable security definer set search_path = public as $$
  with c as (select distinct az_recruiter_emp e from public.policies
             where az_recruiter = p_name and az_recruiter_emp is not null)
  select case when (select count(*) from c) = 1 then (select e from c) end
$$;
create or replace function app.match_recruiter(p_emp text, p_name text) returns uuid
language sql stable security definer set search_path = public as $$
  select case when coalesce(nullif(trim(p_emp), ''), app.emp_by_az_name(p_name)) is not null
              then app.member_by_emp(coalesce(nullif(trim(p_emp), ''), app.emp_by_az_name(p_name)))
              else app.member_by_az_name(p_name) end
$$;

create or replace function public.sync_policies(p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; n_ins int := 0; n_upd int := 0; unknown jsonb := '{}'::jsonb; rec uuid; own uuid; was boolean;
  old record; c record; guess boolean; has_own boolean;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    rec := app.match_recruiter(r->>'recruiter_emp', r->>'recruiter');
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
            nullif(r->>'recruiter', ''), coalesce(nullif(r->>'recruiter_emp', ''), app.emp_by_az_name(r->>'recruiter')))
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
