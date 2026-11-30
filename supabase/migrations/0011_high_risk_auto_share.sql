-- =====================================================================
-- 온담 AI — 0011: 고위험 후보 기준 변경 + 교장·교감 자동 공유 + 담임 본인 대상 주장 (2026-11-30 사용자 결정)
--
-- 1) 고위험 후보(high_risk)는 **자해·자살 위험, 위해·협박 예고** 두 가지만.
--    (신체 폭력·성폭력·아동학대 주장은 고위험 후보가 아니라 "Level 3 관리자 검토 필요" + 감지된 표현 표시만)
--    → 예전 분류도 규칙 신호(SELF_HARM·THREAT) 기준으로 다시 맞춘다. 예전 문의는 자동 공유하지 않는다.
-- 2) 고위험 후보로 분류된 문의(학부모가 학교 전달에 동의한 것만)는 교장·교감(ADMIN)에게 자동으로 함께 보인다.
--    auto_share_high_risk(case) — 서버(secret 키)만 부를 수 있다. 분류가 정말 high_risk 인지 DB 가 다시 확인한다.
--    문의 상태는 바꾸지 않는다(담임에게는 계속 "미확인"으로 보이게). 열람은 받은 사람마다 assignments.viewed_at.
-- 3) risk_assessments.teacher_claim — 학부모가 담임(교직원) 본인의 아동학대·폭력·성폭력을 문제 삼는 문의.
--    자동 공유하지 않고 담임 화면에만 "교장·교감 선생님과 공유하면 학교가 함께 대응할 수 있어요" 안내.
-- 4) audit_logs.actor_id 를 비워 둘 수 있게 한다 (자동 공유처럼 사람이 아닌 시스템이 한 일).
--
-- 0010 다음에 실행한다. Supabase 대시보드 → SQL Editor 에 전체를 붙여넣고 실행. 여러 번 실행해도 된다.
-- =====================================================================

alter table public.risk_assessments add column if not exists teacher_claim boolean not null default false;

update public.risk_assessments
set high_risk = (rule_signals && array['SELF_HARM', 'THREAT']::text[])
where high_risk;

alter table public.audit_logs alter column actor_id drop not null;

create or replace function public.auto_share_high_risk(p_case_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_case public.cases;
  v_admins int;
begin
  select * into v_case from public.cases where id = p_case_id for update;
  if v_case.id is null then
    return false;
  end if;
  -- 분류 결과가 정말 고위험 후보인지 DB 가 다시 본다 (부르는 쪽을 그대로 믿지 않는다)
  if not exists (select 1 from public.risk_assessments where case_id = p_case_id and high_risk) then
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
  values (null, 'AUTO_SHARE_ADMIN_HIGH_RISK', 'cases', p_case_id);
  return true;
end;
$$;

revoke execute on function public.auto_share_high_risk(uuid) from public, anon, authenticated;
grant execute on function public.auto_share_high_risk(uuid) to service_role;
