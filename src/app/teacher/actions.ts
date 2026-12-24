"use server";

import { requireRole } from "@/lib/auth";
import { draftTeacherReply, draftUsesDocuments } from "@/lib/ai/reply-draft";
import { geminiFailMessage } from "@/lib/ai/gemini";
import { searchCaseDocs } from "@/lib/case-docs";
import { REPLY_MAX, type NoteTarget, type ShareTarget } from "@/lib/cases";
import { chunkBody } from "@/lib/documents";
import { parseSummary } from "@/lib/summary";

// 교사 업무함의 서버 함수. 전부 "로그인한 교사 권한(RLS)"으로 동작한다.
// 답변 저장·상태 변경은 DB 함수(reply_to_case / escalate_case / transfer_case)가 권한을 다시 확인한다.
// MANAGER = 민원대응팀 (학교 단위, 2026-12-02 학년부장에서 바뀜 — 0012)

// docs: 초안을 쓸 때 AI 가 받은 학교 자료 (선생님이 원문을 확인할 수 있게), usedPrevious: 이전 답변도 봤는지
export type DraftResult =
  | { ok: true; draft: string; docs: { id: string; title: string }[]; usedPrevious: boolean }
  | { ok: false; error: string };
export type TeacherActionResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f-]{36}$/i;

// [AI 답변 초안] 학부모가 확인한 요약(final_summary) + 관련 학교 자료 + 같은 사안의 이전 문의·답변을 AI 에 넘긴다.
// 전부 부르는 사람의 권한(RLS)으로 읽는다. 대화 원문은 교사 권한으로 읽을 수도 없고, 공유 메모·AI 분류는 넣지 않는다.
// 초안은 저장하지 않고 화면의 입력칸에만 넣는다.
export async function generateReplyDraft(caseId: string): Promise<DraftResult> {
  const { supabase, profile } = await requireRole(["TEACHER", "MANAGER"]);
  if (!UUID.test(caseId)) return { ok: false, error: "문의를 찾을 수 없어요." };

  const { data } = await supabase.from("cases").select("final_summary, students(name, class_id)").eq("id", caseId).maybeSingle();
  const summary = parseSummary(data?.final_summary);
  if (!data || !summary) return { ok: false, error: "문의를 찾을 수 없어요." };
  // 아이 이름은 AI 에 보내지 않는다 (요약에 들어 있으면 "아이"로 바꿔서 보냄)
  const student = data.students as unknown as { name: string; class_id: string } | null;

  try {
    const { data: risk } = await supabase.from("risk_assessments").select("*").eq("case_id", caseId).maybeSingle();
    // 자료·이전 문의를 못 찾아도(검색 혼잡 등) 초안은 요약만으로 쓴다
    const [found, previous] = await Promise.all([
      draftUsesDocuments(risk)
        ? searchCaseDocs(supabase, caseId, summary, student?.class_id ?? null, {
            scopes: ["SCHOOL", "CLASS"],
            // 숙제·받아쓰기·준비물 기준은 학급 안내에 있는데 검색 점수가 기준에 아슬아슬하게 못 미친다 (0.67 안팎, 2026-12-24)
            withClassGuide: ["LEARNING", "SCHOOL_LIFE"].includes(risk?.subject),
          }).catch((e) => {
            console.error("[reply-draft docs]", e instanceof Error ? e.message : e);
            return [];
          })
        : [],
      risk?.repeat_of ? previousCase(supabase, risk.repeat_of) : null,
    ]);
    const draft = await draftTeacherReply(summary, profile.display_name, student?.name ?? null, {
      documents: found.map((d) => ({ title: d.title, content: chunkBody(d.content) })),
      previous,
    });
    const docs = [...new Map(found.map((d) => [d.documentId, { id: d.documentId, title: d.title }])).values()];
    return { ok: true, draft, docs, usedPrevious: !!previous?.replies.length };
  } catch (e) {
    console.error("[reply-draft]", e instanceof Error ? e.message : e);
    return { ok: false, error: geminiFailMessage(e) };
  }
}

// 분류 AI 가 "같은 사안"이라고 본 이전 문의와 그때 보낸 답변. 내가 볼 수 있는 문의일 때만 나온다.
async function previousCase(supabase: Awaited<ReturnType<typeof requireRole>>["supabase"], previousId: string) {
  const { data } = await supabase
    .from("cases")
    .select("final_summary, case_replies(body, created_at)")
    .eq("id", previousId)
    .maybeSingle();
  const summary = parseSummary(data?.final_summary);
  if (!data || !summary) return null;
  const replies = ((data.case_replies ?? []) as { body: string; created_at: string }[])
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((r) => r.body.slice(0, 600));
  return { summary, replies };
}

// [답변 보내기] → Case 상태 RESOLVED (DB 함수 reply_to_case)
export async function sendReply(caseId: string, body: string): Promise<TeacherActionResult> {
  const { supabase } = await requireRole(["TEACHER", "MANAGER"]);
  if (!UUID.test(caseId)) return { ok: false, error: "문의를 찾을 수 없어요." };
  const text = body.trim();
  if (!text) return { ok: false, error: "답변 내용을 입력해 주세요." };
  if (text.length > REPLY_MAX) return { ok: false, error: `답변은 ${REPLY_MAX}자까지 쓸 수 있어요.` };

  const { error } = await supabase.rpc("reply_to_case", { p_case_id: caseId, p_body: text });
  if (error) {
    console.error("[reply_to_case]", error.message);
    if (error.message.includes("이미 답변")) return { ok: false, error: "이미 답변한 문의예요. 화면을 새로 고쳐 주세요." };
    if (error.message.includes("이관한 문의")) return { ok: false, error: "민원대응팀으로 이관한 문의예요. 답변은 민원대응팀이 보내요." };
    return { ok: false, error: "답변을 보내지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}

// [추가 답변 보내기] 보낸 답변 아래에 덧붙인다 (DB 함수 add_case_reply, 0019). 학부모가 확인하기 전까지, 2번까지.
export async function addReply(caseId: string, body: string): Promise<TeacherActionResult> {
  const { supabase } = await requireRole(["TEACHER", "MANAGER"]);
  if (!UUID.test(caseId)) return { ok: false, error: "문의를 찾을 수 없어요." };
  const text = body.trim();
  if (!text) return { ok: false, error: "답변 내용을 입력해 주세요." };
  if (text.length > REPLY_MAX) return { ok: false, error: `답변은 ${REPLY_MAX}자까지 쓸 수 있어요.` };

  const { error } = await supabase.rpc("add_case_reply", { p_case_id: caseId, p_body: text });
  if (error) {
    console.error("[add_case_reply]", error.message);
    if (error.message.includes("마무리한")) return { ok: false, error: "학부모님이 방금 답변을 확인하고 마무리했어요. 화면을 새로 고쳐 주세요." };
    if (error.message.includes("2번까지")) return { ok: false, error: "추가 답변은 2번까지 보낼 수 있어요." };
    return { ok: false, error: "추가 답변을 보내지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}

// [관리자와 공유] → Case 상태 ESCALATED (DB 함수 escalate_case)
//   담임: MANAGER(민원대응팀) 또는 ADMIN(교장·교감) / 민원대응팀: ADMIN 만
//   note: 받는 선생님께 남기는 메모(선택). 교직원만 보고 학부모에게는 보이지 않는다.
export async function escalateCase(caseId: string, target: ShareTarget, note = ""): Promise<TeacherActionResult> {
  const { supabase } = await requireRole(["TEACHER", "MANAGER"]);
  if (!UUID.test(caseId)) return { ok: false, error: "문의를 찾을 수 없어요." };
  if (target !== "MANAGER" && target !== "ADMIN") return { ok: false, error: "공유 대상을 골라 주세요." };
  const memo = note.trim();
  if (memo.length > 1000) return { ok: false, error: "메모는 1000자까지 쓸 수 있어요." };

  const { error } = await supabase.rpc("escalate_case", { p_case_id: caseId, p_target: target, p_note: memo || null });
  if (error) {
    console.error("[escalate_case]", error.message);
    if (error.message.includes("민원대응팀 계정이 없어")) return { ok: false, error: "민원대응팀이 등록되어 있지 않아 공유할 수 없어요." };
    if (error.message.includes("관리자 계정이 없어")) return { ok: false, error: "교장·교감 선생님 계정이 등록되어 있지 않아 공유할 수 없어요." };
    if (error.message.includes("교장·교감 선생님께만")) return { ok: false, error: "민원대응팀은 교장·교감 선생님께만 공유할 수 있어요." };
    if (error.message.includes("이미")) return { ok: false, error: "이미 공유했거나 답변한 문의예요. 화면을 새로 고쳐 주세요." };
    return { ok: false, error: "관리자와 공유하지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}

// [메모 남기기] 공유받은 문의에 메모를 남긴다 (DB 함수 add_case_note, 0016·0018).
//   교장·교감 → 담임(TEACHER)·민원대응팀(MANAGER) / 민원대응팀 → 담임·교장교감(ADMIN, 이미 공유된 문의만)
//   담임 → 민원대응팀·교장교감 (이미 공유된 상대만)
// 교장·교감이 쓰는 민원대응팀 앞 메모는 아직 민원대응팀과 공유되지 않은 문의라면 민원대응팀에도 공유된다.
export async function addCaseNote(caseId: string, target: NoteTarget, note: string): Promise<TeacherActionResult> {
  const { supabase, profile } = await requireRole(["ADMIN", "MANAGER", "TEACHER"]);
  if (!UUID.test(caseId)) return { ok: false, error: "문의를 찾을 수 없어요." };
  if (!["TEACHER", "MANAGER", "ADMIN"].includes(target) || target === profile.role) return { ok: false, error: "메모 받을 선생님을 골라 주세요." };
  const memo = note.trim();
  if (!memo) return { ok: false, error: "메모 내용을 입력해 주세요." };
  if (memo.length > 1000) return { ok: false, error: "메모는 1000자까지 쓸 수 있어요." };

  const { error } = await supabase.rpc("add_case_note", { p_case_id: caseId, p_target: target, p_note: memo });
  if (error) {
    console.error("[add_case_note]", error.message);
    if (error.message.includes("민원대응팀 계정이 없어")) return { ok: false, error: "민원대응팀이 등록되어 있지 않아요." };
    return { ok: false, error: "메모를 남기지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}

// [민원대응팀으로 이관] 담임만, 답변 전, 한 번 (DB 함수 transfer_case, 0012).
// 이관하면 학부모님께 보내는 답변은 민원대응팀이 쓰고, 담임은 계속 내용을 볼 수 있다. note: 민원대응팀께 남기는 메모(선택).
export async function transferCase(caseId: string, note = ""): Promise<TeacherActionResult> {
  const { supabase } = await requireRole(["TEACHER"]);
  if (!UUID.test(caseId)) return { ok: false, error: "문의를 찾을 수 없어요." };
  const memo = note.trim();
  if (memo.length > 1000) return { ok: false, error: "메모는 1000자까지 쓸 수 있어요." };

  const { error } = await supabase.rpc("transfer_case", { p_case_id: caseId, p_note: memo || null });
  if (error) {
    console.error("[transfer_case]", error.message);
    if (error.message.includes("민원대응팀 계정이 없어")) return { ok: false, error: "민원대응팀이 등록되어 있지 않아 이관할 수 없어요." };
    if (error.message.includes("이미")) return { ok: false, error: "이미 이관했거나 답변한 문의예요. 화면을 새로 고쳐 주세요." };
    return { ok: false, error: "이관하지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}
