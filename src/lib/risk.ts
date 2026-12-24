// 위험도·반복 문의 표시 (교직원 화면). DB: risk_assessments (0006, 3단계는 0007, 사유·반복 횟수는 0012). 학부모에게는 보이지 않는다.
import { SIGNAL_LABEL, type RiskSignal } from "@/lib/ai/risk-rules";

export type Risk = {
  level: number; // 1 상담·문의 / 2 민원 / 3 관리자 총괄 필요 (교육부 「학교민원 처리 매뉴얼」 기준, 0012)
  aiDone: boolean; // false = AI 분류 실패, 규칙(표현) 감지 결과만 있음
  teacherClaim: boolean; // 담임(교직원) 본인의 아동학대·폭력·성폭력을 문제 삼는 문의 (0011)
  signals: RiskSignal[];
  flags: string[]; // Level 3 사유 (0012)
  subject: string | null; // 주제 분야 (0010, src/lib/subjects.ts)
  reason: string;
  repeatOf: string | null;
  repeatHasReply: boolean;
  repeatNewFacts: boolean | null;
  repeatCount: number; // 같은 사안 몇 번째 전달인지 (0012, 처음이면 1)
};

export const LEVEL_LABEL: Record<number, string> = {
  1: "상담·문의",
  2: "민원",
  3: "관리자 총괄 필요",
};

// 누가 보는지 (교직원 화면 설명용)
export const LEVEL_ROUTE: Record<number, string> = {
  1: "담임 선생님이 확인해요",
  2: "민원대응팀도 함께 확인해요",
  3: "민원대응팀과 교장·교감 선생님도 함께 확인해요",
};

// Level 3 사유 이름 (0012 risk_assessments.flags)
export const FLAG_LABEL: Record<string, string> = {
  SPECIAL_LANGUAGE: "욕설·모욕·협박·성희롱",
  SPECIAL_REPEAT: "답변 후 같은 요구 3회 이상",
  SPECIAL_UNDUE: "직무 범위 밖 요구",
  SPECIAL_PERSONNEL: "담임 교체·징계 요구",
  SPECIAL_INTERFERENCE: "교육활동에 대한 지나친 간섭",
  LEGAL_CLAIM: "폭력·성폭력·아동학대 주장",
  LEGAL_ACTION: "고소·소송·언론 등 언급",
  PROCEEDING: "다른 절차 진행 중",
};

export const isSpecialFlag = (f: string) => f.startsWith("SPECIAL_");

// DESIGN.md 3장: 상태색은 항상 아이콘·라벨과 함께. 목록 카드: 1 초록 · 2 노랑 · 3 주황 — 통계 그래프의 Level 3 은 빨강이지만 카드에는 빨강을 쓰지 않는다 (사용자 결정 2026-12-24) ("고위험 후보" 구분은 0013 에서 없앰)
export function levelChip(r: Risk) {
  const tone = r.level >= 3 ? "bg-[#FBE0C0] text-[#7A3203]" : r.level === 2 ? "bg-[#FDF0C4] text-[#6B4700]" : "bg-ok-bg text-ok-fg";
  return { text: `Level ${r.level} · ${LEVEL_LABEL[r.level] ?? ""}`, tone };
}

export function signalLabels(r: Risk) {
  return r.signals.map((s) => SIGNAL_LABEL[s] ?? s);
}

// 특이민원 후보 사유 / 법적·중대 사유
export function specialLabels(r: Risk) {
  return r.flags.filter(isSpecialFlag).map((f) => FLAG_LABEL[f] ?? f);
}
export function legalLabels(r: Risk) {
  return r.flags.filter((f) => !isSpecialFlag(f)).map((f) => FLAG_LABEL[f] ?? f);
}

// 반복 문의인데 이전 답변이 있었고 새로운 사실이 없음 (2번째 → Level 2 이상, 3번째 이상 → 특이민원 후보)
export function repeatEscalated(r: Risk) {
  return !!r.repeatOf && r.repeatHasReply && r.repeatNewFacts === false;
}

export function parseRisk(row: unknown): Risk | null {
  const r = (Array.isArray(row) ? row[0] : row) as Record<string, unknown> | null | undefined;
  if (!r || typeof r.level !== "number") return null;
  return {
    level: Math.min(3, Math.max(1, r.level)),
    aiDone: r.llm_level !== null && r.llm_level !== undefined,
    teacherClaim: !!r.teacher_claim,
    signals: (r.rule_signals as RiskSignal[]) ?? [],
    flags: Array.isArray(r.flags) ? (r.flags as string[]) : [],
    subject: typeof r.subject === "string" ? r.subject : null,
    reason: (r.reason as string) ?? "",
    repeatOf: (r.repeat_of as string | null) ?? null,
    repeatHasReply: !!r.repeat_has_reply,
    repeatNewFacts: (r.repeat_new_facts as boolean | null) ?? null,
    repeatCount: typeof r.repeat_count === "number" ? r.repeat_count : r.repeat_of ? 2 : 1,
  };
}
