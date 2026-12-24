-- 온담 AI: 업무함 목록의 "새 메모" 표시 (2026-12-24 사용자 요청)
--
-- 지금까지는 "처음 연 때"(assignments.viewed_at)만 남아서, 한 번 열어 본 문의에 나중에 온 메모가 새것인지 알 수 없었다.
-- assignments.last_viewed_at = 그 사람이 마지막으로 연 때. 그 뒤에 나에게 온 메모가 있으면 화면이 "새 메모"로 표시한다.
-- 권한은 그대로: assignments 는 자기 배정만 읽을 수 있다(0001). 다른 사람이 언제 열었는지는 보이지 않는다.
--
-- 실행: Supabase SQL Editor 에 전체를 붙여넣고 Run (여러 번 실행해도 안전). 0003·0004 를 다시 실행하면 이 파일도 다시 실행한다.

alter table public.assignments add column if not exists last_viewed_at timestamptz;

-- 예전에 연 문의: 열람 기록에서 마지막으로 연 때를 채운다 (이미 읽은 메모가 새 메모로 보이지 않게)
update public.assignments a
set last_viewed_at = coalesce(
  (select max(l.created_at) from public.audit_logs l
   where l.action = 'VIEW_CASE' and l.actor_id = a.assignee_id and l.target_id = a.case_id),
  a.viewed_at)
where a.last_viewed_at is null;

-- 열람: 0004 와 같고 last_viewed_at 만 더 남긴다
create or replace function public.open_case(p_case_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_student uuid;
begin
  select student_id into v_student from public.cases where id = p_case_id;
  if v_student is null then
    raise exception '열람 권한이 없습니다';
  end if;

  if public.is_assigned_to(p_case_id) and public.teaches_student(v_student) then
    update public.cases
    set status = case when status = 'NEW' then 'TEACHER_REVIEWING'::public.case_status else status end,
        teacher_viewed_at = coalesce(teacher_viewed_at, now())
    where id = p_case_id;

  elsif public.is_escalated_to_me(p_case_id) then
    update public.cases set status = 'ADMIN_REVIEWING'
    where id = p_case_id and status = 'ESCALATED';

  else
    raise exception '열람 권한이 없습니다';
  end if;

  update public.assignments set viewed_at = coalesce(viewed_at, now()), last_viewed_at = now()
  where case_id = p_case_id and assignee_id = auth.uid();

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (auth.uid(), 'VIEW_CASE', 'cases', p_case_id);
end;
$$;
