-- 006: 총무 PC(az.py) → 파워지점 앱 계약 동기화
-- 총무는 팀원 명단을 볼 권한이 없으므로, 이름 → 사람 연결은 이 함수 안에서 한다.
-- 동기화 권한(can_sync)이 있는 사람만 실행 가능.

create or replace function app.member_by_az_name(p_name text) returns uuid
language sql stable security definer set search_path = public as $$
  -- 에즈 이름(az_name)이 우선, 없으면 앱 이름. 같은 이름이 둘 이상이면 연결하지 않음(null)
  with c as (
    select id from public.profiles
    where left_at is null and regexp_replace(coalesce(nullif(az_name, ''), name), '\s', '', 'g') = regexp_replace(p_name, '\s', '', 'g')
  )
  select case when (select count(*) from c) = 1 then (select id from c) end
$$;

create or replace function public.sync_policies(p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; n_ins int := 0; n_upd int := 0; unknown jsonb := '{}'::jsonb; rec uuid; own uuid; was boolean;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    rec := app.member_by_az_name(r->>'recruiter');
    own := coalesce(app.member_by_az_name(r->>'owner'), rec);
    if rec is null and coalesce(r->>'recruiter', '') <> '' then
      unknown := jsonb_set(unknown, array[r->>'recruiter'], to_jsonb(coalesce((unknown->>(r->>'recruiter'))::int, 0) + 1));
    end if;
    select exists(select 1 from public.policies where insurer = r->>'insurer' and policy_no = r->>'policy_no') into was;
    insert into public.policies as p (owner_id, recruiter_id, insurer, policy_no, kind, product, premium, canp, canp_source,
                                      contract_date, receipt_date, status, status_date, paid_count, last_paid_month, unpaid_count,
                                      contractor_name, source, synced_at)
    values (own, rec, r->>'insurer', r->>'policy_no', r->>'kind', r->>'product', (r->>'premium')::int, (r->>'canp')::int, r->>'canp_source',
            (r->>'contract_date')::date, (r->>'receipt_date')::date, r->>'status', null, (r->>'paid_count')::int, r->>'last_paid_month',
            coalesce((r->>'unpaid_count')::int, 0), r->>'contractor', 'az', now())
    on conflict (insurer, policy_no) do update set
      owner_id = excluded.owner_id, recruiter_id = excluded.recruiter_id, kind = excluded.kind, product = excluded.product,
      premium = excluded.premium, canp = excluded.canp, canp_source = excluded.canp_source,
      contract_date = excluded.contract_date, receipt_date = excluded.receipt_date,
      status_date = case when p.status is distinct from excluded.status and excluded.status in ('실효', '해지', '해약', '소멸')
                         then current_date else p.status_date end,
      status = excluded.status, paid_count = excluded.paid_count, last_paid_month = excluded.last_paid_month,
      unpaid_count = excluded.unpaid_count, contractor_name = excluded.contractor_name, synced_at = now();
    if was then n_upd := n_upd + 1; else n_ins := n_ins + 1; end if;
  end loop;
  insert into public.branch_settings(key, value) values ('last_sync', to_jsonb(now()))
    on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'unknown_names', unknown);
end $$;

revoke execute on function public.sync_policies(jsonb) from anon, public;
grant  execute on function public.sync_policies(jsonb) to authenticated;
grant execute on function app.member_by_az_name(text) to authenticated;

-- 마지막 동기화 시각은 로그인한 사람 누구나 볼 수 있게
create or replace function public.last_sync() returns timestamptz
language sql stable security definer set search_path = public as $$
  select (value #>> '{}')::timestamptz from public.branch_settings where key = 'last_sync' and app.is_member()
$$;
revoke execute on function public.last_sync() from anon, public;
grant  execute on function public.last_sync() to authenticated;
