# WINK SPEC

팀 3명이 ESP32 보드 + 노트북 서버 + 웹 화면으로 WINK(AI 윙맨) 프로토타입을 함께 만든다.
서비스 설명은 `CLAUDE.md`를 본다. 이 문서는 **무엇을 어떤 이름으로 만드는지**만 정한다.
여기 적힌 이름(파일, 함수, 포트, 이벤트, 화면 id)은 그대로 쓴다. 없는 이름이 필요하면 새로 만들지 말고 제안한다.

## 1. 전체 흐름

```
[컨트롤러 보드] --Wi-Fi(8081)--> [브릿지 보드] <--Wi-Fi(8080)--> [안경 보드]
                                      |
                                  USB 시리얼
                                      |
                              [노트북 서버(server)] --웹소켓--> Gemini Live API
                                      |
                              HTTP / SSE(/events)
                                      |
                              [웹 화면(server/public)]  http://localhost:3000
```

- 컨트롤러 버튼을 누르는 동안 WINK가 듣는다. (누름 `DOWN`, 뗌 `UP`)
- 안경 보드는 카메라 사진(JPEG)과 마이크 소리를 브릿지로 보낸다.
- 서버는 소리를 Gemini Live에 보내고, 응답을 글자와 소리로 웹 화면에 보여준다.
- 서보 보드는 AI가 말할 때 움직인다. (노트북 USB 시리얼 명령)

## 2. 영역과 담당 (파일 기준)

담당은 레인(작업 묶음) 단위로 나눈다. 담당 칸의 `lane-X`는 아래 "작업 현황"의 레인이다. 담당자는 바뀔 수 있다.

| 영역 | 종류 | 폴더 / 파일 | 담당 |
|---|---|---|---|
| 브릿지 | 보드에 올리는 코드 | `firmware/bridge/` | `fernwehs` (lane-C) |
| 안경 | 보드에 올리는 코드 | `firmware/glasses/` | `fernwehs` (lane-C) |
| 컨트롤러 | 보드에 올리는 코드 | `firmware/controller/` | (미정) |
| 서보 | 보드에 올리는 코드 | `firmware/servo/` | `jooyeonpark822` (lane-B) |
| 눈 | 보드에 올리는 코드 | `firmware/eyes/` | (미정) |
| 서버 | 노트북 서버 코드 | `server/*.js`, `server/*.py` | (미정). 단 lane 작업에 쓰는 파일은 아래 표를 따른다 |
| AI 말투·성격 | 노트북 서버 코드 | `server/geminiLive.js`의 `SYSTEM_INSTRUCTION`, `server/personas.js`, `server/partner.js`, `server/coaching.js` | `jooyeonpark822` (lane-A) |
| 웹 화면 | 웹 화면 코드 | `server/public/index.html` | (미정). 서보 시험 버튼(#9)만 `jooyeonpark822` |
| 호출어·모델 | 노트북 서버 코드 | `server/wakeword.py`, `server/wakeDetector.js`, `server/train_verifier.py`, `models/` | (미정) |

서버 파일 중 lane 작업으로 맡은 것:

| 파일 | 담당 | 이슈 |
|---|---|---|
| `server/servoSerial.js` (새 파일), `server/server.js` (`/servo/test` 경로만) | `jooyeonpark822` | #7, #8 |
| `server/bridgeSerial.js`, `server/voiceSession.js`, `server/serialReader.py` (소리를 제품으로 보내는 부분만) | `fernwehs` | #15 |

공용(바꾸면 양쪽이 같이 바뀌어야 하는 값)은 4장의 약속이다. 바꾸려면 먼저 팀에 알린다.

## 3. 보드

공통: 보드는 XIAO ESP32S3 (안경은 Sense). PlatformIO 환경 이름은 `seeed_xiao_esp32s3`. 내장 LED는 핀 21(켜짐 = LOW).

| 보드 | 폴더 | 하는 일 | 핀 |
|---|---|---|---|
| 브릿지 | `firmware/bridge` | Soft AP(`AP_SSID`)를 열고 TCP 두 포트를 받는다. 안경이 보낸 것을 USB 시리얼로 전달하고, 노트북이 보낸 것은 안경에 전달한다. 컨트롤러가 끊기면 안경에 `OFF`를 대신 보낸다. | - |
| 안경 | `firmware/glasses` | 카메라 JPEG와 마이크 소리를 프레임으로 만들어 브릿지 데이터 포트로 보낸다. `ON`/`OFF`를 받으면 보내기를 켜고 끈다. | 카메라 핀은 Sense 보드 기본값(`CAM_PIN_*`) |
| 컨트롤러 | `firmware/controller` | 버튼을 누르면 `DOWN\n`, 떼면 `UP\n`을 브릿지 제어 포트로 보낸다. | 버튼 `D4` (누르면 LOW, 내부 풀업) |
| 서보 | `firmware/servo` | USB 시리얼(115200) 명령으로 움직인다. | 신호선 `D0` |
| 눈 | `firmware/eyes` | Waveshare ESP32-S3-DualEye-NoTouch-LCD-1.28(XIAO가 아님, PlatformIO 환경 `eyes`). 부팅 때 microSD의 PNG 27장(SD 맨 바깥 `/eyes/`, 없으면 `/WINK_eyes_microSD/eyes/`. 파일 이름은 Figma "전자 눈 모션 템플릿" 규칙에 하트용 `heart_big`, `heart_pop`, `heart_pop2`와 부끄러움용 `shy_start`, `shy`, `shy_peek`(왼쪽·오른쪽)을 더한 것)을 PSRAM에 미리 올려 두고 두 동그란 화면(왼쪽 = LCD1, 오른쪽 = LCD2)에 기본 깜빡임(3~5초마다)을 계속 보여 준다. 화면 방향은 왼쪽 눈 시계방향 90도, 오른쪽 눈 반시계방향 90도다. 그림은 화면 전체(240x240)로 그려져 있어서, 도면의 "그래픽이 얻어질 영역"(지름 25.82mm = 화면의 79.4%, 중심이 아래로 2.215mm, 도면의 눈 사이 간격은 두 영역 가장자리끼리 22.42mm. 보드를 분리하지 않고 쓰면 실제 간격이 74.06mm라서, 눈을 화면 안에서 안쪽으로 약 2.37mm씩 붙인다(`USE_BOARD_AS_IS`))에 맞게 부팅 때 줄여서 옮겨 둔다. USB 시리얼 명령 `EYE WINK`(윙크 방식 C, 유지 1초), `EYE HEART`(하트가 커졌다 팡 터지며 조각이 퍼지는 모션을 2~3번 반복), `EYE SHY`(부끄러움)로 한 번씩 재생하고 끝나면 깜빡임으로 돌아간다. 아직 Wi-Fi(브릿지) 연결은 없다. | 보드 안쪽 배선이라 연결할 선은 없다. USB-C로 전원. 화면 SPI: `SCLK` 41, `MOSI` 42, `DC` 45, 화면1 `CS` 47 `RST` 48 `BL` 46, 화면2 `CS` 38 `RST` 8 `BL` 39. microSD(SD_MMC 1비트): `CLK` 17, `CMD` 21, `D0` 18 |

보드가 쓰는 Wi-Fi 이름과 비밀번호는 각 `main.cpp`의 `AP_SSID`, `AP_PASSWORD` 상수에 있다. (SPEC에는 적지 않는다)

## 4. 약속 (바꾸면 여러 영역이 같이 바뀐다)

### 4.1 네트워크 포트

| 이름 | 값 | 누가 | 용도 |
|---|---|---|---|
| `DATA_PORT` | 8080 | 브릿지가 열고 안경이 접속 | 안경 -> 브릿지 데이터, 노트북 -> 안경 제어 |
| `CONTROL_PORT` | 8081 | 브릿지가 열고 컨트롤러가 접속 | 컨트롤러 버튼 신호 |
| 서버 `PORT` | 3000 | 노트북 서버 | 웹 화면과 API |

### 4.2 안경 -> 노트북 프레임 (시리얼)

`[AA 55 A5 5A] [종류 1바이트] [길이 4바이트, little-endian] [데이터]`

| 종류 | 의미 | 데이터 |
|---|---|---|
| 1 | 카메라 사진 | JPEG 한 장 |
| 2 | 마이크 소리 | PCM 조각 (16kHz, 16비트, 모노) |
| 3 | 컨트롤러 버튼 | 1바이트 (1 = 누름, 0 = 뗌) |

만든 쪽: `firmware/glasses`의 `writeHeader`. 읽는 쪽: `server/bridgeSerial.js`의 `startBridgeSerial`.

### 4.3 한 줄 명령

| 방향 | 명령 | 뜻 |
|---|---|---|
| 컨트롤러 -> 브릿지 | `DOWN`, `UP` | 버튼 누름, 뗌 |
| 브릿지 -> 안경 | `ON`, `OFF` | 보내기 시작, 멈춤 |
| 노트북 -> 서보 | `TALK`, `STOP`, `TEST`, `ANGLE n` | 말하는 동안 움직임, 멈춤, 왕복 시험, 각도 지정(0~180) |

### 4.4 서버 -> 웹 화면 (`GET /events`, SSE)

`emit(type, data)`로 보낸다. 종류: `state`, `wake`, `wake-ready`, `input`, `output`, `audio`, `frame`, `problem`, `bridge`, `collect`, `history`, `history-all`.

### 4.5 서버 HTTP 경로

| 경로 | 방식 | 용도 |
|---|---|---|
| `/`, `/index.html` | GET | 웹 화면 |
| `/events` | GET | 실시간 이벤트(SSE) |
| `/frame.jpg` | GET | 가장 최근 카메라 사진 |
| `/ask` | POST | 글자로 질문(시험용) |
| `/history/clear` | POST | 대화 기록 지우기 |
| `/collect/start?label=pos\|neg`, `/collect/stop` | POST | 호출어 녹음 모으기 |

### 4.6 서버 주요 이름

| 파일 | 이름 | 하는 일 |
|---|---|---|
| `server/server.js` | `emit` | 웹 화면으로 이벤트 보내기 |
| `server/bridgeSerial.js` | `startBridgeSerial` | 브릿지 시리얼에서 프레임 읽기 (`serialReader.py` 사용) |
| `server/voiceSession.js` | `createVoiceSession` | 듣기(idle -> listening -> thinking) 상태 관리 |
| `server/geminiLive.js` | `askGemini`, `startLiveTurn`, `buildSystemText`, `SYSTEM_INSTRUCTION` | Gemini Live 호출과 말투 지침 |
| `server/coaching.js` | `onAudio`, `buildCoachingText` | 말소리/침묵 측정과 코칭 규칙 |
| `server/personas.js` | `buildPersonaText` | 두 사람 페르소나를 지침에 붙이기 |
| `server/conversationHistory.js` | `load`, `save` | 대화 기록 저장 (`history.json`) |
| `server/wakeDetector.js` | `createWakeDetector` | 호출어("윙크야") 감지 |
| `server/collector.js` | `createCollector` | 호출어 녹음 모으기 |

### 4.7 웹 화면 id (`server/public/index.html`)

`how`, `status`, `label`, `lamp`, `lamp-text`, `info`, `heard`, `answer`, `cam`, `sound`, `hist-count`, `hist-clear`, `history`, `collect-box`, `rec-pos`, `rec-neg`, `rec-info`, `form`, `q`, `ask`, `out`

### 4.8 환경 변수 (`server/.env`)

`GEMINI_API_KEY`, `SERIAL_PORT`, `WAKE_THRESHOLD`. 값은 `.env`에만 두고 git에 올리지 않는다.

## 5. AI 동작 규칙

- 모델: `models/gemini-2.5-flash-native-audio-preview-12-2025`. 응답은 소리와 글자로 함께 보여준다.
- 말투와 성격은 `SYSTEM_INSTRUCTION`에서 정한다. (WINK 기획서의 3장은 Gemini에게 직접 전달되지 않는다)
- 카메라는 항상 분석하지 않는다. 사물이나 장면을 봐야 답할 수 있을 때만 사진을 쓴다.
- 마이크로는 소리 크기만 측정하고 말 내용은 저장하지 않는다. 측정하지 못한 것은 "없음"이라고 알려 지어내지 못하게 한다.
- 페르소나는 가상 인물만 쓴다. 실제 사람의 이름이나 연락처는 넣지 않는다.

## 6. 작업 규칙

- `main`에는 직접 올리지 않는다. 이슈마다 브랜치를 만들고 PR로 합친다. 시작 전에 `main`을 최신으로 받는다.
- 내 영역(2장) 파일만 고친다. 다른 영역을 고쳐야 하면 멈추고 먼저 이야기한다.
- 4장의 약속을 바꿀 때는 이 문서를 같이 고치는 PR로 올린다.
- 커밋 메시지와 PR 설명은 한국어로 쓰고 이슈 번호를 붙인다. (예: `서보 말하는 동작 추가 (#3)`)
- 보드에 올릴 때는 보드를 한 번에 하나만 USB에 연결한다.
- 비밀번호와 API 키는 코드나 문서에 쓰지 않는다. (`server/.env`만 사용)
- 이슈 제목은 `[A1]`처럼 레인 글자와 번호로 시작한다. 브랜치 이름은 `issue-번호-설명`으로 한다. (예: `issue-7-servo-serial`)

## 7. 작업 현황

GitHub 이슈: https://github.com/jooyeonpark822/WINK/issues

이번 목표: ① AI 말투·대답 다듬기 ② 모터 돌리기 (먼저 웹 버튼으로 시험, 최종은 목소리 명령) ③ Gemini 목소리를 컴퓨터 웹이 아니라 제품(안경 보드 스피커)에서 내기.

| 레인 | 목표 | 담당 | 이슈 |
|---|---|---|---|
| lane-A | AI 말투·대답 | `jooyeonpark822` | #1~#5 |
| lane-B | 모터 (웹 버튼 시험) | `jooyeonpark822` | #6~#10 |
| lane-C | 제품에서 Gemini 소리 | `fernwehs` | #11~#16 |

레인끼리는 같은 파일을 건드리지 않아 동시에 진행할 수 있다. 순서가 있는 것은 아래뿐이다.
- 레인 안: 번호 순서(B2는 B1 뒤, C4와 C5는 C3 뒤, C6은 C2·C4·C5 뒤 등. 각 이슈의 "선행 이슈" 참고)
- 레인 사이: "목소리로 모터" 이슈(`geminiLive.js` 수정, lane-A 파일)는 #10(B5) 뒤에 만든다.

### 제안 중인 이름 (아직 확정 아님, 확정되면 해당 장으로 옮긴다)

| 종류 | 이름 | 이슈 |
|---|---|---|
| 새 파일 | `server/servoSerial.js` | #7 |
| 환경 변수 | `SERVO_PORT` | #7 |
| 한 줄 명령 (노트북/브릿지 -> 눈) | `EYE WINK`, `EYE HEART`, `EYE SHY` | #37 (팀에 제안하는 이름. 윙크, 하트, 부끄러움을 한 번 재생하고 기본 깜빡임으로 돌아간다. 모두 15글자 이하) |
| HTTP 경로 | `POST /servo/test` | #8 |
| 웹 화면 id | `servo-test` | #9 |
| 소리 프레임 종류 | `4` (노트북 -> 안경, 24kHz 16비트 모노) | #13 |
| 안경 스피커 핀 | 미정 | #11 |

