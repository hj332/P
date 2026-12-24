// 오늘 날짜(한국 시간)와 이번 주(월~금) — 상담 AI 가 "이번 주 급식", "내일 준비물" 같은 질문을
// 학교 자료의 날짜와 맞춰 볼 수 있게 지침에 넣는다. (2026-12-03 시연: "이번 주 급식이 뭔가요?")

const DAY = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

// KST 기준 날짜 (UTC 자정 시각의 Date 로 다룬다 — 요일·월일 계산용)
function kstDate(now: Date) {
  const k = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
}

function md(d: Date) {
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${WEEKDAYS[d.getUTCDay()]})`;
}

// "12월 24일 (목)" — 업무함 제목 위
export function todayLabel(now = new Date()) {
  const d = kstDate(now);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WEEKDAYS[d.getUTCDay()]})`;
}

export function todayInfo(now = new Date()) {
  const today = kstDate(now);
  const dow = today.getUTCDay();
  // 이번 주 월요일 (일요일이면 지난 월요일 — 주말에는 "다음 주"를 따로 적는다)
  const monday = new Date(today.getTime() - ((dow + 6) % 7) * DAY);
  const friday = new Date(monday.getTime() + 4 * DAY);
  const nextMonday = new Date(monday.getTime() + 7 * DAY);
  const nextFriday = new Date(nextMonday.getTime() + 4 * DAY);
  return {
    today: `${today.getUTCFullYear()}년 ${md(today)}`,
    tomorrow: md(new Date(today.getTime() + DAY)),
    thisWeek: `${md(monday)} ~ ${md(friday)}`,
    nextWeek: `${md(nextMonday)} ~ ${md(nextFriday)}`,
  };
}

// 급식 질문에 "이번 주/다음 주/오늘/내일" 이 있으면 검색 문장에 실제 날짜를 붙인다
// (날짜별로 나뉜 급식 식단표에서 맞는 주의 조각이 잡히도록).
// 급식 질문만: "내일 준비물"처럼 다른 질문에 날짜를 붙이면 날짜가 많은 급식표가 대신 잡힌다 (평가 Q06·Q07).
const MEAL = /급식|식단|메뉴|점심|반찬/;
export function withDateHint(text: string, now = new Date()) {
  if (!MEAL.test(text)) return text;
  const t = todayInfo(now);
  const hints: string[] = [];
  if (/이번\s?주|금주/.test(text)) hints.push(t.thisWeek);
  if (/다음\s?주|담주/.test(text)) hints.push(t.nextWeek);
  if (/오늘/.test(text)) hints.push(t.today);
  if (/내일/.test(text)) hints.push(t.tomorrow);
  return hints.length ? `${text}\n${hints.join(", ")}` : text;
}
