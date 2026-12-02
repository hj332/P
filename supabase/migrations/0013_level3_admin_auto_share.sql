-- =====================================================================
-- 온담 AI — 0013: Level 3 → 교장·교감 자동 공유, "고위험 후보" 구분 없앰 (2026-12-02 사용자 결정)
--
-- 1) Level 3(관리자 총괄 필요)으로 분류된 문의는 교장·교감(ADMIN)에게도 자동으로 함께 보인다.
--    예외 없음 — 담임 본인을 문제 삼는 주장(teacher_claim)만으로 Level 3 이 된 문의도 자동 공유.
--    auto_share_admin(case) — 서버(secret 키)만 부를 수 있다. 분류가 정말 Level 3 인지 DB 가 다시 확인한다.
--    문의 상태는 바꾸지 않는다(담임에게는 계속 "미확인"). 민원대응팀 자동 공유(auto_share_team, 0012)와 따로 부른다.
-- 2) "고위험 후보"(자해·자살 위험, 위해·협박 예고, 0011) 구분을 없앤다.
--    자해·자살은 민원이 아니라 아이 상담이고(학부모 채팅의 긴급 연락처 안내 safety.ts 는 그대로),
--    위해·협박 예고는 특이민원(협박) 또는 폭력 주장으로 Level 3 이 된다.
--    risk_assessments.high_risk 칸은 예전 화면·통계 호환을 위해 남기되 앞으로는 늘 false.
--    auto_share_high_risk 함수는 지운다.
-- 예전 문의는 다시 공유하지 않는다 (시연 데이터는 seed_demo_cases.sql 이 공유 상태까지 넣는다).
--
-- 0012 다음에 실행한다. Supabase 대시보드 → SQL Editor 에 전체를 붙여넣고 실행. 여러 번 실행해도 된다.
-- =====================================================================

update public.risk_assessments set high_risk = false where high_risk;

drop function if exists public.auto_share_high_risk(uuid);

create or replace function public.auto_share_admin(p_case_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
  v_admins int;
begin
  select * into v_case from public.cases where id = p_case_id for update;
  if v_case.id is null then
    return false;
  end if;
  -- 분류 결과가 정말 Level 3 인지 DB 가 다시 본다 (부르는 쪽을 그대로 믿지 않는다)
  if not exists (select 1 from public.risk_assessments where case_id = p_case_id and level >= 3) then
    return false;
  end if;
  if v_case.shared_admin_at is not null then
    return false;  -- 이미 교장·교감과 공유됨
  end if;

  insert into public.assignments (case_id, assignee_id, kind)
  select p_case_id, p.id, 'ESCALATION'
  from public.profiles p
  where p.school_id = v_case.school_id and p.role = 'ADMIN'
  on conflict (case_id, assignee_id) do nothing;

  select count(*) into v_admins
  from public.assignments a join public.profiles p on p.id = a.assignee_id
  where a.case_id = p_case_id and p.role = 'ADMIN';
  if v_admins = 0 then
    return false;  -- 학교에 교장·교감 계정이 없음
  end if;

  update public.cases
  set escalated_at = coalesce(escalated_at, now()),
      shared_admin_at = now()
  where id = p_case_id;

  insert into public.audit_logs (actor_id, action, target_table, target_id)
  values (null, 'AUTO_SHARE_ADMIN_LEVEL3', 'cases', p_case_id);
  return true;
end;
$$;

revoke execute on function public.auto_share_admin(uuid) from public, anon, authenticated;
grant execute on function public.auto_share_admin(uuid) to service_role;
