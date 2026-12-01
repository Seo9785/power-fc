-- 021: 생보사 청구 가상팩스 — ARS 메뉴 순서(지점 공용, 현장에서 고쳐 쓰기)
alter table public.insurer_claim_info add column if not exists ars_menu text;   -- 예: '2,3,1' (쉼표 = 2초 쉬고 누름)
alter table public.insurer_claim_info add column if not exists ars_note text;   -- 예: '주민번호 앞6+# 입력 후 2번 → 문자로 팩스번호 옴'
alter table public.insurer_claim_info add column if not exists ars_by   text;
alter table public.insurer_claim_info add column if not exists ars_at   timestamptz;
drop policy if exists insurer_write on public.insurer_claim_info;
create policy insurer_write on public.insurer_claim_info for all to authenticated
  using (app.is_bm() or app.can_sync()) with check (app.is_bm() or app.can_sync());
insert into public.insurer_claim_info (insurer, needs_personal_fax, call_center, ars_note)
values ('미래에셋생명', true, '1588-0220', '사고보험금 청구용 1회성 가상 팩스번호 발급 메뉴 (메뉴 번호는 처음 통화 때 확인해서 적어 주세요)')
on conflict (insurer) do update set needs_personal_fax = true, call_center = excluded.call_center,
  ars_note = coalesce(public.insurer_claim_info.ars_note, excluded.ars_note);
