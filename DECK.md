# WINK 발표 장표 (웹 장표) 작업 가이드

> 이 문서는 WINK 발표 장표를 **여러 사람이 함께, 그리고 터미널 Claude(Claude Code)로도** 이어서 만들 수 있게 지금까지 정한 내용을 모은 기준 문서입니다.
> 장표 작업을 시작하기 전에 이 문서를 먼저 읽어 주세요. Claude Code에게 일을 맡길 때도 "DECK.md를 읽고 시작해"라고 알려 주면 됩니다.

---

## 1. 한 줄 요약

- 장표는 PPT·Keynote가 아니라 **웹페이지(HTML)** 로 만든다.
- 장표는 WINK 로컬 서버(`server/server.js`, 포트 3000)가 **`/deck` 주소로 함께 보여준다.**
  - `http://<서버 주소>:3000/` → 기존 **컨트롤보드** (발표자가 시연을 조작하는 화면, 그대로 둠)
  - `http://<서버 주소>:3000/deck/` → **발표 장표** (프로젝터에 띄우는 화면)
- 장표는 페이지마다 개별 모션이 있고, 모바일 프로토타입·영상·**안경(ESP) 카메라 실시간 화면**·윙맨 상태·자막이 들어갈 수 있다.
- 디자인 원본은 **Figma**, 각 요소의 종류는 Figma 어노테이션 태그 **`[영상]` `[모션]` `[esp카메라]`** 로 표시한다.

---

## 2. 왜 이렇게 정했나 (결정 기록)

| 결정 | 이유 |
|---|---|
| 정적 슬라이드 도구 대신 웹 장표 | 페이지별 모션, 돌아가는 모바일 프로토타입, 영상, 실시간 카메라를 한 화면에 자유롭게 넣기 위해 |
| 장표를 같은 서버의 `/deck`에서 띄움 | 안경 사진(`/frame.jpg`)과 실시간 이벤트(`/events`)를 **같은 주소**에서 받으면 브라우저 보안 문제(CORS, 혼합 콘텐츠)가 없다. 컨트롤보드(`/`)와는 별개 페이지라 서로 영향 없음 |
| 장표를 인터넷(Vercel 등)에 배포해서 발표하지 않음 | https로 배포한 페이지는 `http://192.168.x.x` 같은 내부망 주소를 브라우저가 막는다. 서버가 클라우드로 사진을 올리게 하면 발표장 인터넷에 시연이 좌우되고 얼굴 사진이 외부로 나간다. **배포본은 발표 후 공유용(실시간 카메라 대신 녹화 영상)으로만** 쓴다 |
| 노트북·안경(ESP)·서버는 같은 Wi-Fi | 발표 노트북 OS, 발표장 Wi-Fi, ESP Wi-Fi 모두 동일 네트워크를 쓰는 것으로 확정 |
| 시나리오 버튼도 상태·자막 신호를 보냄 | 원래 시나리오 버튼(예: 플러팅, 매력 포인트)은 대답이 끝난 뒤 기록만 남았다. 장표에서 "생각하는 중 → 대답 자막"이 음성 대화와 똑같이 보이도록 서버에 신호를 추가했다 (아래 5장) |

> 참고: 시나리오 버튼의 대답은 **미리 녹음된 값이 아니다.** 미리 정해둔 질문(예: "상대 매력 포인트 알려줘")을 Gemini에 보내고 대답은 그때그때 생성된다. 생각하는 시간도 실제로 있다. 신호는 그 실제 과정을 화면에 보여줄 뿐이다.

---

## 3. 실행 방법

### 발표·확인용 (실제 서버)
```bash
cd server
npm start            # 또는 node server.js
```
- 장표: `http://localhost:3000/deck/` (같은 Wi-Fi의 다른 기기에서는 `http://192.168.145.140:3000/deck/`)
- 컨트롤보드: `http://localhost:3000/`
- 특정 페이지로 바로 가기: 주소 끝에 `#3` (3번째 슬라이드)

### 장표만 만들 때 (안경·Gemini 없이)
```bash
node server/deck-mock.js     # http://localhost:3100/deck/
```
- 2초마다 가짜 사진, 10초마다 "생각 중 → 자막 → 대기"를 흉내 내는 **시험용 서버**. 실제 서버와 주소·이벤트 이름이 같다. 발표 때는 쓰지 않는다.

### 더블클릭으로 여는 한 파일 장표 (서버 수정 없이)
```bash
node server/deck-bundle.js http://192.168.145.140:3000 WINK-장표.html
```
- 폰트·슬라이드·코드를 모두 넣은 HTML 파일 하나가 만들어진다. Finder에서 **더블클릭**하면 열린다.
- 안경 사진은 지정한 서버의 `/frame.jpg`를 2초마다 받아 온다. (서버에 이 패치가 없어도 사진은 나온다. 상태·자막은 서버에 패치가 있어야 나온다)
- 슬라이드를 고친 뒤에는 이 명령을 다시 실행해 파일을 새로 만든다.

### 장표를 다른 주소에서 열 때
- 주소 뒤에 `?server=http://192.168.145.140:3000` 을 붙이면 그 서버의 카메라·이벤트를 받는다. (브라우저에 기억됨, `?server=` 로 비우면 초기화)
- 이를 위해 `/events`, `/frame.jpg` 에 `Access-Control-Allow-Origin: *` 를 붙여 두었다.

### 발표 중 키보드
| 키 | 동작 |
|---|---|
| → / Space / PageDown / 화면 클릭 | 다음 |
| ← / PageUp | 이전 |
| ↓ / ↑ | 다음 / 이전 챕터 (플로우 구간, 왼쪽 점 하나 = 챕터 하나) |
| 1~4 | 플로우 탭 이동 (00 프로필 만들기 ~ 03 직접 만나기) |
| M | 모바일 UI **영상 ↔ 직접하기** 전환 (모든 폰 공통, 브라우저에 기억) |
| G | 구간 이동 막대(인트로·리서치·WINK 소개·서비스 플로우·마무리) 고정/해제. 화면 위쪽에 마우스를 올려도 나타남 |
| Home / End | 처음 / 끝 |
| F | 전체화면 |
| H | 발표자 표시(페이지 번호, 서버 연결 상태) 보이기/숨기기 |
| R | 현재 슬라이드 모션 다시 재생 |

---

## 4. 폴더 구조

```
server/
├─ server.js              # /deck 경로, 시나리오 상태·자막 신호, CORS 추가됨
├─ deck-mock.js           # 장표 시험용 가짜 서버 (발표 때 X)
├─ deck-bundle.js         # 장표를 더블클릭용 HTML 한 파일로 묶기
└─ public/
   ├─ index.html          # 컨트롤보드 (기존, 건드리지 않음)
   └─ deck/
      ├─ index.html       # 장표 뼈대 (거의 안 고침)
      ├─ deck.css         # 공통 스타일·토큰·모션 프리셋·카메라 패널 스타일
      ├─ deck.js          # 장표 엔진: 1920x1080 무대 확대/축소, 넘기기, 슬라이드 진입/이탈 처리
      ├─ live.js          # 서버 실시간 연결(카메라·상태·자막) + [esp카메라] 패널
      ├─ fonts/           # Pretendard (오프라인에서도 되게 파일로 포함)
      ├─ slides/
      │  ├─ manifest.json # 슬라이드 순서 ["s02-explore.html", ...]
      │  └─ s02-explore.html
      ├─ media/           # [영상] 파일, 카메라 대비 영상
      └─ assets/          # 이미지 등
```

---

## 5. 서버가 보내는 실시간 정보 (장표에서 쓰는 것)

| 주소 | 내용 |
|---|---|
| `GET /frame.jpg` | 안경 카메라가 마지막으로 찍은 사진 (JPEG, 640x480). 사진이 아직 없으면 404 |
| `GET /events` | 실시간 이벤트 스트림 (SSE) |

`/events` 이벤트:

| 이벤트 | 데이터 | 언제 |
|---|---|---|
| `frame` | `{}` | 안경이 새 사진을 보냈을 때. **약 2초에 1장** (`firmware/glasses`의 `FRAME_INTERVAL_MS = 2000`) |
| `state` | `{ state, source? }` | 윙맨 상태가 바뀔 때. `idle`(대기) · `listening`(듣는 중) · `thinking`(생각하는 중) · `answering`(대답하는 중). 시나리오 버튼이면 `source: 'scenario'` |
| `input` | `{ text }` | 음성 대화: 사용자가 한 말 (글자 조각) |
| `output` | `{ text }` | 음성 대화: 윙맨 대답 (글자 조각) |
| `caption` | `{ source:'scenario', role:'user'\|'wink', text, done }` | 시나리오 버튼·글로 물어보기의 질문과 대답 (대답은 글자 조각, 끝나면 `done:true`) |

- 음성 대화 상태 흐름: 호출 → `listening` → 말 끝 → `thinking` → 첫 대답 → `answering` → 끝 → `idle` (`server/voiceSession.js`)
- 시나리오 버튼 흐름: 버튼 → `thinking` → 첫 대답 → `answering` → 끝/오류 → `idle` (`server/server.js`의 `askAndSpeak`)
- 컨트롤보드의 '들은 말/대답' 칸과 섞이지 않게 시나리오 자막은 `caption`이라는 별도 이벤트로 보낸다.
- 장표 쪽에서는 `live.js`가 `input`/`output`도 `caption` 형식(`source:'voice'`)으로 바꿔 주므로 **장표 코드는 `caption` 하나만 들으면 된다.**

---

## 6. Figma → 슬라이드 만드는 규칙

### 6.1 기본
- Figma 장표 프레임은 **1920x1080**. 웹 장표도 1920x1080 좌표 그대로 만들고, 창 크기에는 `deck.js`가 비율 유지로 맞춘다. → Figma의 x, y, 크기를 **px 그대로** 옮기면 된다.
- 슬라이드 하나 = 파일 하나: `slides/sNN-이름.html`. 순서는 `slides/manifest.json`에서 정한다.
- 슬라이드 최상위는 `<section class="slide" data-id="이름" data-figma="노드ID">`. 원본 Figma 노드 ID를 꼭 적는다.
- 위치는 `class="abs"` + `style="left/top/width/height"` 절대 좌표. 텍스트 묶음은 Figma 오토레이아웃 간격대로 margin으로 쌓는다.
- 폰트는 **Pretendard** (파일 포함). 웨이트: Regular 400 / SemiBold 600 / Bold 700.
- 공통 토큰(`deck.css`의 `:root`): `--ink #1a1c22`, `--gray #656c76`, `--pink #ff54a9`, `--pink-soft rgba(255,84,169,.15)`, `--highlight #f8d6e8`, `--bg #f8fafc`
- 공통 클래스: `.chip`(번호 라벨), `.h1`(48 SemiBold, 행간 135%), `.body`(24 Regular, 행간 35px), `.hl`(형광펜 강조), `.glow`(흐린 원)
- Figma 레이어 블러 값은 CSS `filter: blur()`에 **절반 값**으로 넣는다 (Figma 200 → CSS 100px).
- 줄바꿈은 Figma와 똑같이 보이도록 `<br>`로 고정한다.

### 6.2 어노테이션 태그 → 구현 방법

Figma에서 요소에 어노테이션을 달 때 태그를 맨 앞에 쓴다. 예) `[esp카메라] 실시간으로 받아와줘`, `[모션] 왼쪽에서 순서대로 등장`, `[영상] media/demo-wing.mp4`

| 태그 | 구현 | 마크업 |
|---|---|---|
| `[esp카메라]` | 그 자리(크기·모서리 그대로)에 안경 실시간 시야. 새 사진을 미리 받아 둔 뒤 번쩍임 없이 바로 교체, 왼쪽 위 `LIVE · 윙맨 시야` 표시. 8초 넘게 새 사진이 없으면 표시가 회색으로 바뀌고, 대비 영상을 지정했다면 그 영상으로 바뀐다 | `<div class="esp-cam" data-esp data-fallback="media/대비영상.mp4" style="left:..;top:..;width:..;height:..;"></div>` |
| `[모션]` | 슬라이드에 들어올 때마다 재생. 기본 프리셋: `fade`, `fade-up`, `scale-in`. 순서는 `animation-delay`로. 프리셋으로 안 되는 모션은 해당 슬라이드 파일 안에 `<style>`/`<script>`로 따로 만든다 (`slide:enter` 이벤트 사용) | `<h1 data-motion="fade-up" style="animation-delay:.2s">` |
| `[영상]` | 슬라이드에 들어오면 처음부터 자동 재생, 나가면 멈춤. 파일은 `media/`에 | `<video data-video src="media/파일.mp4" muted playsinline></video>` |
| `[영상]` 클릭형 ([일괄] 규칙) | 클릭하면 그 자리에서 화면 가득(라운딩 없이) 커지며 재생. 스페이스·클릭 멈춤/재생, ESC로 닫으면 제자리로 줄어든다. 포스터는 모서리 없는 원본 프레임을 쓴다 | `<div class="vid" data-src="media/파일.mp4" style="left:..;top:..;width:..;height:..;border-radius:30px;"><img src="포스터.jpg"><i class="vid-play"></i></div>` |
| (태그 없음) | **자동 등장 모션**: `data-motion`이 없는 글은 `fade-up`, 박스·이미지·폰은 `rise`, 형광펜(`.mark`)은 `wipe`로 읽는 순서대로 0.1초씩 시차를 두고 등장한다 (`deck.js`가 자동으로 붙임). 뒤로 가면 위에서 내려온다 | — |

**플로우 구간 (상단 탭 + 왼쪽 점 캐러셀)**: 슬라이드에 `.steps`(현재 탭에 `class="on"`)만 넣으면 `deck.js`가 탭 바와 왼쪽 점을 하나로 띄워 둔다. 점 개수·위치는 자동 계산 — 같은 탭에서 소제목(`.lbl`)이 같은 연속 슬라이드가 점 하나, 현재 점은 소제목 줄 가운데에 맞춰진다. 소제목이 달라도 같은 점으로 묶고 싶으면 `<section data-chapter="메기 등장">`. 탭·점은 클릭하면 해당 위치로 이동한다.

**상태·자막** (어노테이션에 "자막"이나 "상태"가 적혀 있으면):
```html
<div class="esp-state" id="s05-state"></div>
<div class="esp-caption" id="s05-cap"></div>
<script>
  // 슬라이드 파일 안에 넣는다. live.js의 WinkLive를 쓴다.
  (() => {
    const L = { idle: '', listening: '듣는 중…', thinking: '생각하는 중…', answering: '' };
    const st = document.getElementById('s05-state'), cap = document.getElementById('s05-cap');
    WinkLive.on('state', (d) => { st.textContent = L[d.state] ?? ''; if (d.state === 'thinking' || d.state === 'listening') cap.textContent = ''; });
    WinkLive.on('caption', (d) => { if (d.role === 'wink' && d.text) cap.textContent += d.text; });
  })();
</script>
```
> 슬라이드 파일 안의 `<script>`는 `deck.js`가 슬라이드를 불러올 때 실행해 준다. 다른 슬라이드와 이름이 겹치지 않게 위처럼 `(() => { ... })()`로 감싸고, id에는 슬라이드 번호를 붙인다.

**모바일 UI (실제 프로토타입)**: `deck/proto/`에 원본 프로토타입(https://wink-ui-wheat.vercel.app)을 그대로 복사해 두고 폰 프레임 안에 띄운다. 슬라이드에는 `<div class="proto" data-scene="장면" style="left:..;top:.."></div>`만 넣으면 된다. 장면 대본(가상 손가락이 누르는 순서)은 `proto/bridge.js`의 `SCENES`에 있다 — profile, balance, wing, explore, match, feed, guess, course, meggi, report. 폰 아래 버튼(영상/직접하기/↺) 또는 M 키로 전환. 프로토타입을 고치면 `proto/index.html`을 새로 받아 덮어쓰고, 맨 아래 `<script src="bridge.js">` 한 줄과 글꼴 경로(`../fonts/`)만 다시 넣는다.

**모바일 프로토타입(예전 방식 메모)**: 장표 안 아이폰 프레임에 HTML로 다시 만든 화면을 넣어 실제로 탭·스와이프되게 만든다. (Figma 프로토타입 임베드는 인터넷·공개 링크가 필요하고 느려서 시연용으로 쓰지 않는다.) 프로토타입 안을 클릭해도 다음 장으로 넘어가지 않게 감싸는 요소에 `data-interactive`를 붙인다.

### 6.3 터미널 Claude로 슬라이드 하나 만드는 순서
1. Figma 링크에서 노드 ID를 확인하고, Figma MCP로 **스크린샷 + 레이어 정보(좌표·폰트·색) + 어노테이션**을 읽는다.
2. `slides/sNN-이름.html`을 만들고 `manifest.json`에 순서대로 추가한다.
3. 어노테이션 태그대로 `[esp카메라]` `[모션]` `[영상]`을 위 표의 마크업으로 넣는다.
4. `node server/deck-mock.js`로 띄워 확인하고, 가능하면 Figma 스크린샷과 나란히 비교한다.
5. 실제 서버(`npm start`)에서 `/deck/`으로 한 번 더 확인한다.

---

## 7. 공동 작업 규칙

- **슬라이드 파일 단위로 나눠서** 작업한다. 같은 슬라이드 파일을 두 사람이 동시에 고치지 않는다.
- `manifest.json`, `deck.css`, `deck.js`, `live.js`는 여러 사람이 같이 쓰는 파일이다. 고칠 때는 팀에 먼저 알리고 작은 단위로 커밋한다.
- 슬라이드 전용 스타일은 `deck.css`에 넣지 말고 슬라이드 파일 안 `<style>`에 `[data-id="이름"]`으로 범위를 좁혀서 넣는다.
- 영상은 발표 화질로 압축해서(가능하면 1080p H.264, 수십 MB 이하) `media/`에 넣는다. 너무 큰 파일은 Git에 올리기 전에 팀과 상의.
- API 키는 `server/.env`에만 둔다. 장표 코드에 키나 개인정보를 넣지 않는다.
- 컨트롤보드(`server/public/index.html`)는 장표 작업 때문에 고치지 않는다.

---

## 8. 발표 당일 체크리스트

- [ ] 노트북·안경·(컨트롤러) 같은 Wi-Fi 연결 확인
- [ ] `npm start` → 컨트롤보드 `/`에서 브릿지 연결, 카메라 사진 들어오는지 확인
- [ ] 프로젝터 화면에 `/deck/` 열고 **F**로 전체화면, **H**로 발표자 표시 숨기기
- [ ] `[esp카메라]` 슬라이드에서 LIVE 표시가 빨간 점으로 깜빡이는지 확인 (회색이면 사진이 8초 넘게 안 옴)
- [ ] 카메라 대비 영상(`data-fallback`)이 지정되어 있는지 확인
- [ ] 컨트롤보드는 다른 창이나 태블릿·폰에서 열어 두기
- [ ] 브라우저 캐시 때문에 예전 화면이 보이면 새로고침(⌘+Shift+R)

---

## 9. 진행 현황

| 슬라이드 | Figma 노드 | 파일 | 태그 | 상태 |
|---|---|---|---|---|
| 02 탐색하기 | `1809:9650` | `slides/s02-explore.html` | `[esp카메라]` 오른쪽 패널 | 완료. 시험 서버로 실시간 교체 확인. **실제 안경 연결 확인은 발표 노트북에서 필요** |

### 남은 일 (TODO)
- [ ] 나머지 슬라이드 (Figma 보드 `장표 재구성` 섹션)
- [ ] 모바일 프로토타입 공통 아이폰 프레임 컴포넌트
- [ ] `[esp카메라]` 대비 영상 녹화 후 `media/`에 추가
- [ ] 발표 후 공유용 배포본 (실시간 카메라 → 녹화 영상으로 대체)

**단계 순서 등장**: 단계가 이어지는 장은 `<section ... data-steps="y">`를 붙인다. 그 y보다 위(제목)가 먼저 나오고, 아래는 왼쪽 단계부터 한 단계씩(그 단계의 글·그림·화살표를 함께) 차례로 나온다. 지금 s1-02, s1-04, s1-17에 붙어 있다.

**이어지는 장(번쩍임 없이)**: 앞 장의 끝 모습에서 그대로 이어서 움직이는 장은 `<section ... data-continue>`를 붙인다. 바로 앞 장에서 → 로 넘어올 때 겹침 페이드 없이 바로 바뀌어서 번쩍이지 않는다. 그 장의 첫 모습은 앞 장 끝 모습과 똑같이 맞춰 둔다. 지금 s1-08(앞 장 s1-07의 카드가 내려오며 제목 등장), s1-15(앞 장 s1-14의 문구가 위로 밀려 올라가며 작아짐)에 붙어 있다.
