-- 온담 AI: 담임도 메모에 답장할 수 있게 (2026-12-24 사용자 요청)
--
-- 지금까지 담임은 관리자의 메모를 읽기만 했다. 이제 이미 공유된 상대에게 메모를 쓸 수 있다.
--   교장·교감  → 담임 / 민원대응팀 (0016 그대로)
--   민원대응팀 → 담임 / 교장·교감 (0016 그대로)
--   담임       → 민원대응팀 / 교장·교감 (둘 다 이미 공유된 상대만)
-- 메모는 교직원만 본다(case_share_notes RLS 그대로). 학부모에게는 보이지 않는다.
--
-- 실행: Supabase SQL Editor 에 전체를 붙여넣고 Run (여러 번 실행해도 안전). 0012·0016 을 다시 실행하면 이 파일도 다시 실행한다.

create or replace function public.add_case_note(p_case_id uuid, p_target text, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
  v_note text := btrim(coalesce(p_note, ''));
  v_name text;
  v_role text := coalesce(public.my_role()::text, '');
begin
  -- 교장·교감 → 담임·민원대응팀 / 민원대응팀 → 담임·교장교감 / 담임 → 민원대응팀·교장교감 (자기 자신에게는 보내지 않는다)
  if p_target is null
     or not ((v_role = 'ADMIN' and p_target in ('TEACHER', 'MANAGER'))
          or (v_role = 'MANAGER' and p_target in ('TEACHER', 'ADMIN'))
          or (v_role = 'TEACHER' and p_target in ('MANAGER', 'ADMIN'))) then
    raise exception '메모 받을 사람이 올바르지 않습니다';
  end if;
  if char_length(v_note) = 0 then
    raise exception '메모 내용을 입력해 주세요';
  end if;
  if char_length(v_note) > 1000 then
    raise exception '메모는 1000자까지 쓸 수 있습니다';
  end if;

  select * into v_case from public.cases where id = p_case_id for update;
  -- 관리자는 공유받은 문의, 담임은 나에게 배정된 우리 반 문의에만 (이관했거나 답변한 뒤에도 메모는 쓸 수 있다)
  if v_case.id is null
     or (v_role in ('ADMIN', 'MANAGER') and not public.is_escalated_to_me(p_case_id))
     or (v_role = 'TEACHER' and not (public.is_assigned_to(p_case_id) and public.teaches_student(v_case.student_id))) then
    raise exception '메모 권한이 없습니다';
  end if;

  -- 담임의 메모는 이미 공유된 상대에게만. 아직이면 [관리자와 공유](escalate_case)로 메모와 함께 공유한다
  if v_role = 'TEACHER' and p_target = 'MANAGER' and v_case.shared_manager_at is null then
    raise exception '민원대응팀과 아직 공유하지 않은 문의입니다';
  end if;

  -- (교장·교감이 쓸 때) 민원대응팀 앞 메모인데 아직 민원대응팀과 공유되지 않았으면 민원대응팀에도 공유한다
  if p_target = 'MANAGER' and v_case.shared_manager_at is null then
    perform public.assign_team(p_case_id, v_case.school_id);
    if public.team_count(p_case_id) = 0 then
      raise exception '민원대응팀 계정이 없어 메모를 남길 수 없습니다';
    end if;
    update public.cases set shared_manager_at = now() where id = p_case_id;
    insert into public.audit_logs (actor_id, action, target_table, target_id)
    values (auth.uid(), 'ESCALATE_CASE_MANAGER', 'cases', p_case_id);
  end if;

  -- 교장·교감 앞 메모는 이미 교장·교감과 공유된 문의만. 아직이면 [교장·교감 선생님께 공유](escalate_case)로 메모와 함께 공유한다
  if p_target = 'ADMIN' and v_case.shared_admin_at is null then
    raise exception '교장·교감 선생님과 아직 공유하지 않은 문의입니다';
  end if;

  select display_name into v_name from public.profiles where id = auth.uid();
  insert into public.case_share_notes (case_id, author_id, author_name, target, note)
  values (p_case_id, auth.uid(), coalesce(v_name, '선생님'), p_target, v_note);

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (auth.uid(), 'NOTE_CASE_' || p_target, 'cases', p_case_id);
end;
$$;
revoke execute on function public.add_case_note(uuid, text, text) from public, anon;
grant execute on function public.add_case_note(uuid, text, text) to authenticated;
