-- 008: 보험금 청구 접수 관리 (주민번호·계좌는 저장하지 않음)
alter table public.claims add column if not exists claimant_name text;     -- 피보험자(청구 대상) 이름
alter table public.claims add column if not exists claim_types text[] default '{}';
alter table public.claims add column if not exists docs jsonb not null default '{}';  -- 구비서류 체크
