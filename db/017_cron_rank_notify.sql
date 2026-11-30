-- 017: 랭킹 알림 예약 (한국시간 12:00 = UTC 03:00)
--   화 12:00 위클리 / 1일 12:00 먼슬리 / 15일 12:00 먼슬리 확정
--   예약 호출 비밀값은 push_config 에서 바로 읽어 보냄 (밖으로 나가지 않음)
create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function app.call_rank_notify(p_kind text) returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://kiyirpyqcophryhzdsfy.supabase.co/functions/v1/rank-notify',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select v from public.push_config where k = 'cron_secret')),
    body := jsonb_build_object('kind', p_kind),
    timeout_milliseconds := 60000)
$$;
revoke execute on function app.call_rank_notify(text) from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname in ('pf_rank_weekly', 'pf_rank_monthly', 'pf_rank_monthly_final');
select cron.schedule('pf_rank_weekly',        '0 3 * * 2',  $$select app.call_rank_notify('weekly')$$);
select cron.schedule('pf_rank_monthly',       '0 3 1 * *',  $$select app.call_rank_notify('monthly')$$);
select cron.schedule('pf_rank_monthly_final', '0 3 15 * *', $$select app.call_rank_notify('monthly_final')$$);
