-- 024: 가입 신청이 들어오면 운영자 폰으로 알림 (rank-notify 함수의 kind='signup')
create or replace function app.tg_signup_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.active and new.left_at is null then
    perform net.http_post(
      url := 'https://kiyirpyqcophryhzdsfy.supabase.co/functions/v1/rank-notify',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select v from public.push_config where k = 'cron_secret')),
      body := jsonb_build_object('kind', 'signup', 'member_id', new.id),
      timeout_milliseconds := 30000);
  end if;
  return new;
exception when others then return new;   -- 알림 실패해도 가입은 그대로
end $$;
drop trigger if exists signup_push on public.profiles;
create trigger signup_push after insert on public.profiles for each row execute function app.tg_signup_push();
