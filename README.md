# AI 비서실 대시보드 (ai-office-web)

GitHub Pages에 그대로 올리는 정적 프런트엔드입니다. 빌드 없음, 서버 없음.
릴레이 서버(`ai-office-relay`)와 Google 로그인만 연결하면 동작합니다.

- 파일: `index.html`, `app.js`, `style.css`, `config.js`
- 세션 토큰은 **sessionStorage에만** 저장합니다. 탭을 닫으면 사라집니다.
- API가 `401`을 돌려주면 즉시 로그아웃 화면으로 돌아갑니다.
- 비밀값은 하나도 없습니다. `config.js`에는 클라이언트 ID와 릴레이 주소만 넣습니다.

## 1. 채울 값 두 개 (`config.js`)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "000000000000-xxxxxxxx.apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com",
};
```

## 2. 탭 구성

### 비서실 지시
- 대상 선택: 🥒 **피클AI**(실행·정리) / 🎼 **메타 뮤즈**(기획·아이디어) / 🐦 **네이버 버드**(네이버 담당)
- 한 번 지시하고 답을 받습니다. `source`는 고른 대상(`pickle` / `agent-room` / `naver-bird`), `meeting_turns`는 1입니다.
- **25초마다** 새 피드를 확인하고, 답이 화면에 뜨면 그 항목을 바로 `replies-ack`로 확인 처리합니다.

### 에이전트 채팅방
- **28초마다** `/api/agent-chat/feed`를 동기화합니다.
- 나(오른쪽 노랑 `#FEE500`) · 피클AI(왼쪽 민트) · 메타 뮤즈(왼쪽 연보라) · 네이버 버드(왼쪽 연초록 + `#03C75A` 왼쪽 굵은 선)로 아바타·이름표·말풍선이 나뉩니다.
- 1턴 머리말 `[자동 회의 n/m] 주제`는 떼고 주제 원문만 보여 줍니다.
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지(`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접습니다.
- 입력창 위 토글
  - `💬 1회 질문` — 한 번 묻고 답을 받습니다(답은 메타 뮤즈).
  - `🤝 자동 회의` — `4턴 / 6턴 / 8턴` 알약이 나타납니다(기본 4턴). 고른 값은 sessionStorage에 남고 `meeting_turns`로 전송됩니다.
- 메시지마다 `회의 n/N` 배지가 붙고, 상태줄에는 `다음 답변을 기다려요`가 표시됩니다.
- `🧹 정리`는 오래된 대화를 접어 화면에서만 감추고, `↩ 되돌리기`로 되살립니다. 서버 기록은 건드리지 않습니다.

## 3. GitHub Pages 배포

```bash
git init
git add .
git commit -m "AI 비서실 대시보드"
git branch -M main
git remote add origin https://github.com/<아이디>/ai-office-web.git   # Public 저장소
git push -u origin main
```

저장소 → **Settings → Pages** → Source: `Deploy from a branch` → Branch: `main` / `/(root)` → Save.
1~2분 뒤 `https://<아이디>.github.io/ai-office-web/` 이 열립니다.

## 4. 배포 후 반드시 할 일

1. **Google Cloud Console → 사용자 인증 정보 → OAuth 클라이언트(웹)** 의
   `승인된 JavaScript 원본`에 `https://<아이디>.github.io` 를 추가합니다.
   (`/ai-office-web` 경로는 넣지 말고 도메인까지만)
2. 릴레이 Render 서비스의 `ALLOWED_ORIGINS` 를 같은 주소로 맞춥니다.
3. `config.js`의 두 값을 실제 값으로 바꾸고 다시 푸시합니다.

## 5. 모바일

390px 폭에서도 두 탭 모두 한 화면 폭에 맞게 동작하도록 `@media (max-width: 480px)` 규칙을 넣었습니다.
말풍선 최대 폭 84%, 대상 카드 3열 유지, 입력창은 하단 고정형 레이아웃입니다.
