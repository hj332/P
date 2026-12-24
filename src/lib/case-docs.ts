import "server-only";
import { makeDocQuery } from "@/lib/ai/doc-query";
import type { requireRole } from "@/lib/auth";
import { searchDocuments, type DocSearchOptions, type FoundDoc } from "@/lib/doc-search";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Summary } from "@/lib/summary";

// 문의 하나에 맞는 학교 자료 찾기 — "관련 학교 자료"(related-docs-route.ts)와 AI 답변 초안(teacher/actions.ts)이 함께 쓴다.
// 부르기 전에 이 문의를 볼 수 있는 사람인지 RLS 로 확인해야 한다 (summary 를 RLS 로 읽었으면 된 것).
export async function searchCaseDocs(
  supabase: Awaited<ReturnType<typeof requireRole>>["supabase"],
  caseId: string,
  summary: Summary,
  classId: string | null,
  opts?: DocSearchOptions,
): Promise<FoundDoc[]> {
  // 검색어: 분류 AI 가 만든 "규정 말투" 검색어(0009) → 없으면(예전 문의) 지금 만들어 저장 → 그것도 실패하면 요약 그대로
  const { data: risk } = await supabase.from("risk_assessments").select("doc_query").eq("case_id", caseId).maybeSingle();
  let query = risk?.doc_query ?? null;
  if (!query) {
    query = await makeDocQuery(summary);
    // 분류 결과는 서버만 쓰므로 secret 키로 저장
    if (query && risk) await createAdminClient().from("risk_assessments").update({ doc_query: query }).eq("case_id", caseId);
  }
  return searchDocuments(supabase, query ?? `${summary.topic}\n${summary.facts}\n${summary.requests}`, classId, 3, opts);
}
