-- 029: 팀별·지점 전체 유지율 (지점 관리 · 우리 팀 탭)
--   기준은 010과 같음: 생보 · 기준회차 1~18회차 · 모집분 = 보험료×20 · 유지분 = 지금 '정상'인 계약 보험료×20
--   사람별로 돌려주고 팀·지점 합계는 앱에서 더함 (유지분 합 ÷ 모집분 합). SM은 우리 팀, 지점장·운영자는 전체
create or replace function public.retention_board()
returns table (member_id uuid, name text, grade text, team_id uuid, team text, policies int, raised bigint, kept bigint, rate numeric)
language sql stable security definer set search_path = public as $$
  with x as (
    select p.recruiter_id mid, p.premium::bigint prem, p.status
    from public.policies p
    where p.kind = 'life' and coalesce(p.premium, 0) > 0
      and p.status not in ('철회', '청약철회', '취소', '반송', '미결')
      and ((extract(year from age(date_trunc('month', app.kst_today()), date_trunc('month', coalesce(p.contract_date, p.receipt_date)))) * 12
           + extract(month from age(date_trunc('month', app.kst_today()), date_trunc('month', coalesce(p.contract_date, p.receipt_date)))))::int + 1) between 1 and 18
  )
  select pr.id, pr.name, pr.grade, pr.team_id, t.name,
         count(x.mid)::int, coalesce(sum(x.prem * 20), 0)::bigint,
         coalesce(sum(x.prem * 20) filter (where x.status = '정상'), 0)::bigint,
         case when coalesce(sum(x.prem), 0) = 0 then null
              else round(100.0 * coalesce(sum(x.prem) filter (where x.status = '정상'), 0) / sum(x.prem), 1) end
  from public.profiles pr
  left join public.teams t on t.id = pr.team_id
  left join x on x.mid = pr.id
  where pr.active and pr.grade in ('FC', 'ASM', 'SM') and app.can_see(pr.id)
    and (app.is_bm() or pr.team_id = (select team_id from public.profiles where id = auth.uid()))
  group by pr.id, pr.name, pr.grade, pr.team_id, t.name
$$;
revoke execute on function public.retention_board() from public, anon;
grant execute on function public.retention_board() to authenticated;
