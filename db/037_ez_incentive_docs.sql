-- 037: 에즈 '제휴사시책공지' 시책표(시상안) 자동 수집
--  동기화 PC(az.py)가 에즈 게시판의 새 첨부(PDF·그림)를 받아 Storage 'ez-docs' 에 올리고 여기 한 줄씩 남김.
--  서버 함수(daily-notify, action incentive_parse)가 Claude로 표를 읽어 incentives 에 '자동 등록'(config.auto=true, config.src_doc=이 id).
--  같은 보험사·종류·기간에 사람이 직접 등록한 시책이 있으면 자동 등록은 넣지 않음(사람이 넣은 것이 우선).
create table if not exists public.ez_incentive_docs (
  id          uuid primary key default gen_random_uuid(),
  ez_key      text not null unique,                 -- 에즈 글 번호 + 첨부 번호 (같은 파일을 두 번 넣지 않게)
  category    text not null default '',             -- 생명보험 / 손해보험 / 일반 …
  post_title  text not null default '',
  posted_at   timestamptz,                          -- 글 작성일
  file_name   text not null default '',
  file_at     timestamptz,                          -- 첨부를 올린 시각 (같은 글에 계속 추가됨)
  month       text not null default '',             -- 적용월 'YYYY-MM' (제목에서)
  storage_path text,                                -- Storage 'ez-docs' 안 경로 (원본 보기)
  mime        text not null default '',
  size        int not null default 0,
  pages       int not null default 1,                -- PDF 쪽수 (몇 쪽씩 나눠 읽음)
  body        text not null default '',             -- 글 본문 (진행 기간·대상 안내가 들어 있는 경우가 있어 같이 읽음)
  status      text not null default 'new' check (status in ('new', 'parsed', 'manual', 'skip', 'error')),
  n_items     int not null default 0,               -- 자동 등록된 시책 수
  note        text not null default '',             -- 읽은 결과 요약 / 실패 이유
  parsed_at   timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.ez_incentive_docs add column if not exists pages int not null default 1;
create index if not exists ez_incentive_docs_month on public.ez_incentive_docs (month, file_at desc);
alter table public.ez_incentive_docs enable row level security;
grant select, insert, update, delete on public.ez_incentive_docs to authenticated;
drop policy if exists ezdoc_read on public.ez_incentive_docs;
create policy ezdoc_read on public.ez_incentive_docs for select to authenticated using (app.is_member() or app.can_sync());
drop policy if exists ezdoc_write on public.ez_incentive_docs;
create policy ezdoc_write on public.ez_incentive_docs for all to authenticated using (app.is_bm() or app.can_sync()) with check (app.is_bm() or app.can_sync());

-- 자동 등록 시책을 원본 문서로 찾기 (다시 읽을 때 지우고 새로 넣음)
create index if not exists incentives_src_doc on public.incentives ((config->>'src_doc'));

-- 원본 파일 보관 (비공개 — 로그인한 지점원만 서명된 주소로 보기)
insert into storage.buckets (id, name, public) values ('ez-docs', 'ez-docs', false) on conflict (id) do nothing;
drop policy if exists ezdocs_read on storage.objects;
create policy ezdocs_read on storage.objects for select to authenticated
  using (bucket_id = 'ez-docs' and (app.is_member() or app.can_sync()));
drop policy if exists ezdocs_write on storage.objects;
create policy ezdocs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'ez-docs' and (app.is_bm() or app.can_sync()));
drop policy if exists ezdocs_update on storage.objects;
create policy ezdocs_update on storage.objects for update to authenticated
  using (bucket_id = 'ez-docs' and (app.is_bm() or app.can_sync()));
