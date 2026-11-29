import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { DOC_BODY_MAX } from "@/lib/documents";

// PDF 자료 등록 (기획안 11-3 "문서 텍스트 추출", v2 2026-11-29)
// POST /teacher|admin/documents/extract (multipart, file) → PDF 에서 글자를 뽑아 돌려준다.
// 등록은 하지 않는다: 화면의 본문 칸에 채워 넣고, 선생님이 확인·수정한 뒤 [등록하기]로 등록한다 (개인정보가 섞였는지 볼 수 있게).
// 스캔한(그림) PDF 는 글자가 없어 뽑히지 않는다. HWP 는 지원하지 않는다(복사해 붙여넣기).
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_ROLES = ["TEACHER", "ADMIN"];

export async function handlePdfExtract(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", auth.user.id).maybeSingle();
  if (!profile || !ALLOWED_ROLES.includes(profile.role)) return NextResponse.json({ error: "자료를 등록할 수 없는 계정이에요." }, { status: 403 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "파일을 받지 못했어요." }, { status: 400 });
  if (!/\.pdf$/i.test(file.name)) return NextResponse.json({ error: "PDF 파일만 불러올 수 있어요." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "10MB 이하의 PDF 만 불러올 수 있어요." }, { status: 413 });

  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const pages = (text as string[]).map(tidy).filter(Boolean);
    const body = pages.join("\n\n");
    if (!body.trim()) {
      return NextResponse.json(
        { error: "PDF 에서 글자를 찾지 못했어요. 스캔한(그림) PDF 일 수 있어요 — 본문을 직접 붙여 넣어 주세요." },
        { status: 422 },
      );
    }
    return NextResponse.json({ text: body.slice(0, DOC_BODY_MAX), pages: totalPages, truncated: body.length > DOC_BODY_MAX });
  } catch (e) {
    console.error("[pdf extract]", e instanceof Error ? e.message.slice(0, 160) : e);
    return NextResponse.json({ error: "PDF 를 읽지 못했어요. 암호가 걸렸거나 손상된 파일일 수 있어요." }, { status: 422 });
  }
}

// 줄 끝 공백·빈 줄 여러 개를 정리한다
function tidy(page: string) {
  return page
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+\n/g, "\n")
    .replace(/[ \t ]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
