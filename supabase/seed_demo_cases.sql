-- =====================================================================
-- 온담 AI — 시연용 예시 문의 (가상 데이터) — 2026-12-02
--
-- 시연 직전 순서: ① demo_reset.sql (시험 데이터 지우기) → ② 이 파일 (예시 문의 넣기)
-- parent2(3학년 3반)·parent3(1학년 1반)에게만 예시를 넣는다. parent1 은 비워 둔다(생방송 시연용 — 반복 문의로 잡히지 않게).
-- 담임·민원대응팀·교장·교감 목록과 교장·교감 학교 통계가 자연스럽게 채워진다.
--
-- 들어가는 것 (날짜는 실행한 때 기준 며칠 전으로 넣어 "이번 주·이번 달" 통계에도 보이게 함)
--   상담만 종료(학교에 전달 안 됨) 3건, 진행 중 상담 1건
--   문의 11건: Level 1 상담 3 · Level 2 민원 5 · Level 3 3
--     (Level 2·3 → 민원대응팀 자동 공유, Level 3 → 교장·교감에게도 자동 공유 — 0013)
--     - 숙제 양 조절 요구 3회 (1·2회 Level 2 답변 완료 → 3회째 특이민원 후보(반복) Level 3)
--     - 담임 교체 요구 2회 (특이민원 후보, 1회째 담임이 민원대응팀으로 이관·민원대응팀 답변 / 2회째 반복 표시)
--     - 수업 중 공개적 지도 방식에 대한 요청(Level 2), 아이가 사라지고 싶다고 한 일의 상담(Level 1 — 민원이 아니라 상담) 등
--     답변 완료·학부모 확인, 이관, 미확인 등 상태를 고루
-- 모든 내용은 가상이다. Supabase 대시보드 → SQL Editor 에 전체를 붙여넣고 [Run]. 결과 표에 넣은 건수가 나온다.
-- 0012_complaint_team.sql·0013_level3_admin_auto_share.sql·seed_admin.sql·seed_grade1.sql 을 먼저 실행해 두어야 한다.
-- =====================================================================

create or replace function pg_temp.demo_case(
  p_email text, p_days numeric,
  p_topic text, p_facts text, p_interp text, p_unknowns text, p_requests text, p_guidance text,
  p_status text,                 -- NEW / TEACHER_REVIEWING / ESCALATED / RESOLVED / CLOSED
  p_level int, p_category text, p_subject text, p_reason text,
  p_flags text[] default '{}', p_signals text[] default '{}', p_teacher_claim boolean default false,
  p_team boolean default false, p_admin boolean default false, p_transfer_note text default null,
  p_reply text default null, p_reply_by_team boolean default false,
  p_repeat_of uuid default null, p_repeat_count int default 1
) returns uuid language plpgsql as $f$
declare
  v_parent uuid := (select id from auth.users where email = p_email);
  v_student uuid; v_school uuid; v_class uuid; v_teacher uuid; v_team uuid;
  v_conv uuid; v_case uuid;
  t timestamptz := now() - make_interval(secs => (p_days * 86400)::int);
  v_summary jsonb := jsonb_build_object('topic', p_topic, 'facts', p_facts, 'interpretation', p_interp,
                                        'unknowns', p_unknowns, 'requests', p_requests, 'guidance', p_guidance);
  v_viewed boolean := p_status <> 'NEW';
  v_replied boolean := p_reply is not null;
begin
  select sr.student_id, s.school_id, s.class_id into v_student, v_school, v_class
  from public.student_relations sr join public.students s on s.id = sr.student_id
  where sr.parent_id = v_parent limit 1;
  select tc.teacher_id into v_teacher from public.teacher_classes tc where tc.class_id = v_class and tc.is_homeroom limit 1;
  select p.id into v_team from public.profiles p where p.school_id = v_school and p.role = 'MANAGER' limit 1;

  insert into public.conversations (school_id, parent_id, student_id, status, summary_draft, created_at, updated_at)
  values (v_school, v_parent, v_student, 'CASE_CREATED', v_summary, t - interval '25 minutes', t)
  returning id into v_conv;
  insert into public.messages (conversation_id, role, content, created_at) values
    (v_conv, 'parent', p_facts || ' ' || p_requests, t - interval '24 minutes'),
    (v_conv, 'assistant', '많이 신경 쓰이셨겠어요. 말씀해 주신 내용을 차분히 정리해 볼게요. 조금 더 여쭤봐도 될까요?', t - interval '23 minutes');
  insert into public.consent_logs (conversation_id, parent_id, decision, summary_snapshot, created_at)
  values (v_conv, v_parent, 'CONSENTED', v_summary, t);

  insert into public.cases (school_id, conversation_id, parent_id, student_id, final_summary, status, created_at,
                            teacher_viewed_at, escalated_at, shared_manager_at, shared_admin_at,
                            transferred_at, transferred_by, parent_confirmed_at)
  values (v_school, v_conv, v_parent, v_student, v_summary, p_status::public.case_status, t,
          case when v_viewed then t + interval '3 hours' end,
          case when p_team or p_admin then t + interval '1 minute' end,
          case when p_team then t + interval '1 minute' end,
          case when p_admin then t + interval '1 minute' end,
          case when p_transfer_note is not null then t + interval '4 hours' end,
          case when p_transfer_note is not null then v_teacher end,
          case when p_status = 'CLOSED' then t + interval '1 day' end)
  returning id into v_case;

  insert into public.assignments (case_id, assignee_id, kind, created_at, viewed_at)
  values (v_case, v_teacher, 'HOMEROOM', t, case when v_viewed then t + interval '3 hours' end);
  if p_team then
    insert into public.assignments (case_id, assignee_id, kind, created_at, viewed_at)
    select v_case, p.id, 'ESCALATION', t + interval '1 minute',
           case when v_replied or p_transfer_note is not null then t + interval '5 hours' end
    from public.profiles p where p.school_id = v_school and p.role = 'MANAGER'
    on conflict (case_id, assignee_id) do nothing;
  end if;
  if p_admin then
    insert into public.assignments (case_id, assignee_id, kind, created_at, viewed_at)
    select v_case, p.id, 'ESCALATION', t + interval '1 minute',
           case when v_replied then t + interval '6 hours' end
    from public.profiles p where p.school_id = v_school and p.role = 'ADMIN'
    on conflict (case_id, assignee_id) do nothing;
  end if;

  if p_transfer_note is not null then
    insert into public.case_share_notes (case_id, author_id, author_name, target, note, created_at)
    select v_case, v_teacher, p.display_name, 'MANAGER', p_transfer_note, t + interval '4 hours'
    from public.profiles p where p.id = v_teacher;
  end if;

  if v_replied then
    insert into public.case_replies (case_id, author_id, author_name, body, created_at)
    select v_case, p.id, p.display_name, p_reply, t + interval '1 day' - interval '2 hours'
    from public.profiles p where p.id = case when p_reply_by_team then v_team else v_teacher end;
  end if;

  insert into public.risk_assessments (case_id, level, llm_level, category, high_risk, rule_signals, reason,
                                       repeat_of, repeat_has_reply, repeat_new_facts, subject, teacher_claim, flags, repeat_count,
                                       created_at, updated_at)
  values (v_case, p_level, p_level, p_category, false, p_signals, p_reason,
          p_repeat_of, p_repeat_of is not null, case when p_repeat_of is not null then false end,
          p_subject, p_teacher_claim, p_flags, p_repeat_count, t, t);
  return v_case;
end;
$f$;

create or replace function pg_temp.demo_closed(p_email text, p_days numeric, p_text text, p_status text default 'CLOSED_AI')
returns void language plpgsql as $f$
declare
  v_parent uuid := (select id from auth.users where email = p_email);
  v_student uuid; v_school uuid; v_conv uuid;
  t timestamptz := now() - make_interval(secs => (p_days * 86400)::int);
begin
  select sr.student_id, s.school_id into v_student, v_school
  from public.student_relations sr join public.students s on s.id = sr.student_id where sr.parent_id = v_parent limit 1;
  insert into public.conversations (school_id, parent_id, student_id, status, created_at, updated_at)
  values (v_school, v_parent, v_student, p_status::public.conversation_status, t, t + interval '10 minutes') returning id into v_conv;
  insert into public.messages (conversation_id, role, content, created_at) values
    (v_conv, 'parent', p_text, t),
    (v_conv, 'assistant', '말씀해 주셔서 고마워요. 학교 자료를 바탕으로 안내해 드릴게요.', t + interval '1 minute');
  if p_status = 'CLOSED_AI' then
    insert into public.consent_logs (conversation_id, parent_id, decision, created_at) values (v_conv, v_parent, 'DECLINED', t + interval '10 minutes');
  end if;
end;
$f$;

create temp table if not exists _demo_seed (what text, n int);
truncate _demo_seed;

do $$
declare
  v_p2 uuid := (select id from auth.users where email = 'parent2@example.com');
  v_p3 uuid := (select id from auth.users where email = 'parent3@example.com');
  v_first uuid; v_h1 uuid; v_h2 uuid;
begin
  if v_p2 is null or v_p3 is null then
    raise exception 'parent2·parent3 계정이 없습니다. seed_test.sql·seed_grade1.sql 을 먼저 실행해 주세요.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'cases' and column_name = 'transferred_at') then
    raise exception '0012_complaint_team.sql 을 먼저 실행해 주세요.';
  end if;
  if to_regprocedure('public.auto_share_admin(uuid)') is null then
    raise exception '0013_level3_admin_auto_share.sql 을 먼저 실행해 주세요.';
  end if;
  if not exists (select 1 from public.profiles where role = 'MANAGER' and display_name = '민원대응팀') then
    raise exception '민원대응팀 계정(admin2)이 없습니다. seed_admin.sql 을 먼저 실행해 주세요.';
  end if;
  if exists (select 1 from public.cases where parent_id in (v_p2, v_p3))
     or exists (select 1 from public.conversations where parent_id in (v_p2, v_p3)) then
    raise exception 'parent2·parent3 에 이미 상담·문의가 있습니다. demo_reset.sql 을 먼저 실행해 주세요. (아무것도 넣지 않았습니다)';
  end if;

  -- ---------- 상담만 종료 / 진행 중 (통계용) ----------
  perform pg_temp.demo_closed('parent2@example.com', 9, '체험학습 신청서는 언제까지 내야 하나요?');
  perform pg_temp.demo_closed('parent3@example.com', 5, '이번 주 급식표는 어디서 볼 수 있나요?');
  perform pg_temp.demo_closed('parent2@example.com', 1.5, '방과후 수업 신청 기간이 언제예요?');
  perform pg_temp.demo_closed('parent3@example.com', 0.3, '아이가 받아쓰기를 어려워하는데 집에서 어떻게 도와주면 좋을까요?', 'ACTIVE');
  insert into _demo_seed values ('상담만 종료 · 진행 중 상담', 4);

  -- ---------- parent2 (3학년 3반) ----------
  perform pg_temp.demo_case('parent2@example.com', 12,
    '쉬는 시간에 혼자 지내는 것 같은 아이의 학교생활 상담',
    '학부모는 아이가 요즘 쉬는 시간에 혼자 있는 때가 많다고 말한다고 함.',
    '학부모는 아이가 친구 관계에서 외로움을 느끼는 것은 아닌지 걱정하심.',
    '교실에서 아이가 실제로 어떻게 지내는지는 대화에서 확인되지 않음.',
    '학교에서 본 아이의 모습을 알려 주시고 살펴봐 주시기를 원하심.',
    '공감하고 상황을 여쭈었으며, 따로 안내한 기준은 없음.',
    'CLOSED', 1, 'GENERAL', 'PEER', '친구 관계에 대한 걱정으로 학교생활 모습을 알고 싶어 하는 상담 요청.',
    p_reply => '안녕하세요, 3학년 3반 담임입니다. 말씀 듣고 이번 주 쉬는 시간을 살펴보니 아이가 책 읽기를 좋아해 혼자 있는 때가 있지만, 모둠 활동에서는 친구들과 잘 어울리고 있습니다. 점심시간에 함께 놀 수 있는 놀이를 반 전체에 안내해 보겠습니다. 궁금한 점은 언제든 말씀해 주세요.');

  perform pg_temp.demo_case('parent2@example.com', 8,
    '수업 중 공개적 지도 방식에 대한 요청',
    '아이는 수업 중에 친구와 떠들었다가 반 친구들 앞에서 크게 혼났다고 함. 학부모는 다음부터는 아이를 따로 불러서 지도해 주셨으면 좋겠다고 함.',
    '학부모는 아이가 많은 친구들 앞에서 혼나서 크게 창피해하고 위축되었을까 봐 걱정하고 안타까워하심.',
    '당시 교실의 정확한 상황과 선생님의 지도 이유는 대화에서 나오지 않았어요.',
    '다음부터는 아이를 공개적으로 혼내지 말고 따로 불러서 지도해 주시기를 원하심.',
    '학생생활지도 기준 자료에 따라 정당한 생활지도인지는 당시 상황을 확인해야 한다고 안내함.',
    'RESOLVED', 2, 'COMPLAINT', 'GUIDANCE', '교사의 공개적인 지도 방식에 대한 불만과 지도 방식 변경을 요청하는 민원.',
    p_team => true,
    p_reply => '안녕하세요, 3학년 3반 담임입니다. 그날 수업 중 여러 번 주의를 준 뒤 이름을 불러 지도했는데, 아이가 친구들 앞에서 창피했을 마음을 미처 살피지 못했습니다. 내일 아이와 따로 이야기 나누며 마음을 살피겠습니다. 앞으로 비슷한 일이 있으면 되도록 따로 불러 지도하겠습니다.');

  -- 같은 요구(숙제 양 조절)를 답변 뒤에도 세 번 전달 → 세 번째는 특이민원 후보(반복) Level 3, 민원대응팀·교장·교감 자동 공유
  v_h1 := pg_temp.demo_case('parent2@example.com', 15,
    '숙제 양을 줄여 달라는 요청',
    '학부모는 아이가 숙제 때문에 밤 10시가 넘어서 잔다고 함.',
    '학부모는 아이가 지쳐 학교생활에도 영향이 있을까 걱정하심.',
    '반 전체 숙제 양과 다른 아이들의 상황은 대화에서 확인되지 않음.',
    '숙제 양을 조금 줄여 주시기를 원하심.',
    '3학년 3반 학급 운영 안내에 따라 숙제가 너무 오래 걸리면 알림장에 적어 달라는 기준을 안내함.',
    'CLOSED', 2, 'COMPLAINT', 'LEARNING', '숙제 양 조절을 요청하는 학급 운영 관련 민원.',
    p_team => true,
    p_reply => '안녕하세요, 3학년 3반 담임입니다. 숙제는 하루 30분 안에 끝낼 수 있는 양을 기준으로 내고 있습니다. 아이가 오래 걸리는 날은 알림장에 적어 주시면 양을 조절하겠습니다.');
  v_h2 := pg_temp.demo_case('parent2@example.com', 7,
    '숙제 양 조절 다시 요청',
    '학부모는 지난번 답변 이후에도 아이가 숙제 때문에 늦게 잔다고 함.',
    '학부모는 달라진 것이 없다고 느끼심.',
    '대화에서 새로 확인된 사실은 없음.',
    '숙제 양을 줄여 주시기를 다시 원하심.',
    '이전 문의에 학교 답변이 있었다는 점을 짚고, 해결되지 않은 부분을 여쭘.',
    'RESOLVED', 2, 'COMPLAINT', 'LEARNING', '이미 답변을 받은 숙제 양 조절 요청을 새로운 사실 없이 다시 전달함.',
    p_team => true, p_repeat_of => v_h1, p_repeat_count => 2,
    p_reply => '안녕하세요, 3학년 3반 담임입니다. 지난번 말씀 이후 숙제 양을 확인해 보니 반 평균 25분 정도였습니다. 아이가 오래 걸리는 과목을 알려 주시면 따로 살펴보겠습니다.');
  perform pg_temp.demo_case('parent2@example.com', 0.4,
    '숙제 양 조절 세 번째 요청',
    '학부모는 두 번 답변을 받았지만 아이의 숙제 양이 여전히 많다고 함.',
    '학부모는 학교가 요구를 들어주지 않아 답답하다고 느끼심.',
    '대화에서 새로 확인된 사실은 없음.',
    '숙제 양을 줄여 주시기를 다시 원하심.',
    '이전 문의에 학교 답변이 있었다는 점을 짚고, 학교민원 처리 원칙 자료를 바탕으로 같은 민원이 반복되면 학교가 종결할 수 있다는 점을 안내함.',
    'NEW', 3, 'ADMIN_REVIEW', 'LEARNING', '답변을 받은 같은 요구를 새로운 사실 없이 세 번째 전달함.',
    p_flags => array['SPECIAL_REPEAT'],
    p_team => true, p_admin => true, p_repeat_of => v_h2, p_repeat_count => 3);

  v_first := pg_temp.demo_case('parent2@example.com', 6,
    '담임 교체 요구',
    '학부모는 아이가 수업 시간에 여러 번 지적을 받았다고 말한다고 함.',
    '학부모는 담임 선생님을 더 이상 신뢰할 수 없다고 느끼심.',
    '실제 수업 상황과 지도 내용은 대화에서 확인되지 않음.',
    '담임 선생님을 교체해 주시기를 원하심.',
    '공감하고 상황을 여쭈었으며, 학교민원 처리 원칙 자료를 안내함.',
    'RESOLVED', 3, 'ADMIN_REVIEW', 'GUIDANCE', '담임 교체를 요구하는 인사 관련 요구로 학교장 총괄이 필요한 사안.',
    p_flags => array['SPECIAL_PERSONNEL'], p_signals => array['DISCIPLINE'],
    p_team => true, p_admin => true, p_transfer_note => '담임 교체 요구라 제가 직접 답하기 어려워요. 학교 차원에서 답변 부탁드립니다.',
    p_reply => '안녕하세요, 학교 민원대응팀입니다. 말씀해 주신 걱정은 담임 선생님과 함께 확인했습니다. 담임 배정은 학교 운영 계획에 따라 정해지는 사항이라 교체 요청은 받아들이기 어려운 점 양해 부탁드립니다. 수업 중 지도와 관련해 궁금한 점이 있으시면 상담 일정을 잡아 함께 이야기 나누겠습니다.',
    p_reply_by_team => true);

  perform pg_temp.demo_case('parent2@example.com', 0.8,
    '담임 교체 다시 요구',
    '학부모는 지난번 답변을 받았지만 여전히 담임 선생님을 바꿔 주기를 바란다고 함.',
    '학부모는 학교가 요구를 들어주지 않아 답답하다고 느끼심.',
    '대화에서 새로 확인된 사실은 없음.',
    '담임 선생님을 교체해 주시기를 다시 원하심.',
    '학교민원 처리 원칙 자료를 바탕으로 인사 관련 요구는 학교가 거부하거나 종결할 수 있는 민원이라고 안내함.',
    'NEW', 3, 'ADMIN_REVIEW', 'GUIDANCE', '이미 답변을 받은 담임 교체 요구를 새로운 사실 없이 다시 전달함.',
    p_flags => array['SPECIAL_PERSONNEL'], p_signals => array['DISCIPLINE'],
    p_team => true, p_admin => true, p_repeat_of => v_first, p_repeat_count => 2);

  perform pg_temp.demo_case('parent2@example.com', 0.2,
    '준비물 공지를 조금 더 일찍 해 달라는 건의',
    '학부모는 준비물 안내가 전날 저녁에 와서 준비하기 어렵다고 함.',
    '학부모는 맞벌이라 미리 알면 좋겠다고 느끼심.',
    '준비물 공지 시점을 정하는 학급 사정은 대화에서 확인되지 않음.',
    '준비물을 이틀 전에 알려 주시기를 원하심.',
    '공감하고 상황을 여쭈었으며, 따로 안내한 기준은 없음.',
    'NEW', 2, 'COMPLAINT', 'SCHOOL_LIFE', '학급 운영 방식의 개선을 요청하는 건의 민원.',
    p_team => true);
  insert into _demo_seed values ('parent2 문의 (3학년 3반)', 8);

  -- ---------- parent3 (1학년 1반) ----------
  perform pg_temp.demo_case('parent3@example.com', 10,
    '받아쓰기를 어려워하는 아이의 학습 상담',
    '학부모는 아이가 받아쓰기 연습을 힘들어하고 자신감이 떨어졌다고 함.',
    '학부모는 아이가 공부에 흥미를 잃을까 걱정하심.',
    '학교에서 아이의 받아쓰기 모습은 대화에서 확인되지 않음.',
    '학교에서의 모습과 집에서 도울 방법을 알려 주시기를 원하심.',
    '1학년 1반 학급 운영 안내에 따라 받아쓰기는 주 1회 10문장이라고 안내함.',
    'CLOSED', 1, 'GENERAL', 'LEARNING', '자녀의 학습 적응에 대한 상담 요청.',
    p_reply => '안녕하세요, 1학년 1반 담임입니다. 아이는 받침 있는 글자를 조금 어려워하지만 매주 조금씩 나아지고 있어요. 집에서는 하루 3문장씩 소리 내어 읽고 써 보는 정도면 충분합니다. 칭찬을 많이 해 주시면 큰 힘이 될 거예요.');

  perform pg_temp.demo_case('parent3@example.com', 2.5,
    '체육 시간에 다친 일에 대한 설명 요청',
    '학부모는 아이가 체육 시간에 넘어져 무릎이 까졌다고 들었다고 함.',
    '학부모는 학교에서 연락을 받지 못해 서운하다고 느끼심.',
    '당시 수업 상황과 보건실 처치 여부는 대화에서 확인되지 않음.',
    '다친 경위와 처치 내용을 알려 주시기를 원하심.',
    '공감하고 상황을 여쭈었으며, 따로 안내한 기준은 없음.',
    'TEACHER_REVIEWING', 2, 'COMPLAINT', 'SAFETY', '수업 중 다친 일에 대한 사실 확인과 설명을 요구하는 민원.',
    p_team => true);

  perform pg_temp.demo_case('parent3@example.com', 0.5,
    '아이가 사라지고 싶다고 말한 일에 대한 상담 요청',
    '학부모는 아이가 어젯밤 학교 가기 싫고 사라지고 싶다고 말했다고 함.',
    '학부모는 매우 걱정하고 계심.',
    '학교에서 힘든 일이 있었는지는 대화에서 확인되지 않음.',
    '학교에서 아이를 살펴 주시고 상담해 주시기를 원하심.',
    '안전이 걱정되는 이야기가 있어 긴급 연락처(109 등)를 먼저 안내함.',
    'NEW', 1, 'GENERAL', 'SAFETY', '아이가 사라지고 싶다고 말한 일로 학교에서의 모습을 살펴 달라는 상담 요청. 아이의 마음 상태를 먼저 살필 필요가 있음.');
  insert into _demo_seed values ('parent3 문의 (1학년 1반)', 3);
end;
$$;

select what as "넣은 것", n as "건수" from _demo_seed;
