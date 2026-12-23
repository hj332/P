-- =====================================================================
-- 0015: 학교 익명 통계 새 화면용 집계 (2026-12-23 사용자 요청)
--
-- 사용법: Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여넣고 [Run]. 0014 다음. 여러 번 실행해도 안전.
--   (이 파일 다음에 0012·0014 를 다시 실행하면 통계 함수가 예전 것으로 돌아가니, 그때는 이 파일을 한 번 더 실행)
-- 1) school_stats(p_from, p_to) 에 항목 추가. 예전 항목·권한(교장·교감 + 민원대응팀)은 그대로.
--    - specials            특이민원 후보 유형별 건수 (한 문의에 유형이 둘 이상일 수 있음)
--    - repeats3            반복 문의 가운데 3번째 이상
--    - transferredWaiting  이관받은 문의 가운데 아직 답변 전
--    - stages              Level 2·3 문의의 처리 단계 (아무도 안 엶 / 확인 중 / 답변 완료)
--    - replyDays           Level 2·3 문의의 답변까지 걸린 날 (전달한 날 기준, 한국 날짜)
--    - now                 "지금" 답변을 기다리는 문의 — 고른 기간과 상관없이 전부 센다 (기간 밖의 밀린 문의를 놓치지 않게)
--                          답변 기한: Level 2 = 7일, Level 3 = 14일 (교육부 매뉴얼 예시, 주말 포함)
-- 2) school_trend(p_weeks) : 최근 N주의 주별(월요일 시작, 한국 시간) AI 상담·학교 전달 건수
-- 둘 다 건수만 돌려준다. 학생·학부모·학급·교사·내용은 없다.
-- =====================================================================

create or replace function public.school_stats(p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_school uuid := public.my_school_id();
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v jsonb;
begin
  if public.my_role() is null or public.my_role() not in ('ADMIN', 'MANAGER') then
    raise exception '교장·교감 선생님과 민원대응팀만 볼 수 있습니다';
  end if;

  with conv as (
    select c.status, cl.grade
    from public.conversations c
    left join public.students s on s.id = c.student_id
    left join public.classes cl on cl.id = s.class_id
    where c.school_id = v_school
      and (p_from is null or c.created_at >= p_from)
      and (p_to is null or c.created_at < p_to)
      and exists (select 1 from public.messages m where m.conversation_id = c.id and m.role = 'parent')
  ),
  every_case as (
    select cl.grade, c.escalated_at, c.transferred_at, r.level, r.high_risk, r.repeat_of, r.repeat_count, r.subject,
      r.case_id as classified,
      coalesce(r.flags, '{}'::text[]) as flags,
      coalesce(r.flags && array['SPECIAL_LANGUAGE','SPECIAL_REPEAT','SPECIAL_UNDUE','SPECIAL_PERSONNEL','SPECIAL_INTERFERENCE']::text[], false) as special,
      c.status in ('RESOLVED', 'CLOSED') as replied,
      c.teacher_viewed_at is not null
        or exists (select 1 from public.assignments a where a.case_id = c.id and a.viewed_at is not null) as opened,
      (select (min(cr.created_at) at time zone 'Asia/Seoul')::date from public.case_replies cr where cr.case_id = c.id)
        - (c.created_at at time zone 'Asia/Seoul')::date as reply_days,
      -- 기한까지 남은 날 (0 = 오늘까지, 음수 = 지남)
      (c.created_at at time zone 'Asia/Seoul')::date + case r.level when 2 then 7 when 3 then 14 end - v_today as days_left,
      (p_from is null or c.created_at >= p_from) and (p_to is null or c.created_at < p_to) as in_period
    from public.cases c
    join public.students s on s.id = c.student_id
    join public.classes cl on cl.id = s.class_id
    left join public.risk_assessments r on r.case_id = c.id
    where c.school_id = v_school
  ),
  scopes as (
    select null::int as grade
    union all
    select distinct cl.grade from public.classes cl where cl.school_id = v_school
  ),
  stat as (
    select g.grade, a.j || b.j || jsonb_build_object('grade', g.grade, 'now', w.j) as j
    from scopes g
    cross join lateral (
      select jsonb_build_object(
        'consultations', count(*),
        'closedByAi', count(*) filter (where x.status = 'CLOSED_AI'),
        'inProgress', count(*) filter (where x.status in ('ACTIVE', 'WAITING_FOR_PARENT', 'SUMMARY_READY', 'CONSENT_PENDING'))
      ) as j
      from conv x
      where g.grade is null or x.grade = g.grade
    ) a
    cross join lateral (
      select jsonb_build_object(
        'sentToSchool', count(*),
        'shared', count(*) filter (where x.escalated_at is not null),
        'transferred', count(*) filter (where x.transferred_at is not null),
        'transferredWaiting', count(*) filter (where x.transferred_at is not null and not x.replied),
        'replied', count(*) filter (where x.replied),
        'level1', count(*) filter (where x.level = 1),
        'level2', count(*) filter (where x.level = 2),
        'level3', count(*) filter (where x.level = 3),
        'highRisk', count(*) filter (where x.high_risk),
        'special', count(*) filter (where x.special),
        'specials', jsonb_build_object(
          'SPECIAL_REPEAT', count(*) filter (where 'SPECIAL_REPEAT' = any (x.flags)),
          'SPECIAL_PERSONNEL', count(*) filter (where 'SPECIAL_PERSONNEL' = any (x.flags)),
          'SPECIAL_LANGUAGE', count(*) filter (where 'SPECIAL_LANGUAGE' = any (x.flags)),
          'SPECIAL_UNDUE', count(*) filter (where 'SPECIAL_UNDUE' = any (x.flags)),
          'SPECIAL_INTERFERENCE', count(*) filter (where 'SPECIAL_INTERFERENCE' = any (x.flags))
        ),
        'repeats', count(*) filter (where x.repeat_of is not null),
        'repeats3', count(*) filter (where x.repeat_of is not null and x.repeat_count >= 3),
        'unclassified', count(*) filter (where x.classified is null),
        'subjects', jsonb_build_object(
          'PEER', count(*) filter (where x.subject = 'PEER'),
          'GUIDANCE', count(*) filter (where x.subject = 'GUIDANCE'),
          'LEARNING', count(*) filter (where x.subject = 'LEARNING'),
          'SAFETY', count(*) filter (where x.subject = 'SAFETY'),
          'SCHOOL_LIFE', count(*) filter (where x.subject = 'SCHOOL_LIFE'),
          'OTHER', count(*) filter (where x.subject = 'OTHER'),
          'NONE', count(*) filter (where x.subject is null)
        ),
        'stages', jsonb_build_object(
          'unopened', count(*) filter (where x.level >= 2 and not x.replied and not x.opened),
          'reviewing', count(*) filter (where x.level >= 2 and not x.replied and x.opened),
          'replied', count(*) filter (where x.level >= 2 and x.replied)
        ),
        'replyDays', jsonb_build_object(
          'd0', count(*) filter (where x.level >= 2 and x.replied and x.reply_days <= 0),
          'd1', count(*) filter (where x.level >= 2 and x.replied and x.reply_days between 1 and 2),
          'd3', count(*) filter (where x.level >= 2 and x.replied and x.reply_days between 3 and 6),
          'd7', count(*) filter (where x.level >= 2 and x.replied and x.reply_days >= 7)
        )
      ) as j
      from every_case x
      where x.in_period and (g.grade is null or x.grade = g.grade)
    ) b
    cross join lateral (
      select jsonb_build_object(
        'waiting', count(*),
        'overdue', count(*) filter (where x.days_left < 0),
        'soon', count(*) filter (where x.days_left between 0 and 3),
        'later', count(*) filter (where x.days_left > 3)
      ) as j
      from every_case x
      where not x.replied and (g.grade is null or x.grade = g.grade)
    ) w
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

create or replace function public.school_trend(p_weeks int default 8) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_school uuid := public.my_school_id();
  v_weeks int := least(greatest(coalesce(p_weeks, 8), 2), 26);
  v_first date := date_trunc('week', now() at time zone 'Asia/Seoul')::date - 7 * (least(greatest(coalesce(p_weeks, 8), 2), 26) - 1);
  v jsonb;
begin
  if public.my_role() is null or public.my_role() not in ('ADMIN', 'MANAGER') then
    raise exception '교장·교감 선생님과 민원대응팀만 볼 수 있습니다';
  end if;

  with weeks as (
    select v_first + 7 * i as week from generate_series(0, v_weeks - 1) i
  ),
  ev as (
    select 'conv' as kind, cl.grade, date_trunc('week', c.created_at at time zone 'Asia/Seoul')::date as week
    from public.conversations c
    left join public.students s on s.id = c.student_id
    left join public.classes cl on cl.id = s.class_id
    where c.school_id = v_school
      and c.created_at >= v_first::timestamp at time zone 'Asia/Seoul'
      and exists (select 1 from public.messages m where m.conversation_id = c.id and m.role = 'parent')
    union all
    select 'case', cl.grade, date_trunc('week', c.created_at at time zone 'Asia/Seoul')::date
    from public.cases c
    join public.students s on s.id = c.student_id
    join public.classes cl on cl.id = s.class_id
    where c.school_id = v_school
      and c.created_at >= v_first::timestamp at time zone 'Asia/Seoul'
  ),
  scopes as (
    select null::int as grade
    union all
    select distinct cl.grade from public.classes cl where cl.school_id = v_school
  ),
  pts as (
    select g.grade, w.week,
      count(ev.week) filter (where ev.kind = 'conv') as consultations,
      count(ev.week) filter (where ev.kind = 'case') as sent
    from scopes g
    cross join weeks w
    left join ev on ev.week = w.week and (g.grade is null or ev.grade = g.grade)
    group by g.grade, w.week
  ),
  lines as (
    select grade, jsonb_agg(jsonb_build_object('week', week, 'consultations', consultations, 'sent', sent) order by week) as j
    from pts group by grade
  )
  select jsonb_build_object(
    'all', (select j from lines where grade is null),
    'grades', coalesce((select jsonb_agg(jsonb_build_object('grade', grade, 'weeks', j) order by grade) from lines where grade is not null), '[]'::jsonb)
  ) into v;
  return v;
end;
$$;
revoke execute on function public.school_trend(int) from public, anon;
grant execute on function public.school_trend(int) to authenticated;
