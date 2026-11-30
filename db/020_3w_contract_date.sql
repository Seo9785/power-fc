-- 020: 3W 는 계약일 기준 (계약일이 없으면 접수일) · 주 = 월~일
create or replace function app.weekly_counts(p_member uuid, p_from date, p_to date)
returns table (week date, cnt int)
language sql stable security definer set search_path = public as $$
  select w::date, coalesce((
           select count(*)::int from public.policies x
           where x.recruiter_id = p_member and x.premium >= 10000
             and x.status in ('정상', '미결')
             and coalesce(x.contract_date, x.receipt_date) between w::date and w::date + 6), 0)
  from generate_series(app.week_start_3w(p_from), app.week_start_3w(p_to), interval '7 day') w
  where app.is_member()
$$;
