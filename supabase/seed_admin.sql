-- =====================================================================
-- 온담 AI — 테스트 관리자 계정 (가상 인물)
--
-- 실행 전에 Supabase 대시보드 → Authentication → Users → "Add user" 에서 ("Auto Confirm User" 체크)
--   admin1@example.com   교장·교감 선생님 공동 계정 (ADMIN)
--   admin2@example.com   민원대응팀 (MANAGER, 학교 단위 — 2026-12-02 학년부장에서 바뀜)
-- 를 만든다. 그다음 seed_test.sql 과 마이그레이션(0012 까지)을 실행한 뒤 이 파일 전체를 SQL Editor 에서 실행한다.
-- 여러 번 실행해도 된다. (이미 있으면 이름·역할만 아래 값으로 맞춘다)
--
-- 예전 1학년 부장 계정(admin3@example.com)이 있으면 더 쓰지 않도록 "사용 안 함" 교사 계정으로 바꾼다
-- (맡은 반이 없어 아무 문의도 보이지 않는다). 계정 자체를 지우려면 Authentication → Users 에서 직접 지운다.
-- 결과 표에 계정이 나오면 성공.
-- =====================================================================

do $$
declare
  v_admin uuid := (select id from auth.users where email = 'admin1@example.com');
  v_team uuid := (select id from auth.users where email = 'admin2@example.com');
  v_old uuid := (select id from auth.users where email = 'admin3@example.com');
  v_school uuid := (
    select p.school_id from public.profiles p
    join auth.users u on u.id = p.id
    where u.email = 'teacher1@example.com'
  );
begin
  if v_admin is null or v_team is null then
    raise exception '먼저 Authentication → Users 에서 admin1@example.com, admin2@example.com 사용자를 만들어 주세요.';
  end if;
  if v_school is null then
    raise exception 'seed_test.sql 을 먼저 실행해 주세요.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'cases' and column_name = 'transferred_at'
  ) then
    raise exception '0012_complaint_team.sql 을 먼저 실행해 주세요.';
  end if;

  insert into public.profiles (id, school_id, role, display_name)
  values (v_admin, v_school, 'ADMIN', '교장·교감 선생님')
  on conflict (id) do update set role = excluded.role, display_name = excluded.display_name;

  insert into public.profiles (id, school_id, role, display_name)
  values (v_team, v_school, 'MANAGER', '민원대응팀')
  on conflict (id) do update set role = excluded.role, display_name = excluded.display_name;

  -- 학년 담당은 더 쓰지 않는다 (민원대응팀은 학교 전체)
  if to_regclass('public.manager_grades') is not null then
    delete from public.manager_grades where manager_id in (v_team, v_old);
  end if;

  if v_old is not null then
    update public.profiles set role = 'TEACHER', display_name = '사용 안 함 (예전 1학년 부장)'
    where id = v_old;
  end if;
end;
$$;

select u.email as "계정", p.role as "역할", p.display_name as "이름"
from public.profiles p join auth.users u on u.id = p.id
where u.email in ('admin1@example.com', 'admin2@example.com', 'admin3@example.com')
order by u.email;
