-- 022: 총무 계정 에즈 표에는 계약종류·CANP·담당FC·접수일 칸이 없음 → 그런 칸은 기존 값을 지킨다
--   r.kind_guess = true  : 계약종류를 보험사 이름으로 추정 → 기존 kind 가 있으면 유지
--   r.canp_source='keep' : CANP 칸 없음 → 기존 CANP(에즈·환산율·수정) 유지, 없으면 0
--   r.owner 없음         : 담당 FC 칸 없음 → 기존 담당 유지 (새 계약은 모집인)
--   r.receipt_date 없음  : 기존 접수일 유지 (새 계약은 계약일)
create or replace function app.resolve_canp(p_kind text, p_product text, p_premium int, p_date date, p_canp int, p_src text,
                                            o_canp int, o_src text, out canp int, out src text)
language plpgsql stable security definer set search_path = public as $$
begin
  if o_src = 'manual' then canp := o_canp; src := 'manual'; return; end if;
  if coalesce(p_canp, 0) > 0 then canp := p_canp; src := case when p_src = 'rate' then 'rate' else 'az' end; return; end if;
  if p_src = 'keep' and coalesce(o_canp, 0) > 0 then canp := o_canp; src := coalesce(o_src, 'az'); return; end if;
  if o_src = 'rate' and coalesce(o_canp, 0) > 0 then canp := o_canp; src := 'rate'; return; end if;
  canp := 0; src := 'none';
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
    rec := app.member_by_az_name(r->>'recruiter');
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
                                      contractor_name, source, synced_at)
    values (own, rec, r->>'insurer', r->>'policy_no', r->>'kind', r->>'product', (r->>'premium')::int, c.canp, c.src,
            case when c.src = 'rate' then coalesce(nullif(r->>'canp_note', ''), old.canp_note) when c.src = 'manual' then old.canp_note else old.canp_note end,
            (r->>'contract_date')::date, coalesce((r->>'receipt_date')::date, (r->>'contract_date')::date), r->>'status', null,
            (r->>'paid_count')::int, r->>'last_paid_month', coalesce((r->>'unpaid_count')::int, 0), r->>'contractor', 'az', now())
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
      unpaid_count = excluded.unpaid_count, contractor_name = excluded.contractor_name, synced_at = now();
    if was then n_upd := n_upd + 1; else n_ins := n_ins + 1; end if;
  end loop;
  insert into public.branch_settings(key, value) values ('last_sync', to_jsonb(now()))
    on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'unknown_names', unknown);
end $$;
revoke execute on function public.sync_policies(jsonb) from anon, public;
grant  execute on function public.sync_policies(jsonb) to authenticated;
