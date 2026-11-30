-- 010: 유지율 = 기준회차 1~18회차 계약만 (계약월이 1회차, 오늘이 18회차 이내인 생보 계약)
--      모집분 = 모집보험료 × 20, 유지분 = 지금 '정상' 유지 중인 계약의 보험료 × 20, 유지율 = 유지분 ÷ 모집분
create or replace function app.retention(p_member uuid, p_from date default null, p_to date default null)
returns table (policies int, raised bigint, kept bigint, rate numeric)
language sql stable security definer set search_path = public as $$
  with x as (
    select p.premium::bigint as prem, p.status,
           (extract(year from age(date_trunc('month', current_date), date_trunc('month', coalesce(p.contract_date, p.receipt_date)))) * 12
            + extract(month from age(date_trunc('month', current_date), date_trunc('month', coalesce(p.contract_date, p.receipt_date)))))::int + 1 as nth
    from public.policies p
    where p.recruiter_id = p_member and p.kind = 'life' and coalesce(p.premium, 0) > 0
      and p.status not in ('철회', '청약철회', '취소', '반송', '미결')
      and app.can_see(p_member)
  )
  select count(*)::int, coalesce(sum(prem * 20), 0)::bigint,
         coalesce(sum(prem * 20) filter (where status = '정상'), 0)::bigint,
         case when coalesce(sum(prem), 0) = 0 then null
              else round(100.0 * coalesce(sum(prem) filter (where status = '정상'), 0) / sum(prem), 1) end
  from x where nth between 1 and 18
$$;
