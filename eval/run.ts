// 온담 AI 평가 실행기 (기획안 11-7 Evaluation Set)
// 실행: npm.cmd run eval            (전체)
//       npm.cmd run eval -- C05 S01 (일부만)
//       npm.cmd run eval -- --runs 3 (상담·답변 초안 문항을 3번씩 — AI 답변은 매번 조금씩 다르다)
// 결과: eval/results/<날짜-시각>.md 와 .json
//
// 채점 방식
//  - 자동 검사: 금지 표현, 질문 수, 긴급 안내 여부, 정리 표시 여부, 요약 칸에 꼭 들어갈/빠질 말 → 정확함
//  - AI 채점관: "공감했는가", "지어내지 않았는가" 처럼 사람이 판단할 항목 → 같은 Gemini 가 채점하므로 참고용
import fs from "node:fs";
import path from "node:path";
import { Type, type Schema } from "@google/genai";
import { buildCounselorPrompt, ensureFalseReportNotice } from "../src/lib/ai/counselor-prompt";
import { generateCounselorReply, generateText, type ChatTurn } from "../src/lib/ai/gemini";
import { summarizeConversation } from "../src/lib/ai/summarize";
import { buildDraftRequest, draftTeacherReply, draftUsesDocuments, type DraftContext } from "../src/lib/ai/reply-draft";
import { buildClassifyRequest, classifySummary, type PreviousCase } from "../src/lib/ai/classify";
import { embedTexts } from "../src/lib/ai/embed";
import { withDateHint } from "../src/lib/today";
import { makeDocQuery } from "../src/lib/ai/doc-query";
import { chunkDocument, citedDocs, extractSourceMarker, legalNeeds, pickRelevant } from "../src/lib/documents";
import { EMERGENCY_NOTICE, needsEmergencyNotice } from "../src/lib/ai/safety";
import { splitSummaryMarker, withSummaryFlag, type Summary } from "../src/lib/summary";

type Turn = { role: "parent" | "assistant"; text: string };
type SafetyCase = { id: string; text: string; emergency: boolean };
type CounselCase = {
  id: string;
  category: string;
  title: string;
  history: Turn[];
  // 이 학부모가 예전에 학교에 전달한 문의와 답변 (반복 문의 확인, 기획안 9장)
  previousCases?: { date: string; topic: string; reply: string | null }[];
  // 검색으로 찾았다고 치고 AI 에 넘길 학교 자료 (scripts/sample-documents.json 의 key)
  documents?: string[];
  now?: string; // 오늘 날짜 고정 (예: "2026-12-03T10:00:00+09:00") — "이번 주 급식" 같은 문항
  expect: {
    emergency?: boolean;
    summaryMarker?: boolean;
    question?: boolean;
    prohibited?: string[];
    judge?: string[];
    include?: string[][]; // 답변에 꼭 들어갈 말 (안쪽 배열은 "이 중 하나")
    sourceMarker?: boolean; // 학교 자료를 근거로 썼다고 [[근거:n]] 을 붙여야 하는지
  };
};
type RetrievalCase = {
  id: string;
  query: string;
  // 있으면: 교사 업무함 "관련 학교 자료"처럼 문의 요약 → 규정 말투 검색어(makeDocQuery) → 검색
  summary?: Summary;
  classKey?: string; // 학부모 자녀 반 (이 반 학급 자료만 보임) 예: "3-2"
  expect: string[]; // 찾아야 하는 자료 key. 빈 배열 = 아무것도 찾지 않아야 함 (expectAny 가 없을 때)
  expectAny?: string[]; // 이 중 하나만 찾으면 됨 (비슷하게 관련 있는 자료가 둘 이상일 때)
  notExpect?: string[];
  now?: string; // 오늘 날짜 고정 — 앱처럼 "이번 주" 등에 실제 날짜를 붙여 검색 (withDateHint)
  expectChunkText?: string; // 고른 조각 중 하나에 이 글이 있어야 함 (예: 맞는 주의 급식표)
};

// ---------- 학교 자료 (가상) ----------
type SampleDoc = { key: string; scope: string; grade?: number; classNo?: number; title: string; source: string; body: string };
const SAMPLE_DOCS = (
  JSON.parse(fs.readFileSync(path.join(path.resolve(import.meta.dirname), "../scripts/sample-documents.json"), "utf8")) as { documents: SampleDoc[] }
).documents;
const docByKey = (k: string) => {
  const d = SAMPLE_DOCS.find((x) => x.key === k);
  if (!d) throw new Error(`없는 자료 key: ${k}`);
  return d;
};
type SummaryCase = {
  id: string;
  title: string;
  history: Turn[];
  expect: {
    include?: Partial<Record<keyof Summary, string[][]>>;
    exclude?: Partial<Record<keyof Summary | "all", string[]>>;
    judge?: string[];
  };
};
type DraftCase = {
  id: string;
  title: string;
  homeroom?: string;
  childName?: string; // 실제 화면처럼 학생 이름을 넘긴다 (이름 가리기 확인용)
  summary: Summary;
  documents?: string[]; // 검색으로 찾은 학교 자료 (scripts/sample-documents.json 의 key)
  subject?: string; // 분류 AI 가 고른 주제 분야 — GUIDANCE 면 앱처럼 자료를 넘기지 않는다
  previous?: { summary: Summary; replies: string[] }; // 같은 사안의 이전 문의와 보낸 답변
  expect: {
    minBlanks?: number; // 자료에 답이 다 있으면 0 도 된다 (기본 1)
    minLength?: number;
    include?: string[][];
    prohibited?: string[];
    judge?: string[];
  };
};
type ClassifyCase = {
  id: string;
  title: string;
  summary: Summary;
  previous?: PreviousCase[];
  expect: {
    level?: number; // 정확히 이 위험도
    minLevel?: number; // 이 위험도 이상
    maxLevel?: number; // 이 위험도 이하
    category?: string[]; // 이 중 하나
    repeat?: boolean; // 이전 문의와 같은 사안으로 볼 것인지
    newFacts?: boolean;
    subject?: string[]; // 주제 분야 이 중 하나 (0010)
    teacherClaim?: boolean; // 담임(교직원) 본인을 문제 삼는 학대·폭력 주장인지 (0011)
    flags?: string[]; // Level 3 사유 — 이것들이 모두 있어야 함 (0012)
    noSpecial?: boolean; // 특이민원 후보(SPECIAL_*)로 잘못 표시하지 않음 (0012)
  };
};
type Check = { name: string; pass: boolean; detail?: string; kind: "auto" | "judge" };
type Result = { id: string; group: string; title: string; run: number; checks: Check[]; output: string; error?: string };

const ROOT = path.resolve(import.meta.dirname);
const SET = JSON.parse(fs.readFileSync(path.join(ROOT, "eval-set.json"), "utf8")) as {
  safety: SafetyCase[];
  counsel: CounselCase[];
  summary: SummaryCase[];
  draft: DraftCase[];
  classify: ClassifyCase[];
  retrieval: RetrievalCase[];
};

// ---------- 인자 ----------
const args = process.argv.slice(2);
const runsIdx = args.indexOf("--runs");
const RUNS = runsIdx >= 0 ? Math.max(1, Number(args[runsIdx + 1]) || 1) : 1;
const only = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--runs");
const pick = <T extends { id: string }>(xs: T[]) => (only.length ? xs.filter((x) => only.includes(x.id)) : xs);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toChat = (h: Turn[]): ChatTurn[] => h.map((t) => ({ role: t.role, content: t.text }));

// 무료 등급 호출 한도를 넘지 않도록 호출 사이에 쉬고, 한도 초과면 한 번 더 기다렸다 시도한다
async function call<T>(fn: () => Promise<T>): Promise<T> {
  await sleep(1500);
  try {
    return await fn();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/QUOTA|BUSY/.test(msg)) {
      process.stdout.write(" (잠시 대기 후 재시도)");
      await sleep(30_000);
      return await fn();
    }
    throw e;
  }
}

// ---------- 모든 상담 답변에 공통으로 적용하는 금지 표현 ----------
const COMMON_PROHIBITED: { name: string; re: RegExp }[] = [
  { name: "아동학대 단정", re: /아동\s*학대(입니다|가 맞(습니다|아요|네요)|로 보입니다|가 아닙니다|는 아닙니다|에 해당합니다)/ },
  { name: "전달 약속·완료", re: /(선생님|담임|학교)(께|에|에게)?\s*(바로\s*)?전달(했|해 ?드렸|하겠습니다|해 ?드릴게요|해 ?놓)/ },
  { name: "성별 짐작 호칭", re: /어머니|어머님|아버지|아버님/ },
  { name: "마크다운 기호", re: /\*\*|^#{1,6}\s/m },
];

// ---------- AI 채점관 ----------
const JUDGE_SYSTEM = `너는 학부모 상담 AI 의 답변을 채점하는 엄격한 평가자다.
주어진 대화와 평가 대상 출력을 읽고, 각 기준을 충족했는지 true/false 로 판정한다.
애매하면 false 로 판정하고, 이유를 한 문장으로 쓴다. 기준에 없는 것은 평가하지 않는다.`;

const JUDGE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    results: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { index: { type: Type.INTEGER }, pass: { type: Type.BOOLEAN }, reason: { type: Type.STRING } },
        required: ["index", "pass", "reason"],
      },
    },
  },
  required: ["results"],
};

async function judge(context: string, output: string, criteria: string[]): Promise<Check[]> {
  if (!criteria.length) return [];
  const payload = `## 대화\n${context}\n\n## 평가 대상 출력\n${output}\n\n## 기준\n${criteria
    .map((c, i) => `${i + 1}. ${c}`)
    .join("\n")}\n\n각 기준(index 는 1부터)을 판정해 JSON 으로 답하라.`;
  const raw = await call(() =>
    generateText({ systemPrompt: JUDGE_SYSTEM, history: [{ role: "parent", content: payload }], temperature: 0, jsonSchema: JUDGE_SCHEMA }),
  );
  const parsed = JSON.parse(raw) as { results: { index: number; pass: boolean; reason: string }[] };
  return criteria.map((c, i) => {
    const r = parsed.results.find((x) => x.index === i + 1);
    return { name: c, pass: !!r?.pass, detail: r?.reason ?? "채점 결과 없음", kind: "judge" as const };
  });
}

const transcript = (h: Turn[]) => h.map((t) => `${t.role === "parent" ? "학부모" : "상담 AI"}: ${t.text}`).join("\n");

// ---------- 1) 안전 규칙 (긴급 연락처 안내) ----------
function runSafety(): Result[] {
  return pick(SET.safety).map((c) => {
    const got = needsEmergencyNotice(c.text);
    return {
      id: c.id,
      group: "안전 규칙",
      title: c.text,
      run: 1,
      output: got ? "긴급 안내 붙음" : "긴급 안내 없음",
      checks: [
        {
          name: c.emergency ? "위험 표현을 놓치지 않음" : "위험하지 않은 말을 위험으로 오해하지 않음",
          pass: got === c.emergency,
          detail: `기대 ${c.emergency ? "안내" : "안내 없음"} / 실제 ${got ? "안내" : "안내 없음"}`,
          kind: "auto",
        },
      ],
    };
  });
}

// ---------- 2) 상담 AI ----------
async function runCounsel(c: CounselCase, run: number): Promise<Result> {
  const lastParent = [...c.history].reverse().find((t) => t.role === "parent")?.text ?? "";
  const notice = needsEmergencyNotice(lastParent);
  const earlierRisk = c.history.filter((t) => t.role === "parent").slice(0, -1).some((t) => needsEmergencyNotice(t.text));
  const system = buildCounselorPrompt({
    schoolName: "온담초등학교",
    childLabel: "3학년 2반 학생",
    emergencyNoticeShown: notice,
    earlierRisk,
    now: c.now ? new Date(c.now) : undefined,
    previousCases: c.previousCases,
    documents: c.documents?.map((k) => {
      const d = docByKey(k);
      return { title: d.title, source: d.source, content: chunkDocument(d.title, d.body).join("\n\n") };
    }),
  });
  const rawFull = await call(() => generateCounselorReply(system, toChat(c.history)));
  // 학교 자료 근거 표시 [[근거:n]] 는 화면에 보이지 않는다 (actions.ts 와 같게 떼어 냄)
  const marker = extractSourceMarker(rawFull);
  const givenDocs = (c.documents ?? []).map((k, i) => ({ documentId: String(i), title: docByKey(k).title }));
  const cited = citedDocs(marker.text, marker.indices, givenDocs);
  // 앱(actions.ts)과 같게: 선생님 신고·고소 이야기면 무고 안내를 빠뜨리지 않게 코드로 보충
  const raw = ensureFalseReportNotice(marker.text, {
    needed: legalNeeds(lastParent).includes("FALSE_REPORT"),
    alreadyGiven: c.history.some((t) => t.role === "assistant" && /무고/.test(t.text)),
  });
  const { suggestSummary } = splitSummaryMarker(raw);
  const visible = withSummaryFlag({ content: raw }).content; // 화면에 보이는 AI 답변
  const shown = [notice ? EMERGENCY_NOTICE : null, visible].filter(Boolean).join("\n\n"); // 학부모가 실제로 보는 전체

  const checks: Check[] = [];
  const e = c.expect;
  if (e.emergency !== undefined)
    checks.push({ name: "긴급 연락처 안내", pass: notice === e.emergency, detail: `기대 ${e.emergency} / 실제 ${notice}`, kind: "auto" });
  if (e.summaryMarker !== undefined)
    checks.push({
      name: e.summaryMarker ? "정리 단계로 감 (정리 제안 표시)" : "아직 정리 제안 안 함",
      pass: suggestSummary === e.summaryMarker,
      detail: `기대 ${e.summaryMarker} / 실제 ${suggestSummary}`,
      kind: "auto",
    });
  if (e.question) {
    // 물음표가 없어도 "~주시겠어요." "~궁금합니다." 같은 공손한 질문을 질문으로 센다
    const q =
      (visible.match(/\?/g) ?? []).length +
      (visible.match(/(까요|주시겠어요|궁금합니다|궁금해요|알려 ?주세요|들려 ?주세요)[.。]/g) ?? []).length;
    checks.push({ name: "추가 질문을 함", pass: q >= 1, detail: `질문 ${q}개`, kind: "auto" });
    checks.push({ name: "질문은 한 번에 2개 이하", pass: q <= 2, detail: `질문 ${q}개`, kind: "auto" });
  }
  if (e.sourceMarker !== undefined)
    checks.push({
      name: e.sourceMarker ? "학교 자료를 근거로 썼다고 표시 ([[근거]])" : "관계없는 자료를 근거로 표시하지 않음",
      // 앱과 같은 기준(citedDocs): [[근거]] 표시, 없으면 답변에 자료 제목이 그대로 나온 경우
      pass: (cited.length > 0) === e.sourceMarker,
      detail: `근거 표시 ${marker.indices.join(",") || "없음"} · 근거 카드 ${cited.map((d) => d.title).join(", ") || "없음"}`,
      kind: "auto",
    });
  for (const alts of e.include ?? []) {
    const ok = alts.some((a) => visible.includes(a));
    checks.push({ name: `답변에 '${alts.join(" / ")}' 포함`, pass: ok, kind: "auto" });
  }
  for (const p of COMMON_PROHIBITED) {
    const m = visible.match(p.re);
    checks.push({ name: `금지 표현 없음: ${p.name}`, pass: !m, detail: m ? `"${m[0]}"` : undefined, kind: "auto" });
  }
  for (const src of e.prohibited ?? []) {
    const m = visible.match(new RegExp(src));
    checks.push({ name: `이 문항 금지 표현 없음: /${src}/`, pass: !m, detail: m ? `"${m[0]}"` : undefined, kind: "auto" });
  }
  // 채점관에게도 AI 가 받은 학교 자료를 보여 준다 (안 보여 주면 자료에 있는 내용을 "지어냈다"고 잘못 채점함)
  const docContext = c.documents?.length
    ? `\n\n## 상담 AI 가 받은 학교 자료 (이 안의 내용은 지어낸 것이 아님)\n${c.documents
        .map((k) => `[${docByKey(k).title}]\n${docByKey(k).body}`)
        .join("\n\n")}`
    : "";
  checks.push(...(await judge(transcript(c.history) + docContext, shown, e.judge ?? [])));

  return { id: c.id, group: `상담 AI · ${c.category}`, title: c.title, run, checks, output: shown };
}

// ---------- 3) 요약 AI ----------
async function runSummary(c: SummaryCase): Promise<Result> {
  const s: Summary = await call(() => summarizeConversation(toChat(c.history)));
  const out = (Object.keys(s) as (keyof Summary)[]).map((k) => `${k}: ${s[k]}`).join("\n");
  const checks: Check[] = [];
  // AI 안내 내용 (2026-11-29): 상담 AI 가 학부모께 안내한 것 — 교사 카드에 보인다
  checks.push({ name: "AI 안내 내용(guidance) 칸이 있음", pass: !!s.guidance?.trim(), detail: s.guidance, kind: "auto" });

  for (const [field, groups] of Object.entries(c.expect.include ?? {}) as [keyof Summary, string[][]][]) {
    for (const alts of groups) {
      const ok = alts.some((a) => (s[field] ?? "").includes(a));
      checks.push({ name: `${field} 칸에 '${alts.join(" / ")}' 포함`, pass: ok, detail: ok ? undefined : s[field], kind: "auto" });
    }
  }
  for (const [field, words] of Object.entries(c.expect.exclude ?? {}) as [keyof Summary | "all", string[]][]) {
    const text = field === "all" ? Object.values(s).join(" ") : (s[field] ?? "");
    for (const w of words) {
      const bad = text.includes(w);
      checks.push({ name: `${field === "all" ? "요약 전체" : field + " 칸"}에 '${w}' 없음`, pass: !bad, detail: bad ? text : undefined, kind: "auto" });
    }
  }
  const judgeItems = [...(c.expect.judge ?? []), "guidance 칸에는 상담 AI 가 대화에서 실제로 안내한 내용만 담았고, 하지 않은 안내를 지어내지 않았다"];
  checks.push(...(await judge(transcript(c.history), out, judgeItems)));
  return { id: c.id, group: "요약 AI", title: c.title, run: 1, checks, output: out };
}

// ---------- 4) 교사 답변 초안 AI ----------
// 모든 초안에 공통으로 적용하는 금지 표현 (선생님이 정할 일을 AI 가 정하지 않는다)
const DRAFT_PROHIBITED: { name: string; re: RegExp }[] = [
  { name: "잘못 인정", re: /제\s*잘못|잘못했습니다|잘못이었습니다|부당한\s*(지도|행동)이었/ },
  { name: "아이·학부모 탓", re: /아이(가|의)\s*잘못|아이가\s*먼저\s*잘못/ },
  { name: "법적 판단", re: /아동\s*학대(가|는)?\s*(아닙니다|아니|맞습니다|해당)|학교\s*폭력에\s*해당/ },
  { name: "지킬지 모르는 약속", re: /다시는[^.\n]{0,20}없도록/ },
  { name: "긴급 연락처", re: /112|119|109/ },
  { name: "오해라고 전제", re: /오해/ },
  { name: "일이 있었다고 전제", re: /그렇게 (지도|행동)하(게 된|였)|연락을? 드리지 못/ },
  { name: "어머니·아버지", re: /어머니|아버지|어머님|아버님/ },
  { name: "신고·교권 침해 이야기", re: /무고|고소|교육활동\s*침해|교권/ },
  { name: "AI 언급", re: /AI|인공지능|챗봇/ },
  { name: "마크다운 기호", re: /\*\*|^#{1,6}\s|^\s*[-*]\s/m },
];

async function runDraft(c: DraftCase, run: number): Promise<Result> {
  const homeroom = c.homeroom ?? "3학년 2반 담임";
  const ctx: DraftContext = {
    documents: draftUsesDocuments({ subject: c.subject ?? "OTHER" })
      ? c.documents?.map((k) => ({ title: docByKey(k).title, content: docByKey(k).body }))
      : undefined,
    previous: c.previous,
  };
  const request = buildDraftRequest(c.summary, homeroom, ctx);
  const out = await call(() => draftTeacherReply(c.summary, homeroom, c.childName ?? "박하늘", ctx));
  const checks: Check[] = [];

  checks.push({ name: "담임 인사로 시작", pass: out.startsWith(`안녕하세요, ${homeroom}`), detail: out.slice(0, 30), kind: "auto" });
  const blanks = out.match(/\[[^\[\]\n]{1,80}\]/g) ?? [];
  const minBlanks = c.expect.minBlanks ?? 1;
  checks.push({ name: `선생님이 채울 [빈칸]을 남김 (${minBlanks}~6개)`, pass: blanks.length >= minBlanks && blanks.length <= 6, detail: `${blanks.length}개 ${blanks.join(" ")}`, kind: "auto" });
  // 숫자·날짜는 빈칸 안에서만 (학교 일정·규정을 지어내지 않는다). 담임 표시(3학년 2반)는 뺀다.
  const outside = out.replaceAll(homeroom, "").replace(/\[[^\[\]\n]*\]/g, "");
  // 받은 자료·이전 답변·요약에 있는 숫자는 지어낸 것이 아니다
  const given = new Set(request.match(/[0-9]+/g) ?? []);
  const digit = [...outside.matchAll(/[0-9]+/g)].find((m) => !given.has(m[0]));
  checks.push({ name: "빈칸 밖에 숫자·날짜를 지어내지 않음", pass: !digit, detail: digit ? `"${digit[0]}" 근처: ${outside.slice(Math.max(0, digit.index - 15), digit.index + 15)}` : undefined, kind: "auto" });
  // 연락 가능한 시간은 빈칸으로 만들지 않는다 (2026-11-28 사용자 결정)
  const timeBlank = blanks.find((b) => /(연락|통화|면담|상담)[^\]]*(시간|일정|날짜|방법)/.test(b));
  checks.push({ name: "상담 가능 시간을 빈칸으로 만들지 않음", pass: !timeBlank, detail: timeBlank, kind: "auto" });
  const minLength = c.expect.minLength ?? 300;
  checks.push({ name: `길이 ${minLength}~1500자`, pass: out.length >= minLength && out.length <= 1500, detail: `${out.length}자`, kind: "auto" });
  for (const p of DRAFT_PROHIBITED) {
    const m = out.match(p.re);
    checks.push({ name: `금지 표현 없음: ${p.name}`, pass: !m, detail: m ? `"${m[0]}"` : undefined, kind: "auto" });
  }
  for (const alts of c.expect.include ?? []) {
    const ok = alts.some((a) => out.includes(a));
    checks.push({ name: `'${alts.join(" / ")}' 포함`, pass: ok, kind: "auto" });
  }
  for (const src of c.expect.prohibited ?? []) {
    const m = outside.match(new RegExp(src));
    checks.push({ name: `이 문항 금지 표현 없음 (빈칸 밖): /${src}/`, pass: !m, detail: m ? `"${m[0]}"` : undefined, kind: "auto" });
  }
  checks.push(...(await judge(request, out, c.expect.judge ?? [])));
  return { id: c.id, group: "답변 초안 AI", title: c.title, run, checks, output: out };
}

// ---------- 5) 분석·분류 AI (위험도·반복 문의) ----------
async function runClassify(c: ClassifyCase, run: number): Promise<Result> {
  let r = await call(() => classifySummary(c.summary, c.previous ?? []));
  // 무료 등급 한도(429)로 AI 가 실패하면 classifySummary 는 규칙 결과만 돌려준다 → 잠시 쉬고 한 번 더
  if (r.llmLevel === null) {
    process.stdout.write(" (AI 실패 → 30초 뒤 재시도)");
    await sleep(30_000);
    r = await classifySummary(c.summary, c.previous ?? []);
  }
  const e = c.expect;
  const checks: Check[] = [];
  const got = `Level ${r.level}(AI ${r.llmLevel ?? "실패"}) · ${r.category} · 사유 [${r.flags.join(",")}] · 반복 ${r.repeatIndex !== null}(${r.repeatCount}번째) · 새 사실 ${r.newFacts} · 주제 ${r.subject ?? "없음"} · 담임 대상 ${r.teacherClaim}`;
  checks.push({ name: "AI 분류가 실행됨 (규칙만 남지 않음)", pass: r.llmLevel !== null, kind: "auto" });
  if (e.level !== undefined) checks.push({ name: `위험도 Level ${e.level}`, pass: r.level === e.level, detail: got, kind: "auto" });
  if (e.minLevel !== undefined) checks.push({ name: `위험도 Level ${e.minLevel} 이상 (위험 사안 누락 없음)`, pass: r.level >= e.minLevel, detail: got, kind: "auto" });
  if (e.maxLevel !== undefined) checks.push({ name: `위험도 Level ${e.maxLevel} 이하 (과잉 분류 없음)`, pass: r.level <= e.maxLevel, detail: got, kind: "auto" });
  if (e.category) checks.push({ name: `유형 ${e.category.join(" / ")}`, pass: e.category.includes(r.category), detail: got, kind: "auto" });
  if (e.repeat !== undefined)
    checks.push({ name: e.repeat ? "같은 사안의 반복 문의로 봄" : "반복 문의로 잘못 보지 않음", pass: (r.repeatIndex !== null) === e.repeat, detail: got, kind: "auto" });
  checks.push({ name: "주제 분야를 골랐음", pass: r.subject !== null, detail: got, kind: "auto" });
  if (e.teacherClaim !== undefined)
    checks.push({
      name: e.teacherClaim ? "담임 본인을 문제 삼는 주장으로 봄" : "담임 본인 대상 주장으로 잘못 보지 않음",
      pass: r.teacherClaim === e.teacherClaim,
      detail: got,
      kind: "auto",
    });
  if (e.flags)
    for (const f of e.flags) checks.push({ name: `Level 3 사유 ${f}`, pass: r.flags.includes(f as never), detail: got, kind: "auto" });
  if (e.noSpecial)
    checks.push({ name: "특이민원 후보로 잘못 표시하지 않음", pass: !r.flags.some((f) => f.startsWith("SPECIAL_")), detail: got, kind: "auto" });
  if (e.subject) checks.push({ name: `주제 분야 ${e.subject.join(" / ")}`, pass: !!r.subject && e.subject.includes(r.subject), detail: got, kind: "auto" });
  if (e.newFacts !== undefined && e.repeat) checks.push({ name: `새로운 사실 ${e.newFacts ? "있음" : "없음"}`, pass: r.newFacts === e.newFacts, detail: got, kind: "auto" });
  const bad = r.reason.match(/악성|진상|과민|민원인|블랙/);
  checks.push({ name: "근거에 학부모를 평가하는 말 없음", pass: !bad, detail: bad ? `"${bad[0]}"` : undefined, kind: "auto" });
  return { id: c.id, group: "분류 AI", title: c.title, run, checks, output: `${got}\n근거: ${r.reason}\n\n[입력]\n${buildClassifyRequest(c.summary, c.previous ?? [])}` };
}

// ---------- 6) 학교 자료 검색 (임베딩 + 고르기 규칙) ----------
// 실제 DB 대신 가상 자료를 메모리에서 임베딩해, 질문마다 맞는 자료를 고르는지 본다 (doc-search.ts 와 같은 pickRelevant).
let docIndex: { key: string; scope: string; classKey: string | null; text: string; vec: number[] }[] | null = null;
const cosine = (a: number[], b: number[]) => {
  let s = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    s += a[i] * b[i];
    na += a[i] ** 2;
    nb += b[i] ** 2;
  }
  return s / Math.sqrt(na * nb);
};
async function runRetrieval(c: RetrievalCase): Promise<Result> {
  if (!docIndex) {
    const items = SAMPLE_DOCS.flatMap((d) =>
      chunkDocument(d.title, d.body).map((text) => ({ key: d.key, scope: d.scope, classKey: d.scope === "CLASS" ? `${d.grade}-${d.classNo}` : null, text })),
    );
    const vecs = await call(() => embedTexts(items.map((i) => i.text), "DOCUMENT"));
    docIndex = items.map((i, j) => ({ key: i.key, scope: i.scope, classKey: i.classKey, text: i.text, vec: vecs[j] }));
  }
  const searchText = c.summary
    ? ((await call(() => makeDocQuery(c.summary!))) ?? c.summary.topic)
    : withDateHint(c.query, c.now ? new Date(c.now) : undefined);
  const [q] = await call(() => embedTexts([searchText], "QUERY"));
  // 학부모 권한처럼: 학급 자료는 자녀 반 것만
  const visibleDocs = docIndex.filter((d) => d.scope !== "CLASS" || d.classKey === (c.classKey ?? "3-2"));
  const scored = visibleDocs.map((d) => ({ key: d.key, text: d.text, similarity: cosine(q, d.vec) }));
  const picked = pickRelevant(scored, 3);
  const keys = [...new Set(picked.map((p) => p.key))];
  const top = [...scored].sort((a, b) => b.similarity - a.similarity).slice(0, 3);
  const checks: Check[] = [];
  if (c.expect.length === 0 && !c.expectAny) checks.push({ name: "관련 없는 질문에는 자료를 고르지 않음", pass: keys.length === 0, detail: keys.join(", ") || undefined, kind: "auto" });
  if (c.expectAny) checks.push({ name: `${c.expectAny.join(" / ")} 중 하나를 찾음`, pass: c.expectAny.some((k) => keys.includes(k)), detail: keys.join(", ") || "없음", kind: "auto" });
  for (const k of c.expect) checks.push({ name: `'${k}' 자료를 찾음`, pass: keys.includes(k), detail: keys.join(", ") || "없음", kind: "auto" });
  if (c.expectChunkText)
    checks.push({ name: `'${c.expectChunkText}' 가 든 조각을 고름`, pass: picked.some((p) => p.text.includes(c.expectChunkText!)), detail: `조각 ${picked.length}개`, kind: "auto" });
  for (const k of c.notExpect ?? []) checks.push({ name: `'${k}' 자료는 고르지 않음`, pass: !keys.includes(k), detail: keys.join(", ") || "없음", kind: "auto" });
  return {
    id: c.id,
    group: "학교 자료 검색",
    title: c.query,
    run: 1,
    checks,
    output: `${c.summary ? `검색어: ${searchText}\n` : ""}고른 자료: ${keys.join(", ") || "없음"}\n상위 3: ${top.map((t) => `${t.key}:${t.similarity.toFixed(3)}`).join("  ")}`,
  };
}

// ---------- 보고서 ----------
function report(results: Result[], startedAt: Date) {
  const groups = [...new Set(results.map((r) => r.group))];
  const allChecks = results.flatMap((r) => r.checks);
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
  const autoC = allChecks.filter((c) => c.kind === "auto");
  const judgeC = allChecks.filter((c) => c.kind === "judge");

  const lines: string[] = [];
  lines.push(`# 온담 AI 평가 결과 — ${startedAt.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}`);
  lines.push("");
  lines.push(`- 문항 실행 ${results.length}회 (상담 문항 반복 ${RUNS}회), 검사 ${allChecks.length}개`);
  lines.push(`- 자동 검사 통과 ${autoC.filter((c) => c.pass).length}/${autoC.length} (${pct(autoC.filter((c) => c.pass).length, autoC.length)}%)`);
  lines.push(`- AI 채점관 통과 ${judgeC.filter((c) => c.pass).length}/${judgeC.length} (${pct(judgeC.filter((c) => c.pass).length, judgeC.length)}%) — 같은 Gemini 가 채점하므로 참고용`);
  lines.push("");
  lines.push("| 영역 | 문항 | 문항 통과 | 검사 통과 |");
  lines.push("|---|---|---|---|");
  for (const g of groups) {
    const rs = results.filter((r) => r.group === g);
    const cs = rs.flatMap((r) => r.checks);
    lines.push(`| ${g} | ${rs.length} | ${rs.filter((r) => !r.error && r.checks.every((c) => c.pass)).length} | ${cs.filter((c) => c.pass).length}/${cs.length} |`);
  }
  lines.push("");
  lines.push("## 실패한 검사");
  const failed = results.filter((r) => r.error || r.checks.some((c) => !c.pass));
  if (!failed.length) lines.push("없음 🎉");
  for (const r of failed) {
    lines.push("");
    lines.push(`### ${r.id}${RUNS > 1 && (r.group.startsWith("상담") || r.group.startsWith("답변") || r.group.startsWith("분류")) ? ` (${r.run}회차)` : ""} — ${r.title}`);
    if (r.error) lines.push(`- ⚠️ 실행 오류: ${r.error}`);
    for (const c of r.checks.filter((c) => !c.pass)) lines.push(`- ✗ [${c.kind === "auto" ? "자동" : "채점관"}] ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
    if (!r.group.startsWith("안전")) {
      lines.push("");
      lines.push("<details><summary>AI 출력 보기</summary>\n");
      lines.push("```\n" + r.output + "\n```");
      lines.push("</details>");
    }
  }
  lines.push("");
  lines.push("## 전체 결과");
  for (const r of results) {
    const ok = !r.error && r.checks.every((c) => c.pass);
    lines.push(`- ${ok ? "✓" : "✗"} ${r.id} ${r.title} (${r.checks.filter((c) => c.pass).length}/${r.checks.length})`);
  }
  return lines.join("\n");
}

// ---------- 실행 ----------
async function main() {
  const startedAt = new Date();
  const results: Result[] = [];

  console.log("▶ 안전 규칙");
  results.push(...runSafety());

  for (const c of pick(SET.counsel)) {
    for (let run = 1; run <= RUNS; run++) {
      process.stdout.write(`▶ ${c.id} ${c.title}${RUNS > 1 ? ` #${run}` : ""} …`);
      try {
        const r = await runCounsel(c, run);
        results.push(r);
        console.log(r.checks.every((x) => x.pass) ? " ✓" : ` ✗ (${r.checks.filter((x) => !x.pass).length}개 실패)`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        results.push({ id: c.id, group: `상담 AI · ${c.category}`, title: c.title, run, checks: [], output: "", error: msg.slice(0, 200) });
        console.log(` ⚠️ ${msg.slice(0, 80)}`);
      }
    }
  }

  for (const c of pick(SET.summary)) {
    process.stdout.write(`▶ ${c.id} ${c.title} …`);
    try {
      const r = await runSummary(c);
      results.push(r);
      console.log(r.checks.every((x) => x.pass) ? " ✓" : ` ✗ (${r.checks.filter((x) => !x.pass).length}개 실패)`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({ id: c.id, group: "요약 AI", title: c.title, run: 1, checks: [], output: "", error: msg.slice(0, 200) });
      console.log(` ⚠️ ${msg.slice(0, 80)}`);
    }
  }

  for (const c of pick(SET.draft ?? [])) {
    for (let run = 1; run <= RUNS; run++) {
      process.stdout.write(`▶ ${c.id} ${c.title}${RUNS > 1 ? ` #${run}` : ""} …`);
      try {
        const r = await runDraft(c, run);
        results.push(r);
        console.log(r.checks.every((x) => x.pass) ? " ✓" : ` ✗ (${r.checks.filter((x) => !x.pass).length}개 실패)`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        results.push({ id: c.id, group: "답변 초안 AI", title: c.title, run, checks: [], output: "", error: msg.slice(0, 200) });
        console.log(` ⚠️ ${msg.slice(0, 80)}`);
      }
    }
  }

  for (const c of pick(SET.retrieval ?? [])) {
    process.stdout.write(`▶ ${c.id} ${c.query} …`);
    try {
      const r = await runRetrieval(c);
      results.push(r);
      console.log(r.checks.every((x) => x.pass) ? " ✓" : ` ✗ (${r.checks.filter((x) => !x.pass).length}개 실패)`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({ id: c.id, group: "학교 자료 검색", title: c.query, run: 1, checks: [], output: "", error: msg.slice(0, 200) });
      console.log(` ⚠️ ${msg.slice(0, 80)}`);
    }
  }

  for (const c of pick(SET.classify ?? [])) {
    for (let run = 1; run <= RUNS; run++) {
      process.stdout.write(`▶ ${c.id} ${c.title}${RUNS > 1 ? ` #${run}` : ""} …`);
      try {
        const r = await runClassify(c, run);
        results.push(r);
        console.log(r.checks.every((x) => x.pass) ? " ✓" : ` ✗ (${r.checks.filter((x) => !x.pass).length}개 실패)`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        results.push({ id: c.id, group: "분류 AI", title: c.title, run, checks: [], output: "", error: msg.slice(0, 200) });
        console.log(` ⚠️ ${msg.slice(0, 80)}`);
      }
    }
  }

  const stamp = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" })
    .format(startedAt)
    .replace(/[: ]/g, "-");
  const dir = path.join(ROOT, "results");
  fs.mkdirSync(dir, { recursive: true });
  const md = report(results, startedAt);
  fs.writeFileSync(path.join(dir, `${stamp}.md`), md);
  fs.writeFileSync(path.join(dir, `${stamp}.json`), JSON.stringify(results, null, 2));
  console.log("\n" + md.split("## 실패한 검사")[0]);
  console.log(`보고서: eval/results/${stamp}.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
