-- 025: 실적은 사원번호 기준으로만 — 사원번호가 없는 옛 동기화 계약(서정원 계정으로 읽은 것)은 실적에서 뺌
--   되돌릴 수 있게 원래 모집인을 legacy_recruiter_id 에 남겨 둠. 담당(owner)은 그대로 → 계약·실효 관리 화면에는 계속 보임
alter table public.policies add column if not exists legacy_recruiter_id uuid references public.profiles(id) on delete set null;
update public.policies set legacy_recruiter_id = recruiter_id, recruiter_id = null
  where az_recruiter_emp is null and recruiter_id is not null and source = 'az';

-- 동기화: 사원번호가 있으면 사원번호로만 연결 (가입 안 한 FC를 같은 이름의 다른 사람에게 잘못 붙이지 않게)
create or replace function app.match_recruiter(p_emp text, p_name text) returns uuid
language sql stable security definer set search_path = public as $$
  select case when nullif(trim(p_emp), '') is not null then app.member_by_emp(p_emp) else app.member_by_az_name(p_name) end
$$;
create or replace function app.relink_member(p_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare pr record; n int;
begin
  select * into pr from public.profiles where id = p_id;
  if not found or not pr.active or pr.left_at is not null then return 0; end if;
  update public.policies p set recruiter_id = pr.id, owner_id = coalesce(p.owner_id, pr.id)
  where p.recruiter_id is null and (
        (pr.emp_no is not null and p.az_recruiter_emp = pr.emp_no)
     or (p.az_recruiter_emp is null and p.az_recruiter is not null and app.member_by_az_name(p.az_recruiter) = pr.id));
  get diagnostics n = row_count;
  return n;
end $$;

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
