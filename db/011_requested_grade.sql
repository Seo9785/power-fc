-- 011: 가입 신청 때 직급 선택 (FC / SM / 지점장(BM) / 총무(스태프))
--      신청 직급은 '요청'일 뿐, 실제 직급은 승인할 때 정해짐.
--      SM·BM·총무 신청은 운영자(서정원)만 승인할 수 있고, FC 신청은 그 팀 SM도 승인 가능.
alter table public.profiles add column if not exists requested_grade text
  check (requested_grade in ('FC', 'SM', 'BM', '스태프'));

create or replace function app.guard_profile_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if app.is_owner() then return new; end if;
  if new.id is distinct from auth.uid() then raise exception '본인 계정만 가입 신청할 수 있어요'; end if;
  new.requested_grade := coalesce(new.requested_grade, 'FC');
  if new.requested_grade in ('BM', '스태프') then new.team_id := null; end if;
  new.active := false; new.grade := 'FC'; new.is_owner := false; new.can_sync := false;
  new.approved_at := null; new.approved_by := null; new.asm_id := null; new.rookie := false;
  return new;
end $$;

-- 승인: FC 이외 직급 신청은 운영자만
create or replace function app.guard_profile_approve() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or app.is_owner() then return new; end if;
  if new.active and not old.active and coalesce(old.requested_grade, 'FC') <> 'FC' then
    raise exception 'SM·지점장·총무 가입은 운영자(서정원)만 승인할 수 있어요';
  end if;
  if new.requested_grade is distinct from old.requested_grade and not (old.id = auth.uid() and not old.active) then
    raise exception '신청 직급은 본인만(승인 전) 바꿀 수 있어요';
  end if;
  return new;
end $$;
drop trigger if exists guard_profile_approve on public.profiles;
create trigger guard_profile_approve before update on public.profiles for each row execute function app.guard_profile_approve();
