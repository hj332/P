import type { Period } from "./stat-periods";

// 학교 익명 통계의 모양 — DB 함수 school_stats(p_from, p_to)·school_trend(p_weeks) 가 건수만 돌려준다.
// 물음표가 붙은 칸은 나중에 추가된 항목이라, 해당 SQL 을 아직 실행하지 않은 DB 에서는 없다 (화면은 그 칸만 숨긴다).
export type StatBlock = {
  grade: number | null;
  consultations: number;
  closedByAi: number;
  inProgress: number;
  sentToSchool: number;
  shared: number;
  replied: number;
  level1: number;
  level2: number;
  level3: number;
  special?: number; // 특이민원 후보 (0012)
  transferred?: number; // 민원대응팀으로 이관 (0012)
  repeats: number;
  unclassified: number;
  subjects?: Record<string, number>;
  // 0015
  transferredWaiting?: number;
  repeats3?: number; // 반복 문의 가운데 3번째 이상
  specials?: Record<string, number>; // 특이민원 후보 유형별 (한 문의에 둘 이상일 수 있음)
  stages?: { unopened: number; reviewing: number; replied: number }; // Level 2·3 처리 단계
  replyDays?: { d0: number; d1: number; d3: number; d7: number }; // Level 2·3 답변까지 걸린 날
  now?: { waiting: number; overdue: number; soon: number; later: number }; // 기간과 상관없이 지금 답변 전인 문의
};

export type SchoolStatsData = { all: StatBlock; grades: StatBlock[] };
// before = 비교할 지난 기간(Period.prev)의 숫자
export type PeriodStats = Period & { stats: SchoolStatsData; before: SchoolStatsData | null };

export type TrendPoint = { week: string; consultations: number; sent: number };
export type TrendData = { all: TrendPoint[]; grades: { grade: number; weeks: TrendPoint[] }[] };
export type StatsBundle = { periods: PeriodStats[]; trend: TrendData | null };

export const blockOf = (s: SchoolStatsData, grade: number | null) =>
  grade === null ? s.all : (s.grades.find((g) => g.grade === grade) ?? s.all);
