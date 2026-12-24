"use client";

import { useEffect, useRef, useState } from "react";
import { useLogout } from "@/components/LogoutButton";
import { Icon } from "@/components/brand/icons";

// 휴대폰 교사 화면의 계정 버튼. 누르면 이름과 [로그아웃] 이 나온다.
export function AccountMenu({ userName }: { userName: string }) {
  const [open, setOpen] = useState(false);
  const [pending, logout] = useLogout("/login");
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={boxRef} className="relative flex-none">
      <button
        ref={buttonRef}
        type="button"
        aria-label="내 계정, 로그아웃"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex size-11 items-center justify-center rounded-full border border-[#E3EEDD] bg-parent-bubble text-deep-green"
      >
        <Icon name="user" size={20} />
      </button>
      {open && (
        <div className="absolute top-[calc(100%+6px)] right-0 z-20 flex w-max max-w-[260px] min-w-[180px] flex-col gap-1 rounded-2xl border border-line bg-white p-2 shadow-[0_16px_40px_rgba(15,77,58,0.16)]">
          <span className="px-3 pt-2 pb-1 text-sm text-muted">{userName}</span>
          <button
            type="button"
            disabled={pending}
            onClick={logout}
            className="flex min-h-11 items-center rounded-xl px-3 text-left text-[15px] font-bold text-deep-green hover:bg-bg-soft disabled:opacity-60"
          >
            {pending ? "로그아웃 중…" : "로그아웃"}
          </button>
        </div>
      )}
    </div>
  );
}
