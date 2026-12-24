"use server";

import { after } from "next/server";
import { requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { classifyCase } from "@/lib/ai/classify";
import { maskChildName } from "@/lib/ai/reply-draft";
import { searchDocuments, searchLegalDocs, type FoundDoc } from "@/lib/doc-search";
import { withDateHint } from "@/lib/today";
import { citedDocs, extractSourceMarker, legalNeeds, type SourceRef } from "@/lib/documents";

// "11월 20일" (한국 시간)
function formatMonthDay(iso: string) {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" }).format(new Date(iso));
}
import { buildCounselorPrompt, ensureFalseReportNotice } from "@/lib/ai/counselor-prompt";
import { generateCounselorReply, geminiFailMessage, type ChatTurn } from "@/lib/ai/gemini";
import { summarizeConversation } from "@/lib/ai/summarize";
import { needsEmergencyNotice, EMERGENCY_NOTICE } from "@/lib/ai/safety";
import { isOpen, parseSummary, splitSummaryMarker, withSummaryFlag } from "@/lib/summary";

// 모든 함수는 "로그인한 학부모 권한(RLS)"으로 동작한다.
// 관리자 키는 AI 답변(role = 'assistant') 저장과, 전달 직후 분류(classifyCase)에서만 쓴다.

// suggestSummary: AI 가 "정리 단계" 표시를 붙인 답변인지 (화면이 정리 제안을 띄우는 기준)
// sources: AI 답변이 근거로 쓴 학교 자료 (근거 카드, 0008)
export type ChatMessage = {
  id: string;
  role: "parent" | "assistant";
  content: string;
  suggestSummary?: boolean;
  sources?: SourceRef[] | null;
};

export type SendResult =
  | { ok: true; conversationId: string; parent: ChatMessage; assistant: ChatMessage; warning?: string }
  | { ok: false; conversationId: string | null; parent: ChatMessage | null; error: string };

export type ActionResult = { ok: true } | { ok: false; error: string };

const MAX_LEN = 2000;
const HISTORY_LIMIT = 40;

type Supa = Awaited<ReturnType<typeof requireRole>>["supabase"];

async function loadOpenConversation(supabase: Supa, conversationId: string) {
  const { data } = await supabase
    .from("conversations")
    .select("id, student_id, status")
    .eq("id", conversationId)
    .maybeSingle();
  if (!data || !isOpen(data.status)) return null;
  return data;
}

async function loadHistory(supabase: Supa, conversationId: string, limit = HISTORY_LIMIT) {
  const { data: rows } = await supabase
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  // 정리 단계 표시는 떼고 넘긴다 (AI 가 이전 표시를 보고 매번 따라 붙이지 않도록)
  const history = ((rows ?? []) as ChatTurn[]).reverse().map((m) => ({ ...m, content: splitSummaryMarker(m.content).text }));
  // Gemini 는 첫 메시지가 사용자(학부모) 쪽이어야 한다.
  while (history.length && history[0].role !== "parent") history.shift();
  return history;
}

// ---------- 메시지 보내기 ----------
export async function sendParentMessage(input: {
  conversationId: string | null;
  studentId: string | null;
  text: string;
}): Promise<SendResult> {
  const { supabase, profile } = await requireRole(["PARENT"]);

  const text = input.text.trim();
  if (!text) return { ok: false, conversationId: input.conversationId, parent: null, error: "내용을 입력해 주세요." };
  if (text.length > MAX_LEN)
    return { ok: false, conversationId: input.conversationId, parent: null, error: `한 번에 ${MAX_LEN}자까지 보낼 수 있어요.` };

  // 답변 준비(자료 검색·지침에 넣을 정보)는 저장과 순서가 상관없으므로 저장하는 동안 함께 한다 (2026-12-23 속도 개선).
  // 저장에 실패하면 준비한 것은 버린다.
  let prepared: Promise<PreparedReply>;

  // 1) 상담 찾기 또는 새로 만들기 (RLS: 본인 상담만, 본인 자녀만)
  let conv: { id: string; student_id: string | null; status?: string } | null = null;
  if (input.conversationId) {
    const [found, before] = await Promise.all([
      loadOpenConversation(supabase, input.conversationId),
      loadHistory(supabase, input.conversationId, HISTORY_LIMIT - 1),
    ]);
    conv = found;
    if (!conv) return { ok: false, conversationId: null, parent: null, error: "이 상담은 이미 끝났어요. 새 상담을 시작해 주세요." };
    prepared = prepareReply(supabase, conv.student_id, [...before, { role: "parent", content: text }]);
  } else {
    prepared = prepareReply(supabase, input.studentId, [{ role: "parent", content: text }]);
    const { data, error } = await supabase
      .from("conversations")
      .insert({ school_id: profile.school_id, parent_id: profile.id, student_id: input.studentId })
      .select("id, student_id")
      .single();
    if (error || !data) return { ok: false, conversationId: null, parent: null, error: "상담을 시작하지 못했어요." };
    conv = data;
  }

  prepared.catch(() => {}); // 아래에서 먼저 끝나도 "처리되지 않은 오류"가 되지 않게 (쓸 때는 replyAndSave 가 다시 기다린다)

  // 요약 확인 중에 다시 이야기를 시작하면 상담 중으로 되돌린다.
  if (conv.status && conv.status !== "ACTIVE") {
    await supabase.rpc("set_conversation_status", { p_conversation_id: conv.id, p_status: "ACTIVE" });
  }

  // 2) 학부모 메시지 저장 (RLS: role = 'parent', 본인 상담, 진행 중일 때만)
  const { data: parentRow, error: insErr } = await supabase
    .from("messages")
    .insert({ conversation_id: conv.id, role: "parent", content: text })
    .select("id, role, content")
    .single();
  if (insErr || !parentRow)
    return { ok: false, conversationId: conv.id, parent: null, error: "메시지를 저장하지 못했어요." };
  const parent = parentRow as ChatMessage;

  // 3~5) AI 답변 받아 저장
  const r = await replyAndSave(conv.id, await prepared);
  if (!r.assistant) return { ok: false, conversationId: conv.id, parent, error: r.error };
  return { ok: true, conversationId: conv.id, parent, assistant: r.assistant, warning: r.warning };
}

// ---------- [답변 다시 받기] ----------
// AI 가 답하지 못했을 때(마지막 메시지가 학부모 것일 때) 같은 대화로 다시 답변을 받는다.
export async function retryReply(
  conversationId: string,
): Promise<{ ok: true; assistant: ChatMessage; warning?: string } | { ok: false; error: string }> {
  const { supabase } = await requireRole(["PARENT"]);
  const [conv, history] = await Promise.all([
    loadOpenConversation(supabase, conversationId),
    loadHistory(supabase, conversationId),
  ]);
  if (!conv) return { ok: false, error: "이 상담은 이미 끝났어요." };
  if (history.at(-1)?.role !== "parent") return { ok: false, error: "이미 답변이 있어요. 화면을 새로 고쳐 주세요." };

  const r = await replyAndSave(conv.id, await prepareReply(supabase, conv.student_id, history));
  return r.assistant ? { ok: true, assistant: r.assistant, warning: r.warning } : { ok: false, error: r.error };
}

type PreparedReply = {
  history: ChatTurn[];
  latestParentText: string;
  notice: boolean;
  systemPrompt: string;
  docs: FoundDoc[];
  required: FoundDoc[];
};

// AI 를 부르기 전에 필요한 것을 한꺼번에 모은다. history 의 마지막은 이번 학부모 메시지.
async function prepareReply(supabase: Supa, studentId: string | null, history: ChatTurn[]): Promise<PreparedReply> {
  const latestParentText = history.at(-1)?.content ?? "";
  const notice = needsEmergencyNotice(latestParentText);
  // 앞선 학부모 메시지 중 위험 표현이 있었는지 (평가 C06: 다음 턴에 안전을 잊어버리는 문제)
  const parentTexts = history.filter((m) => m.role === "parent").map((m) => m.content);
  const earlierRisk = parentTexts.slice(0, -1).some(needsEmergencyNotice);
  // 학교 자료 검색 (학부모 권한 RLS — 우리 학교 자료 + 자녀 반 자료만). 최근 학부모 말 두 개로 찾는다
  // ("언제까지예요?" 처럼 짧은 말도 앞 맥락과 함께 찾도록).
  const context = loadPromptContext(supabase, studentId);
  const recentText = parentTexts.slice(-2).join("\n");
  const [found, required, ctx] = await Promise.all([
    // "이번 주 급식" 처럼 날짜를 묻는 말이면 실제 날짜를 붙여 찾는다 (날짜별 자료에서 맞는 주를 잡도록)
    searchDocuments(supabase, withDateHint(recentText), context.then((c) => c.classId)),
    // 선생님 신고·고소 이야기 → 허위 신고(무고) 자료, 아동학대 신고면 아동학대 기준 자료도 (항상 근거로 함께 보여 준다)
    searchLegalDocs(supabase, legalNeeds(recentText)),
    context,
  ]);
  const docs = [...found, ...required.filter((r) => !found.some((f) => f.documentId === r.documentId))];

  return { history, latestParentText, notice, systemPrompt: promptFor(ctx, notice, earlierRisk, docs), docs, required };
}

// 준비한 내용으로 AI 답변을 받아 저장한다.
// 위험 표현이면 AI 결과와 상관없이 긴급 연락처를 맨 앞에 붙인다 (AI 가 실패해도 안내는 저장).
async function replyAndSave(
  conversationId: string,
  { history, latestParentText, notice, systemPrompt, docs, required }: PreparedReply,
): Promise<{ assistant?: ChatMessage; warning?: string; error: string }> {
  let reply: string | null = null;
  let failMessage = geminiFailMessage(null);
  try {
    reply = await generateCounselorReply(systemPrompt, history);
  } catch (e) {
    console.error("[gemini]", e instanceof Error ? e.message : e);
    failMessage = geminiFailMessage(e);
  }
  if (!reply && !notice) return { error: failMessage };

  // 답변 끝의 [[근거:1,2]] 를 떼고, 실제로 쓴 자료만 근거로 저장한다 (화면의 근거 카드)
  // (표시가 없으면 답변에 제목이 그대로 나온 자료를 근거로 본다 — citedDocs)
  const marked = extractSourceMarker(reply ?? "");
  // 선생님 신고·고소 이야기면 무고 안내를 빠뜨리지 않는다 (같은 대화에서 한 번)
  marked.text = ensureFalseReportNotice(marked.text, {
    needed: !!reply && legalNeeds(latestParentText).includes("FALSE_REPORT"),
    alreadyGiven: history.some((m) => m.role === "assistant" && /무고/.test(m.content)),
  });
  const cited = citedDocs(marked.text, marked.indices, docs);
  if (reply) for (const r of required) if (!cited.some((c) => c.documentId === r.documentId)) cited.push(r);
  const sources: SourceRef[] = cited.map((d) => ({
    documentId: d.documentId,
    title: d.title,
    source: d.source,
    isSample: d.isSample,
  }));

  const content = [notice ? EMERGENCY_NOTICE : null, reply ? marked.text : null].filter(Boolean).join("\n\n");

  // 관리자 키로 저장 — 호출하는 쪽에서 본인 상담임을 RLS 로 이미 확인했다.
  const admin = createAdminClient();
  const { data: aiRow, error: aiErr } = await admin
    .from("messages")
    .insert({ conversation_id: conversationId, role: "assistant", content, sources: sources.length ? sources : null })
    .select("id, role, content, sources")
    .single();
  if (aiErr || !aiRow) {
    console.error("[assistant insert]", aiErr?.message);
    return { error: "AI 답변을 저장하지 못했어요." };
  }
  return { assistant: withSummaryFlag(aiRow as ChatMessage), warning: reply ? undefined : failMessage, error: "" };
}

async function loadPromptContext(supabase: Supa, studentId: string | null) {
  const [{ data: school }, { data: student }, { data: prevCases }] = await Promise.all([
    supabase.from("schools").select("name").maybeSingle(),
    studentId
      ? supabase.from("students").select("name, class_id, classes(grade, class_no)").eq("id", studentId).maybeSingle()
      : Promise.resolve({ data: null }),
    // 같은 자녀 일로 예전에 학교에 전달한 문의와 학교 답변 (학부모 본인 RLS, 최근 5건) — 반복 문의 확인용 (기획안 9장)
    studentId
      ? supabase
          .from("cases")
          .select("created_at, final_summary, case_replies(body, created_at)")
          .eq("student_id", studentId)
          .order("created_at", { ascending: false })
          .limit(5)
      : Promise.resolve({ data: null }),
  ]);
  return {
    schoolName: school?.name ?? "학교",
    student: student as { name: string; classes: { grade: number; class_no: number } | null } | null,
    classId: (student as { class_id?: string | null } | null)?.class_id ?? null,
    prevCases,
  };
}

function promptFor(
  { schoolName, student: st, prevCases }: Awaited<ReturnType<typeof loadPromptContext>>,
  emergencyNoticeShown: boolean,
  earlierRisk: boolean,
  docs: FoundDoc[] = [],
) {
  const cls = st?.classes;
  const previousCases = ((prevCases ?? []) as { created_at: string; final_summary: unknown; case_replies: { body: string; created_at: string }[] | null }[])
    .map((c) => {
      const topic = parseSummary(c.final_summary)?.topic;
      // 첫 답변 + 추가 답변(0019). 앞부분만 쓴다
      const reply = [...(c.case_replies ?? [])]
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((r, i) => (i ? "(추가 답변) " : "") + r.body.replace(/\s+/g, " ").slice(0, i ? 200 : 400))
        .join(" ");
      return topic
        ? {
            date: formatMonthDay(c.created_at),
            topic,
            // 아이 이름은 가린다
            reply: reply ? maskChildName(reply, st?.name) : null,
          }
        : null;
    })
    .filter((x): x is { date: string; topic: string; reply: string | null } => !!x);
  // 아이 이름은 AI 에 보내지 않는다 (학부모가 직접 말한 경우에만 대화에 들어간다).
  return buildCounselorPrompt({
    schoolName,
    childLabel: cls ? `${cls.grade}학년 ${cls.class_no}반 학생` : null,
    emergencyNoticeShown,
    earlierRisk,
    previousCases,
    // 아이 이름은 자료에도 넣지 않는다 (학교 자료에는 보통 없지만 학급 안내 등에 있을 수 있어 가림)
    documents: docs.map((d) => ({ title: d.title, source: d.source, content: maskChildName(d.content, st?.name) })),
  });
}

// ---------- [상담 내용 정리하기] ----------
// AI 가 요약 초안을 만들어 summary_draft 에 저장하고, 상태를 CONSENT_PENDING(요약 확인 중)으로 바꾼다.
// 이 단계에서도 학교에는 아무것도 전달되지 않는다.
export async function createSummary(conversationId: string): Promise<ActionResult> {
  const { supabase } = await requireRole(["PARENT"]);
  const conv = await loadOpenConversation(supabase, conversationId);
  if (!conv) return { ok: false, error: "이 상담은 이미 끝났어요." };

  const history = await loadHistory(supabase, conv.id, 200);
  if (!history.some((m) => m.role === "parent"))
    return { ok: false, error: "정리할 이야기가 아직 없어요. 먼저 상담을 나눠 주세요." };

  let summary;
  try {
    summary = await summarizeConversation(history);
  } catch (e) {
    console.error("[summary]", e instanceof Error ? e.message : e);
    return { ok: false, error: geminiFailMessage(e).replace("AI 답변을", "요약을") };
  }

  const { error: upErr } = await supabase
    .from("conversations")
    .update({ summary_draft: summary, updated_at: new Date().toISOString() })
    .eq("id", conv.id);
  if (upErr) return { ok: false, error: "요약을 저장하지 못했어요." };

  const { error: stErr } = await supabase.rpc("set_conversation_status", {
    p_conversation_id: conv.id,
    p_status: "CONSENT_PENDING",
  });
  if (stErr) return { ok: false, error: "상담 상태를 바꾸지 못했어요." };
  return { ok: true };
}

// ---------- [학교에 전달하기] ----------
// 학부모가 확인한 요약만 Case 로 만들어 담임에게 보낸다. 대화 원문은 보내지 않는다.
// 화면에서 고치는 기능이 없으므로(2026-12-23), 화면이 보낸 글이 아니라 저장된 정리본(summary_draft)을 그대로 보낸다.
export async function sendToSchool(conversationId: string): Promise<ActionResult> {
  const { supabase } = await requireRole(["PARENT"]);
  const { data: conv } = await supabase.from("conversations").select("summary_draft").eq("id", conversationId).maybeSingle();
  const summary = parseSummary(conv?.summary_draft);
  if (!summary) return { ok: false, error: "정리된 내용을 찾지 못했어요. 상담으로 돌아가 다시 정리해 주세요." };

  const { data: caseId, error } = await supabase.rpc("consent_and_create_case", {
    p_conversation_id: conversationId,
    p_final_summary: summary,
  });
  if (!error && typeof caseId === "string") {
    // 전달된 요약의 위험도·반복 여부를 분류한다 (교직원 참고용, 학부모에게는 보이지 않음).
    // 학부모 화면을 기다리게 하지 않도록 응답을 보낸 뒤에 한다. 실패하면 교사가 열 때 다시 분류한다.
    after(() =>
      classifyCase(caseId).catch((e) => console.error("[classify after consent]", e instanceof Error ? e.message : e)),
    );
  }
  if (error) {
    console.error("[consent]", error.message);
    if (/담임/.test(error.message)) return { ok: false, error: "담임 선생님이 등록되어 있지 않아 전달할 수 없어요." };
    if (/확인하는 단계/.test(error.message)) return { ok: false, error: "요약을 확인하는 단계에서만 전달할 수 있어요." };
    return { ok: false, error: "학교에 전달하지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}

// ---------- [상담만 종료] ----------
export async function endConsultation(conversationId: string): Promise<ActionResult> {
  const { supabase } = await requireRole(["PARENT"]);
  const { error } = await supabase.rpc("decline_and_close", { p_conversation_id: conversationId });
  if (error) {
    console.error("[decline]", error.message);
    return { ok: false, error: "상담을 마치지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}

// ---------- [조금 더 상담하기] ----------
export async function continueConsultation(conversationId: string): Promise<ActionResult> {
  const { supabase } = await requireRole(["PARENT"]);
  const { error } = await supabase.rpc("set_conversation_status", {
    p_conversation_id: conversationId,
    p_status: "ACTIVE",
  });
  return error ? { ok: false, error: "상담으로 돌아가지 못했어요." } : { ok: true };
}

// ---------- [답변 잘 받았어요] (선생님 답변 확인 → 문의 마무리) ----------
export async function confirmReply(caseId: string): Promise<ActionResult> {
  const { supabase } = await requireRole(["PARENT"]);
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) return { ok: false, error: "문의를 찾을 수 없어요." };
  const { error } = await supabase.rpc("confirm_case_reply", { p_case_id: caseId });
  if (error) {
    console.error("[confirm_reply]", error.message);
    return { ok: false, error: "확인을 전하지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true };
}
