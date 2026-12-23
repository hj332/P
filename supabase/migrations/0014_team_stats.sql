-- =====================================================================
-- 0014: 학교 익명 통계를 민원대응팀(MANAGER)도 볼 수 있게 (2026-12-23 사용자 요청)
--
-- 사용법: Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여넣고 [Run]. 0013 다음. 여러 번 실행해도 안전.
--   - school_stats(p_from, p_to) 의 권한만 넓힌다: 교장·교감(ADMIN) → 교장·교감 + 민원대응팀(MANAGER).
--     세는 내용은 0012 와 같다 (건수만, 자기 학교만. 학생·학부모·학급·내용 없음).
--   - 담임·학부모는 여전히 볼 수 없다.
-- =====================================================================

create or replace function public.school_stats(p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_school uuid := public.my_school_id();
  v jsonb;
begin
  if public.my_role() is null or public.my_role() not in ('ADMIN', 'MANAGER') then
    raise exception '교장·교감 선생님과 민원대응팀만 볼 수 있습니다';
  end if;

  with conv as (
    select c.id, c.status, cl.grade
    from public.conversations c
    left join public.students s on s.id = c.student_id
    left join public.classes cl on cl.id = s.class_id
    where c.school_id = v_school
      and (p_from is null or c.created_at >= p_from)
      and (p_to is null or c.created_at < p_to)
      and exists (select 1 from public.messages m where m.conversation_id = c.id and m.role = 'parent')
  ),
  cs as (
    select c.id, c.status, c.escalated_at, c.transferred_at, cl.grade, r.level, r.high_risk, r.repeat_of, r.subject,
           r.case_id as classified,
           coalesce(r.flags && array['SPECIAL_LANGUAGE','SPECIAL_REPEAT','SPECIAL_UNDUE','SPECIAL_PERSONNEL','SPECIAL_INTERFERENCE']::text[], false) as special
    from public.cases c
    join public.students s on s.id = c.student_id
    join public.classes cl on cl.id = s.class_id
    left join public.risk_assessments r on r.case_id = c.id
    where c.school_id = v_school
      and (p_from is null or c.created_at >= p_from)
      and (p_to is null or c.created_at < p_to)
  ),
  grades as (
    select distinct grade from public.classes where school_id = v_school
  ),
  raw as (
    select g.grade,
      (select count(*) from conv where g.grade is null or conv.grade = g.grade) as consultations,
      (select count(*) from conv where (g.grade is null or conv.grade = g.grade) and status = 'CLOSED_AI') as closed_by_ai,
      (select count(*) from conv where (g.grade is null or conv.grade = g.grade)
         and status in ('ACTIVE', 'WAITING_FOR_PARENT', 'SUMMARY_READY', 'CONSENT_PENDING')) as in_progress,
      (select count(*) from cs where g.grade is null or cs.grade = g.grade) as sent,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and escalated_at is not null) as shared,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and transferred_at is not null) as transferred,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and status in ('RESOLVED', 'CLOSED')) as replied,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and level = 1) as l1,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and level = 2) as l2,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and level = 3) as l3,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and high_risk) as high_risk,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and special) as special,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and repeat_of is not null) as repeats,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and classified is null) as unclassified,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and subject = 'PEER') as s_peer,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and subject = 'GUIDANCE') as s_guidance,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and subject = 'LEARNING') as s_learning,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and subject = 'SAFETY') as s_safety,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and subject = 'SCHOOL_LIFE') as s_school_life,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and subject = 'OTHER') as s_other,
      (select count(*) from cs where (g.grade is null or cs.grade = g.grade) and subject is null) as s_none
    from (select null::int as grade union all select grade from grades) g
  ),
  stat as (
    select grade,
      jsonb_build_object(
        'grade', grade,
        'consultations', consultations, 'closedByAi', closed_by_ai, 'inProgress', in_progress,
        'sentToSchool', sent, 'shared', shared, 'transferred', transferred, 'replied', replied,
        'level1', l1, 'level2', l2, 'level3', l3,
        'highRisk', high_risk, 'special', special, 'repeats', repeats, 'unclassified', unclassified,
        'subjects', jsonb_build_object(
          'PEER', s_peer, 'GUIDANCE', s_guidance, 'LEARNING', s_learning,
          'SAFETY', s_safety, 'SCHOOL_LIFE', s_school_life, 'OTHER', s_other,
          'NONE', s_none)
      ) as j
    from raw
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'all', (select j from stat where grade is null),
    'grades', coalesce((select jsonb_agg(j order by grade) from stat where grade is not null), '[]'::jsonb)
  ) into v;
  return v;
end;
$$;
revoke execute on function public.school_stats(timestamptz, timestamptz) from public, anon;
grant execute on function public.school_stats(timestamptz, timestamptz) to authenticated;
