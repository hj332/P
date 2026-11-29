import { handlePdfExtract } from "@/lib/pdf-extract-route";

// POST /teacher/documents/extract — PDF 에서 글자를 뽑아 자료 본문 칸에 채운다 (설명은 handlePdfExtract)
export async function POST(request: Request) {
  return handlePdfExtract(request);
}
