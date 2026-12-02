-- =====================================================================
-- 온담 AI — 0012: 학년부장 → 민원대응팀 + Level 기준 재정비 (2026-12-02 사용자 결정)
--
-- 교육부 「학교민원 처리 매뉴얼」(초·중등교육법 제37조, 2026.10.29 시행) 반영.
-- 문의는 계속 담임에게 간다(학부모와 선생님의 소통 창구). 민원 성격의 문의는 민원대응팀이 함께 보거나 넘겨받는다.
--
-- 1) 역할 MANAGER 의 뜻을 "학년부장(학년 단위)" → "민원대응팀(학교 단위)" 으로 바꾼다.
--    (enum 값 이름 'MANAGER' 는 그대로 둔다 — 예전 함수·정책 본문이 이 이름을 쓰므로)
--    manager_grades 는 더 쓰지 않는다. 민원대응팀은 같은 학교의 모든 문의(공유받은 것)를 본다.
-- 2) Level 2(민원)·Level 3(관리자 총괄 필요)으로 분류된 문의는 민원대응팀에 자동으로 함께 보인다.
--    auto_share_team(case) — 서버(secret 키)만. 문의 상태는 그대로(담임에게 계속 "미확인"), 답변은 계속 담임.
-- 3) [민원대응팀으로 이관] transfer_case(case, note) — 담임만. 이관하면 답변을 민원대응팀이 맡고 담임은 보기만 한다.
-- 4) risk_assessments.flags  — Level 3 사유 (특이민원 후보 유형·법적/중대 사안)
--    risk_assessments.repeat_count — 같은 사안이 몇 번째 전달인지 (매뉴얼: 답변 후 같은 민원 3회 이상 → 특이민원 후보)
-- 5) 학교 통계에 특이민원 후보·이관 건수를 더한다.
--
-- 0011 다음에 실행한다. Supabase 대시보드 → SQL Editor 에 전체를 붙여넣고 실행. 여러 번 실행해도 된다.
-- =====================================================================

-- ---------- 4) 분류 칸 ----------
alter table public.risk_assessments add column if not exists flags text[] not null default '{}';
alter table public.risk_assessments add column if not exists repeat_count int not null default 1;
alter table public.risk_assessments drop constraint if exists risk_assessments_flags_check;
alter table public.risk_assessments add constraint risk_assessments_flags_check check (
  flags <@ array[
    'SPECIAL_LANGUAGE',     -- 특이민원 후보: 욕설·모욕·협박·성희롱
    'SPECIAL_REPEAT',       -- 특이민원 후보: 답변 후 같은 요구 3회 이상
    'SPECIAL_UNDUE',        -- 특이민원 후보: 교사 개인 배상·사적 부탁·법적 의무 아닌 일 강요
    'SPECIAL_PERSONNEL',    -- 특이민원 후보: 담임 교체·징계 등 인사 요구
    'SPECIAL_INTERFERENCE', -- 특이민원 후보: 평가·과제·생활지도 등 교육활동에 대한 지나친 간섭
    'LEGAL_CLAIM',          -- 법적·중대: 아동학대·폭력·성폭력 주장
    'LEGAL_ACTION',         -- 법적·중대: 고소·소송·언론 제보 언급
    'PROCEEDING'            -- 법적·중대: 소송·행정심판 등 절차 진행 중
  ]::text[]
);
alter table public.risk_assessments drop constraint if exists risk_assessments_repeat_count_check;
alter table public.risk_assessments add constraint risk_assessments_repeat_count_check check (repeat_count >= 1);

-- ---------- 3) 이관 칸 ----------
alter table public.cases add column if not exists transferred_at timestamptz; -- 민원대응팀으로 이관한 때
alter table public.cases add column if not exists transferred_by uuid references public.profiles (id);

-- ---------- 1) 민원대응팀이 볼 수 있는 학교 자료: 학교 전체 (학급 자료 포함) ----------
create or replace function public.can_read_document(p_school uuid, p_scope text, p_class uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_school = public.my_school_id() and (
    p_scope in ('SCHOOL', 'LEGAL')
    or public.my_role() in ('ADMIN', 'MANAGER')
    or public.teaches_class(p_class)
    or exists (select 1 from public.students s where s.class_id = p_class and public.is_parent_of(s.id))
  )
$$;

-- 같은 학교의 민원대응팀(MANAGER) 전원에게 배정한다. 배정된 사람 수를 돌려준다.
create or replace function public.assign_team(p_case_id uuid, p_school uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_added int;
begin
  insert into public.assignments (case_id, assignee_id, kind)
  select p_case_id, p.id, 'ESCALATION'
  from public.profiles p
  where p.school_id = p_school and p.role = 'MANAGER'
  on conflict (case_id, assignee_id) do nothing;
  get diagnostics v_added = row_count;
  return v_added;
end;
$$;
revoke execute on function public.assign_team(uuid, uuid) from public, anon, authenticated;

create or replace function public.team_count(p_case_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.assignments a join public.profiles p on p.id = a.assignee_id
  where a.case_id = p_case_id and p.role = 'MANAGER'
$$;
revoke execute on function public.team_count(uuid) from public, anon, authenticated;

-- ---------- [공유] 담임: 민원대응팀·교장교감 / 민원대응팀: 교장교감 ----------
create or replace function public.escalate_case(p_case_id uuid, p_target text, p_note text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
  v_added int;
  v_note text := btrim(coalesce(p_note, ''));
  v_name text;
begin
  if p_target is null or p_target not in ('MANAGER', 'ADMIN') then
    raise exception '공유 대상이 올바르지 않습니다';
  end if;

  select * into v_case from public.cases where id = p_case_id for update;
  if v_case.id is null then
    raise exception '공유 권한이 없습니다';
  end if;

  if public.is_assigned_to(p_case_id) and public.teaches_student(v_case.student_id) then
    null;  -- 담임: 두 대상 모두 가능
  elsif public.is_escalated_to_me(p_case_id) and public.my_role() = 'MANAGER' then
    if p_target <> 'ADMIN' then
      raise exception '민원대응팀은 교장·교감 선생님께만 공유할 수 있습니다';
    end if;
  else
    raise exception '공유 권한이 없습니다';
  end if;

  if v_case.status not in ('NEW', 'TEACHER_REVIEWING', 'ESCALATED', 'ADMIN_REVIEWING') then
    raise exception '이미 답변한 문의입니다';
  end if;
  if (p_target = 'MANAGER' and v_case.shared_manager_at is not null)
     or (p_target = 'ADMIN' and v_case.shared_admin_at is not null) then
    raise exception '이미 공유한 문의입니다';
  end if;
  if char_length(v_note) > 1000 then
    raise exception '메모는 1000자까지 쓸 수 있습니다';
  end if;

  if p_target = 'MANAGER' then
    v_added := public.assign_team(p_case_id, v_case.school_id);
    if public.team_count(p_case_id) = 0 then
      raise exception '민원대응팀 계정이 없어 공유할 수 없습니다';
    end if;
  else
    insert into public.assignments (case_id, assignee_id, kind)
    select p_case_id, p.id, 'ESCALATION'
    from public.profiles p
    where p.school_id = v_case.school_id and p.role = 'ADMIN'
    on conflict (case_id, assignee_id) do nothing;
    get diagnostics v_added = row_count;
    if v_added = 0 then
      raise exception '학교 관리자 계정이 없어 공유할 수 없습니다';
    end if;
  end if;

  if char_length(v_note) > 0 then
    select display_name into v_name from public.profiles where id = auth.uid();
    insert into public.case_share_notes (case_id, author_id, author_name, target, note)
    values (p_case_id, auth.uid(), coalesce(v_name, '선생님'), p_target, v_note);
  end if;

  update public.cases
  set status = 'ESCALATED',
      escalated_at = coalesce(escalated_at, now()),
      shared_manager_at = case when p_target = 'MANAGER' then now() else shared_manager_at end,
      shared_admin_at = case when p_target = 'ADMIN' then now() else shared_admin_at end
  where id = p_case_id;

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (auth.uid(), 'ESCALATE_CASE_' || p_target, 'cases', p_case_id);
end;
$$;
revoke execute on function public.escalate_case(uuid, text, text) from public, anon;
grant execute on function public.escalate_case(uuid, text, text) to authenticated;

-- ---------- [메모 남기기] 교장·교감 → 담임 / 민원대응팀 ----------
create or replace function public.add_case_note(p_case_id uuid, p_target text, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
  v_note text := btrim(coalesce(p_note, ''));
  v_name text;
begin
  if p_target is null or p_target not in ('TEACHER', 'MANAGER') then
    raise exception '메모 받을 사람이 올바르지 않습니다';
  end if;
  if char_length(v_note) = 0 then
    raise exception '메모 내용을 입력해 주세요';
  end if;
  if char_length(v_note) > 1000 then
    raise exception '메모는 1000자까지 쓸 수 있습니다';
  end if;

  select * into v_case from public.cases where id = p_case_id for update;
  if v_case.id is null
     or public.my_role() is distinct from 'ADMIN'
     or not public.is_escalated_to_me(p_case_id) then
    raise exception '메모 권한이 없습니다';
  end if;

  -- 민원대응팀 앞 메모인데 아직 민원대응팀과 공유되지 않았으면 민원대응팀에도 공유한다
  if p_target = 'MANAGER' and v_case.shared_manager_at is null then
    perform public.assign_team(p_case_id, v_case.school_id);
    if public.team_count(p_case_id) = 0 then
      raise exception '민원대응팀 계정이 없어 메모를 남길 수 없습니다';
    end if;
    update public.cases set shared_manager_at = now() where id = p_case_id;
    insert into public.audit_logs (actor_id, action, target_table, target_id)
    values (auth.uid(), 'ESCALATE_CASE_MANAGER', 'cases', p_case_id);
  end if;

  select display_name into v_name from public.profiles where id = auth.uid();
  insert into public.case_share_notes (case_id, author_id, author_name, target, note)
  values (p_case_id, auth.uid(), coalesce(v_name, '교장·교감 선생님'), p_target, v_note);

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (auth.uid(), 'NOTE_CASE_' || p_target, 'cases', p_case_id);
end;
$$;
revoke execute on function public.add_case_note(uuid, text, text) from public, anon;
grant execute on function public.add_case_note(uuid, text, text) to authenticated;

-- ---------- 2) Level 2·3 → 민원대응팀 자동 공유 (서버만) ----------
create or replace function public.auto_share_team(p_case_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
begin
  select * into v_case from public.cases where id = p_case_id for update;
  if v_case.id is null then
    return false;
  end if;
  -- 분류 결과가 정말 Level 2 이상인지 DB 가 다시 본다 (부르는 쪽을 그대로 믿지 않는다)
  if not exists (select 1 from public.risk_assessments where case_id = p_case_id and level >= 2) then
    return false;
  end if;
  if v_case.shared_manager_at is not null then
    return false;  -- 이미 민원대응팀과 공유됨
  end if;

  perform public.assign_team(p_case_id, v_case.school_id);
  if public.team_count(p_case_id) = 0 then
    return false;  -- 학교에 민원대응팀 계정이 없음
  end if;

  update public.cases
  set escalated_at = coalesce(escalated_at, now()),
      shared_manager_at = now()
  where id = p_case_id;

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (null, 'AUTO_SHARE_TEAM', 'cases', p_case_id);
  return true;
end;
$$;
revoke execute on function public.auto_share_team(uuid) from public, anon, authenticated;
grant execute on function public.auto_share_team(uuid) to service_role;

-- ---------- 3) [민원대응팀으로 이관] 담임만, 답변 전, 한 번 ----------
create or replace function public.transfer_case(p_case_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
  v_note text := btrim(coalesce(p_note, ''));
  v_name text;
begin
  select * into v_case from public.cases where id = p_case_id for update;
  if v_case.id is null
     or not public.is_assigned_to(p_case_id)
     or not public.teaches_student(v_case.student_id) then
    raise exception '이관 권한이 없습니다';
  end if;
  if v_case.status not in ('NEW', 'TEACHER_REVIEWING', 'ESCALATED', 'ADMIN_REVIEWING') then
    raise exception '이미 답변한 문의입니다';
  end if;
  if v_case.transferred_at is not null then
    raise exception '이미 민원대응팀으로 이관한 문의입니다';
  end if;
  if char_length(v_note) > 1000 then
    raise exception '메모는 1000자까지 쓸 수 있습니다';
  end if;

  perform public.assign_team(p_case_id, v_case.school_id);
  if public.team_count(p_case_id) = 0 then
    raise exception '민원대응팀 계정이 없어 이관할 수 없습니다';
  end if;

  if char_length(v_note) > 0 then
    select display_name into v_name from public.profiles where id = auth.uid();
    insert into public.case_share_notes (case_id, author_id, author_name, target, note)
    values (p_case_id, auth.uid(), coalesce(v_name, '담임 선생님'), 'MANAGER', v_note);
  end if;

  -- 민원대응팀이 아직 열어 보지 않았으므로 "공유됨" 상태로 둔다 (받은 사람별 열람은 assignments.viewed_at)
  update public.cases
  set status = 'ESCALATED',
      transferred_at = now(),
      transferred_by = auth.uid(),
      escalated_at = coalesce(escalated_at, now()),
      shared_manager_at = coalesce(shared_manager_at, now()),
      teacher_viewed_at = coalesce(teacher_viewed_at, now())
  where id = p_case_id;

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (auth.uid(), 'TRANSFER_CASE_TEAM', 'cases', p_case_id);
end;
$$;
revoke execute on function public.transfer_case(uuid, text) from public, anon;
grant execute on function public.transfer_case(uuid, text) to authenticated;

-- ---------- [답변 보내기] 담임(이관 전) 또는 민원대응팀(이관 후) ----------
create or replace function public.reply_to_case(p_case_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
  v_body text := btrim(coalesce(p_body, ''));
  v_name text;
  v_reply_id uuid;
  v_homeroom boolean;
begin
  select * into v_case from public.cases where id = p_case_id for update;
  if v_case.id is null then
    raise exception '답변 권한이 없습니다';
  end if;

  v_homeroom := public.is_assigned_to(p_case_id) and public.teaches_student(v_case.student_id);
  if v_case.transferred_at is null then
    if not v_homeroom then
      raise exception '답변 권한이 없습니다';
    end if;
  else
    if v_homeroom then
      raise exception '민원대응팀으로 이관한 문의는 민원대응팀이 답변합니다';
    end if;
    if not (public.is_escalated_to_me(p_case_id) and public.my_role() = 'MANAGER') then
      raise exception '답변 권한이 없습니다';
    end if;
  end if;

  if v_case.status not in ('NEW', 'TEACHER_REVIEWING', 'ESCALATED', 'ADMIN_REVIEWING') then
    raise exception '이미 답변한 문의입니다';
  end if;
  if char_length(v_body) = 0 then
    raise exception '답변 내용을 입력해 주세요';
  end if;
  if char_length(v_body) > 4000 then
    raise exception '답변은 4000자까지 쓸 수 있습니다';
  end if;

  select display_name into v_name from public.profiles where id = auth.uid();

  insert into public.case_replies (case_id, author_id, author_name, body)
  values (p_case_id, auth.uid(), coalesce(v_name, case when v_homeroom then '담임 선생님' else '민원대응팀' end), v_body)
  returning id into v_reply_id;

  update public.cases
  set status = 'RESOLVED',
      teacher_viewed_at = case when v_homeroom then coalesce(teacher_viewed_at, now()) else teacher_viewed_at end
  where id = p_case_id;

  update public.assignments set viewed_at = coalesce(viewed_at, now())
  where case_id = p_case_id and assignee_id = auth.uid();

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (auth.uid(), 'REPLY_CASE', 'cases', p_case_id);

  return v_reply_id;
end;
$$;
revoke execute on function public.reply_to_case(uuid, text) from public, anon;
grant execute on function public.reply_to_case(uuid, text) to authenticated;

-- ---------- 5) 학교 통계: 특이민원 후보·이관 건수 추가 ----------
create or replace function public.school_stats(p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_school uuid := public.my_school_id();
  v jsonb;
begin
  if public.my_role() is distinct from 'ADMIN' then
    raise exception '교장·교감 선생님만 볼 수 있습니다';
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
