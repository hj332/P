import type { CaseReply } from "./cases";
import type { Risk } from "./risk";
import type { StatBlock } from "./school-stats";

// 통계 숫자를 눌렀을 때 어떤 문의가 그 숫자에 들어가는지 (화면은 src/components/admin/StatCases.tsx).
// DB 함수 school_stats(0015) 와 기준이 같아야 한다 — 한쪽을 바꾸면 같이 바꿀 것.

type StatCase = { createdAt: string; transferredAt: string | null; opened: boolean; replies: CaseReply[]; risk: Risk | null };

const DAY = 24 * 60 * 60 * 1000;
const kstDay = (t: number) => Math.floor((t + 9 * 60 * 60 * 1000) / DAY); // 한국 날짜 번호
const level = (c: StatCase) => c.risk?.level ?? 0;

// 전달한 날부터 첫 답변까지 걸린 날
const replyDay = (c: StatCase) => (c.replies[0] ? kstDay(Date.parse(c.replies[0].createdAt)) - kstDay(Date.parse(c.createdAt)) : -1);
// 답변 기한까지 남은 날 (Level 2 7일, Level 3 14일). Level 1 은 기한이 없다
const daysLeft = (c: StatCase, now: number) => (level(c) >= 2 ? kstDay(Date.parse(c.createdAt)) + (level(c) === 2 ? 7 : 14) - kstDay(now) : null);

type Test = (c: StatCase, now: number) => boolean;
const waiting: Test = (c) => !c.replies.length;
export const TESTS = {
  sent: (() => true) as Test,
  waiting,
  transferred: ((c) => !!c.transferredAt) as Test,
  repeats: ((c) => !!c.risk?.repeatOf) as Test,
  special: ((c) => !!c.risk?.flags.some((f) => f.startsWith("SPECIAL_"))) as Test,
  level: (n: number): Test => (c) => level(c) === n,
  subject: (k: string): Test => (c) => c.risk?.subject === k,
  flag: (k: string): Test => (c) => !!c.risk?.flags.includes(k),
  unopened: ((c) => level(c) >= 2 && !c.replies.length && !c.opened) as Test,
  reviewing: ((c) => level(c) >= 2 && !c.replies.length && c.opened) as Test,
  replied: ((c) => level(c) >= 2 && c.replies.length > 0) as Test,
  // 기한까지 남은 날이 from 이상 to 이하
  due: (from: number, to: number): Test => (c, now) => {
    const d = daysLeft(c, now);
    return !c.replies.length && d !== null && d >= from && d <= to;
  },
  replyDays: (from: number, to: number): Test => (c) => level(c) >= 2 && c.replies.length > 0 && Math.max(0, replyDay(c)) >= from && Math.max(0, replyDay(c)) <= to,
};

export type StatPick = {
  title: string;
  count: (b: StatBlock) => number;
  test: Test;
  now?: boolean; // 고른 기간과 상관없이 지금 기준인 숫자
  grade?: number; // 학년별 비교에서 누른 학년
};
