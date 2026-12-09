<div align="center">

# 🩷 가림 · Garim

**사진 속 개인정보를 확대하고, 기울여, 빈틈 없이 가리는 브라우저 이미지 블러 도구**

![React](https://img.shields.io/badge/React_19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Canvas API](https://img.shields.io/badge/Canvas_API-E34F26?style=flat-square&logo=html5&logoColor=white)
![vinext](https://img.shields.io/badge/vinext-F38020?style=flat-square&logo=cloudflare&logoColor=white)

</div>

<br />

## 💡 소개

택배 송장, 메신저 캡처, 서류 사진처럼 이름·연락처·주소가 섞인 이미지를 공유하기 전에 **원하는 부분만 정확하게 블러 처리**하는 웹 도구입니다.

- 이미지는 **브라우저 안에서만 처리**됩니다. 서버로 업로드하지 않습니다.
- 기울어진 글자도 가릴 수 있도록 **선택 영역을 회전**할 수 있습니다.
- 작은 글씨도 놓치지 않게 **확대·이동하며 편집**할 수 있습니다.

<br />

## 🖼️ 화면

<div align="center">

| 시작 화면 | 편집 화면 |
| :---: | :---: |
| <img src="docs/images/main.jpg" width="420" alt="이미지를 끌어오거나 붙여넣는 시작 화면" /> | <img src="docs/images/editor.jpg" width="420" alt="이름·연락처를 블러 처리하고 주소 영역을 선택한 편집 화면" /> |

<sub>예시 이미지의 정보는 모두 가상입니다.</sub>

</div>

<br />

## ✨ 주요 기능

| 구분 | 기능 |
| --- | --- |
| 불러오기 | 파일 선택, 드래그 앤 드롭, 클립보드 붙여넣기(`Ctrl/⌘ + V`) |
| 영역 선택 | 드래그로 선택 → 8방향 핸들로 크기 조절, 회전 핸들·`±15°` 버튼으로 회전 |
| 블러 | 영역마다 블러 강도 지정, 적용한 블러를 다시 클릭해 수정·삭제 |
| 보기 | 50%~300% 확대/축소(휠·`+`/`-`), 사진 이동 모드, 화면 맞춤 |
| 기록 | 실행 취소·다시 실행(최대 20단계), 원본 복원 |
| 내보내기 | PNG 저장, 이미지 자체를 클립보드로 복사 |
| 키보드 | 방향키로 미세 이동(`Shift`는 크게), `Delete` 삭제, `Esc` 선택 취소 |

<br />

## 🛠 구현 포인트

- **회전된 사각형 블러**: 캔버스 `context.filter = blur(px)`와 회전 변환을 조합하고, 블러 영역 목록을 원본 위에 다시 합성해 언제든 수정할 수 있게 했습니다.
- **회전 좌표계 히트 테스트**: 포인터 좌표를 선택 영역의 로컬 좌표로 역회전해 이동·크기 조절·회전 핸들을 판정합니다.
- **큰 이미지 대응**: 긴 변이 3,200px을 넘으면 축소해 불러와 편집 성능을 유지합니다.
- **스냅샷 기반 Undo/Redo**: 블러 영역 배열을 복제해 쌓는 방식으로 최대 20단계 기록을 관리합니다.
- **개인정보 보호**: 네트워크 요청 없이 Canvas API만으로 처리합니다.

<br />

## 🚀 실행 방법

```bash
# Node.js 22.13 이상
npm install
npm run dev
```

| 명령어 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 실행 |
| `npm run build` | 프로덕션 빌드 |
| `npm test` | 빌드 후 렌더링 결과 테스트 |
| `npm run lint` | ESLint 검사 |

<br />

## 📁 구조

```
app/
├─ page.tsx        # 편집기 전체 (캔버스 렌더링, 선택·회전·블러, 단축키)
├─ garim/page.tsx  # /garim 경로 (같은 편집기)
├─ layout.tsx
└─ globals.css     # 블랙 & 네온 핑크 테마
tests/             # 렌더링 결과 테스트
```
