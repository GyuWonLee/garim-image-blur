import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

const title = "가림 — 빠르고 안전한 이미지 블러";
const description = "이미지의 원하는 영역만 드래그해 블러 처리하고, 저장하거나 클립보드에 복사하세요. 모든 작업은 브라우저 안에서만 이루어집니다.";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const imageUrl = `${protocol}://${host}/og.png`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      locale: "ko_KR",
      images: [{ url: imageUrl, width: 1728, height: 916, alt: "가림 — 가릴 곳만 쓱, 흔적 없이." }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [imageUrl],
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
