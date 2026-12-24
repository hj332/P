import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { searchCaseDocs } from "@/lib/case-docs";
import { chunkBody } from "@/lib/documents";
import { parseSummary } from "@/lib/summary";

// GET /teacher/cases/[caseId]/related, /admin/cases/[caseId]/related — 교사 업무함 상세의 "관련 학교 자료" (v2 C).
// 학부모가 확인한 요약(주제·있었던 일·요청)으로 학교 자료를 찾는다. 대화 원문은 쓰지 않는다.
// 문의도 자료도 부르는 사람의 권한(RLS)으로 읽는다 → 볼 수 없는 문의면 404, 볼 수 없는 자료는 결과에 안 나온다.
export async function handleRelatedDocs(caseId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) return NextResponse.json({ docs: [] }, { status: 400 });

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ docs: [] }, { status: 401 });

  const { data: kase } = await supabase
    .from("cases")
    .select("final_summary, students(class_id)")
    .eq("id", caseId)
    .maybeSingle();
  const summary = parseSummary(kase?.final_summary);
  if (!kase || !summary) return NextResponse.json({ docs: [] }, { status: 404 });

  const classId = (kase.students as unknown as { class_id: string } | null)?.class_id ?? null;

  const found = await searchCaseDocs(supabase, caseId, summary, classId);
  // 같은 문서의 조각이 여러 개 골라지면 가장 비슷한 조각 하나만 (2026-11-29 teacher2 화면에서 같은 자료가 두 번 보였음)
  const seen = new Set<string>();
  const perDoc = found.filter((d) => !seen.has(d.documentId) && !!seen.add(d.documentId));
  return NextResponse.json({
    docs: perDoc.map((d) => ({
      documentId: d.documentId,
      title: d.title,
      source: d.source,
      scope: d.scope,
      isSample: d.isSample,
      excerpt: chunkBody(d.content).slice(0, 360),
    })),
  });
}
