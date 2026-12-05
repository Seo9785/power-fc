-- 057: 공용 상담자료실 (서정원 2026-12-05, 지점원 의견 "앨범마다 정리할 필요 없이 공용으로")
--  · 누구나(승인된 사람) 좋은 상담자료(이미지·PDF)를 올림 → AI가 주제·제목·요약·키워드를 붙여 자동 분류
--  · 올리기 전에 AI가 고객 개인정보(이름+연락처·주민번호·증권번호 등)가 보이는지 봄 → 보이면 올리지 않음(저장 안 함)
--  · 모두 찾아 보고 카톡으로 바로 보냄(보낸 횟수만 셈). 지우기·주제 고치기는 올린 사람·운영자·지점장·총무
--  · 파일은 Storage 'counsel-docs'(비공개), 볼 때 서명 URL
create table if not exists public.counsel_docs (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (length(title) between 1 and 80),
  summary      text check (length(summary) <= 400),
  topic        text not null default '기타',
  tags         text[] not null default '{}',
  storage_path text not null,
  mime         text,
  file_name    text,
  size         int,
  uploaded_by  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at   timestamptz not null default now(),
  shares       int not null default 0,
  views        int not null default 0
);
create index if not exists counsel_docs_topic on public.counsel_docs (topic, created_at desc);
alter table public.counsel_docs enable row level security;
grant select, insert, update, delete on public.counsel_docs to authenticated;

create or replace function app.can_counsel_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and (is_owner or grade in ('BM', '스태프')))
$$;
grant execute on function app.can_counsel_admin() to authenticated;

drop policy if exists cd_read on public.counsel_docs;
create policy cd_read on public.counsel_docs for select to authenticated using (app.is_member());
drop policy if exists cd_ins on public.counsel_docs;
create policy cd_ins on public.counsel_docs for insert to authenticated with check (uploaded_by = auth.uid() and app.is_member());
drop policy if exists cd_upd on public.counsel_docs;
create policy cd_upd on public.counsel_docs for update to authenticated
  using (uploaded_by = auth.uid() or app.can_counsel_admin()) with check (uploaded_by = auth.uid() or app.can_counsel_admin());
drop policy if exists cd_del on public.counsel_docs;
create policy cd_del on public.counsel_docs for delete to authenticated using (uploaded_by = auth.uid() or app.can_counsel_admin());

-- 보낸·본 횟수만 올림 (누구나)
create or replace function public.counsel_count(p_id uuid, p_kind text) returns void
language sql security definer set search_path = public as $$
  update public.counsel_docs set shares = shares + case when p_kind = 'share' then 1 else 0 end, views = views + case when p_kind = 'view' then 1 else 0 end
   where id = p_id and app.is_member()
$$;
revoke execute on function public.counsel_count(uuid, text) from public, anon;
grant execute on function public.counsel_count(uuid, text) to authenticated;

-- 하루 올리기 제한 (한 사람 30개)
create or replace function app.tg_counsel_rate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (select count(*) from public.counsel_docs where uploaded_by = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception '상담자료는 하루 30개까지 올릴 수 있어요';
  end if;
  return new;
end $$;
drop trigger if exists counsel_rate on public.counsel_docs;
create trigger counsel_rate before insert on public.counsel_docs for each row execute function app.tg_counsel_rate();

insert into storage.buckets (id, name, public) values ('counsel-docs', 'counsel-docs', false) on conflict (id) do nothing;
drop policy if exists counsel_read on storage.objects;
create policy counsel_read on storage.objects for select to authenticated using (bucket_id = 'counsel-docs' and app.is_member());
drop policy if exists counsel_write on storage.objects;
create policy counsel_write on storage.objects for insert to authenticated
  with check (bucket_id = 'counsel-docs' and app.is_member() and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists counsel_delete on storage.objects;
create policy counsel_delete on storage.objects for delete to authenticated
  using (bucket_id = 'counsel-docs' and ((storage.foldername(name))[1] = auth.uid()::text or app.can_counsel_admin()));
