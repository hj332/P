import type { MetadataRoute } from "next";

// 휴대폰 홈 화면에 추가했을 때의 이름과 아이콘. 여는 방식은 지금처럼 일반 브라우저(display: browser).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "온담 AI 상담실",
    short_name: "온담 AI",
    start_url: "/",
    display: "browser",
    background_color: "#FAFDF8",
    theme_color: "#0F4D3A",
    icons: [{ src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" }],
  };
}
