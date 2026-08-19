import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

const title = "가림 — 빠르고 안전한 이미지 블러";
const description = "사진을 확대해 정교하게 편집하고, 블러 영역의 크기와 각도를 조절한 뒤 저장하거나 복사하세요. 모든 작업은 브라우저 안에서만 이루어집니다.";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const imageUrl = `${protocol}://${host}/og-v4.png`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      locale: "ko_KR",
      images: [{ url: imageUrl, width: 1536, height: 1024, alt: "가림 — 확대하고, 기울여 빈틈 없이." }],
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
