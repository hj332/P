// 온담 로고 "새싹 품은 말풍선" (design/ondam-update/DESIGN.md 4장, 2026-12-24 소용돌이 로고 대신).
//  light: 밝은 배경용 (--logo-green) / dark: 딥그린 배경용 (--logo-lime). 배경 네모·원 없이 로고만 쓴다.
// 탭 아이콘·홈 화면 아이콘은 public/brand/ 의 파일 (src/app/layout.tsx, manifest.ts).
const FILL = { light: "var(--logo-green)", dark: "var(--logo-lime)" } as const;

// 옆에 이름 글자가 있으므로 장식으로 처리한다. 로고만 있는 링크에는 링크 쪽에 aria-label="온담 AI 홈" 을 붙인다.
export function LogoMark({ on = "light", size = 40 }: { on?: keyof typeof FILL; size?: number }) {
  return (
    <svg viewBox="7 21 180 180" width={size} height={size} aria-hidden="true" className="block flex-none">
      <path
        fill={FILL[on]}
        d="M97 34C143 32 178 66 178 110C178 154.2 145.7 183.6 103.2 185.9V135.8C139.4 132.7 164.3 96.5 153 72C125.7 76 105.5 91.6 98 108.6C90.5 91.6 70.3 76 43 72C31.7 96.5 56.6 132.7 92.8 135.8V185.8C83.8 185.3 75.5 183.5 68 181C62.4 179.1 60.3 179.9 55.3 181.6C54.9 181.7 54.4 181.9 54 182L32 189C25 191 19 185 22 178L30 161C32 156 32 153 29 148C21 136 17 127 17 110C17 67 52 36 97 34Z"
      />
    </svg>
  );
}

// 헤더용 로고: 로고 + "온담 AI"
export function Wordmark({ size = 40 }: { size?: number }) {
  return (
    <span className="flex items-center gap-2.5 text-deep-green">
      <LogoMark size={size} />
      <span className="text-[26px] font-black tracking-[-0.5px]">
        온담 <span className="font-bold text-leaf">AI</span>
      </span>
    </span>
  );
}

// 채팅의 온담 AI 프로필: 하얀 원 + 얇은 테두리, 로고는 원 지름의 70%
export function AiAvatar({ size = 38 }: { size?: number }) {
  return (
    <span
      className="box-border flex flex-none items-center justify-center rounded-full border border-[#CFE3C4] bg-white"
      style={{ width: size, height: size }}
    >
      <LogoMark size={size * 0.7} />
    </span>
  );
}
