-- =====================================================================
-- 온담 AI — 1학년 테스트 계정 (내부 테스트·시연용, 가상 인물) — 2026-11-29
--
-- 실행 전에 Supabase 대시보드 → Authentication → Users → "Add user" 에서
-- 아래 3개 이메일로 사용자를 만든다. ("Auto Confirm User" 체크)
--   parent3@example.com   학부모  (자녀: 이서윤, 1학년 1반)
--   teacher3@example.com  1학년 1반 담임
--   admin3@example.com    1학년 부장 선생님 (MANAGER, 1학년 담당)
-- 그다음 이 파일 전체를 SQL Editor 에서 실행한다.
-- seed_test.sql·seed_admin.sql(0004 포함)을 먼저 실행해 두어야 한다. 여러 번 실행해도 된다.
-- 결과 표에 3개 계정이 나오면 성공.
-- =====================================================================

do $$
declare
  v_school uuid := (
    select p.school_id from public.profiles p
    join auth.users u on u.id = p.id
    where u.email = 'teacher1@example.com'
  );
  v_p3 uuid := (select id from auth.users where email = 'parent3@example.com');
  v_t3 uuid := (select id from auth.users where email = 'teacher3@example.com');
  v_m1 uuid := (select id from auth.users where email = 'admin3@example.com');
  v_c11 uuid;
  v_s1 uuid;
begin
  if v_p3 is null or v_t3 is null or v_m1 is null then
    raise exception '먼저 Authentication → Users 에서 parent3·teacher3·admin3 @example.com 사용자 3명을 만들어 주세요.';
  end if;
  if v_school is null then
    raise exception 'seed_test.sql 을 먼저 실행해 주세요.';
  end if;
  if to_regclass('public.manager_grades') is null then
    raise exception '0004_manager_escalation.sql 을 먼저 실행해 주세요.';
  end if;

  -- 반 (이미 있으면 그대로)
  insert into public.classes (school_id, grade, class_no) values (v_school, 1, 1) on conflict (school_id, grade, class_no) do nothing;
  select id into v_c11 from public.classes where school_id = v_school and grade = 1 and class_no = 1;

  -- 학생 (같은 반에 같은 이름이 있으면 그대로)
  select id into v_s1 from public.students where class_id = v_c11 and name = '이서윤';
  if v_s1 is null then
    insert into public.students (school_id, class_id, name) values (v_school, v_c11, '이서윤') returning id into v_s1;
  end if;

  -- 계정 (이미 있으면 이름·역할만 맞춘다)
  insert into public.profiles (id, school_id, role, display_name) values
    (v_p3, v_school, 'PARENT',  '이서윤 학부모'),
    (v_t3, v_school, 'TEACHER', '1학년 1반 담임'),
    (v_m1, v_school, 'MANAGER', '1학년 부장 선생님')
  on conflict (id) do update set role = excluded.role, display_name = excluded.display_name;

  insert into public.student_relations (parent_id, student_id) values (v_p3, v_s1) on conflict do nothing;
  insert into public.teacher_classes (teacher_id, class_id, is_homeroom) values (v_t3, v_c11, true) on conflict do nothing;
  insert into public.manager_grades (manager_id, grade) values (v_m1, 1) on conflict do nothing;
end;
$$;

select u.email as "계정", p.role as "역할", p.display_name as "이름",
       coalesce(
         (select string_agg(cl.grade || '학년 ' || cl.class_no || '반 ' || st.name, ', ')
            from public.student_relations sr join public.students st on st.id = sr.student_id join public.classes cl on cl.id = st.class_id
            where sr.parent_id = p.id),
         (select string_agg(cl.grade || '학년 ' || cl.class_no || '반 담임', ', ')
            from public.teacher_classes tc join public.classes cl on cl.id = tc.class_id where tc.teacher_id = p.id),
         (select string_agg(grade::text || '학년 담당', ', ') from public.manager_grades where manager_id = p.id)
       ) as "담당·자녀"
from public.profiles p join auth.users u on u.id = p.id
where u.email in ('parent3@example.com', 'teacher3@example.com', 'admin3@example.com')
order by p.role, u.email;
