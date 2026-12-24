-- 온담 AI: 추가 답변 + 통계 숫자 눌러 보기 (2026-12-24 사용자 요청)
--
-- 1) add_case_reply(case, body) : 보낸 답변 아래에 답변을 덧붙인다 (보낸 답변은 고치지 않는다)
--    - 처음 답변을 맡은 쪽만: 이관 전이면 담임, 이관했으면 민원대응팀 (reply_to_case 와 같은 기준)
--    - 답변을 보낸 뒤, 학부모가 [답변 잘 받았어요]를 누르기 전까지 (RESOLVED), 문의당 2번까지
--    - 상태는 그대로 RESOLVED → 학부모 화면에 "답변 도착"이 계속 보인다
-- 2) opened_case_ids() : 나와 공유된 문의 가운데 교직원 누군가가 이미 연 문의
--    통계의 "확인 전 / 확인 중" 숫자(school_stats.stages)와 눌러 본 목록이 서로 맞게 하려고 쓴다.
--
-- 실행: Supabase SQL Editor 에 전체를 붙여넣고 Run (여러 번 실행해도 안전).

create or replace function public.add_case_reply(p_case_id uuid, p_body text) returns uuid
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
  elsif v_homeroom or not (public.is_escalated_to_me(p_case_id) and coalesce(public.my_role() = 'MANAGER', false)) then
    raise exception '답변 권한이 없습니다';
  end if;

  if v_case.status = 'CLOSED' then
    raise exception '학부모님이 이미 확인하고 마무리한 문의입니다';
  end if;
  if v_case.status <> 'RESOLVED' then
    raise exception '먼저 답변을 보낸 뒤에 추가할 수 있습니다';
  end if;
  if (select count(*) from public.case_replies where case_id = p_case_id) >= 3 then
    raise exception '추가 답변은 2번까지 보낼 수 있습니다';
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

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (auth.uid(), 'ADD_REPLY_CASE', 'cases', p_case_id);
  return v_reply_id;
end;
$$;
revoke execute on function public.add_case_reply(uuid, text) from public, anon;
grant execute on function public.add_case_reply(uuid, text) to authenticated;

create or replace function public.opened_case_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select c.id
  from public.cases c
  where public.my_role() in ('ADMIN', 'MANAGER')
    and public.is_escalated_to_me(c.id)
    and (c.teacher_viewed_at is not null
         or exists (select 1 from public.assignments a where a.case_id = c.id and a.viewed_at is not null))
$$;
revoke execute on function public.opened_case_ids() from public, anon;
grant execute on function public.opened_case_ids() to authenticated;
