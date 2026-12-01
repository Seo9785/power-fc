-- 027: 동명이인(에즈에 같은 이름·다른 사원번호) 이름만으로는 연결하지 않음 — 사원번호 기준
create or replace function app.name_ambiguous(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select (select count(distinct az_recruiter_emp) from public.policies
          where az_recruiter = p_name and az_recruiter_emp is not null) > 1
$$;
create or replace function app.member_by_az_name(p_name text) returns uuid
language sql stable security definer set search_path = public as $$
  -- 에즈 이름(az_name)이 우선, 없으면 앱 이름. 앱에 같은 이름이 둘 이상이거나 에즈에 동명이인이 있으면 연결하지 않음(null)
  with c as (
    select id from public.profiles
    where left_at is null and regexp_replace(coalesce(nullif(az_name, ''), name), '\s', '', 'g') = regexp_replace(p_name, '\s', '', 'g')
  )
  select case when (select count(*) from c) = 1 and not app.name_ambiguous(p_name) then (select id from c) end
$$;
-- 이미 잘못 붙은 것 정리: 사원번호가 다른 사람 것 / 동명이인인데 사원번호 없이 이름으로 붙은 것
update public.policies p set recruiter_id = null
  from public.profiles pr
  where pr.id = p.recruiter_id and (
        (p.az_recruiter_emp is not null and pr.emp_no is not null and p.az_recruiter_emp <> pr.emp_no)
     or (p.az_recruiter_emp is null and app.name_ambiguous(p.az_recruiter)));
