#include <Arduino.h>
#include <ESP_I2S.h>
#include <WiFi.h>
#include "esp_camera.h"
#include "driver/ledc.h"
#include <Preferences.h>

// 브릿지 보드의 Soft AP에 접속하고, 카메라 이미지(초당 1장)와 마이크 소리를 계속 브릿지로 보낸다.
// 컨트롤러 버튼이 눌리면(HELP 신호) 노트북 서버에 버튼 눌림 프레임을 보낸다. (스트리밍은 멈추지 않는다)
// 접속 전: 내장 LED 계속 깜빡임 / 스트리밍 중: LED 켜짐
constexpr char AP_SSID[] = "Dating";
constexpr char AP_PASSWORD[] = "12345678";

// 브릿지 TCP 서버 (Soft AP의 게이트웨이 주소)
constexpr uint16_t BRIDGE_PORT = 8080;
constexpr uint32_t BRIDGE_RETRY_MS = 1000;
constexpr int CAMERA_FLIP_V = 1;  // 1이면 사진 위아래를 뒤집는다 (카메라가 거꾸로 달려 있어서)
constexpr int CAMERA_FLIP_H = 1;  // 1이면 사진 좌우를 뒤집는다 (위와 같이 켜면 180도 회전)
constexpr uint32_t FRAME_INTERVAL_MS = 1000;  // 1초에 1프레임. 배터리로 켜면 1분 안에 꺼져서 0.5초 -> 1초로 되돌림 (카메라와 전송이 전기를 덜 쓰게)
// Wi-Fi 보내는 세기. 기본(최대 19.5dBm)이면 보낼 때마다 순간 전류가 커서 배터리 전압이 떨어진다.
// 브릿지와 가까우면(신호 -30 근처) 11dBm으로도 충분하다. 멀리서 끊기면 WIFI_POWER_15dBm 등으로 올린다.
constexpr wifi_power_t WIFI_TX_POWER = WIFI_POWER_11dBm;
constexpr uint32_t WIFI_RECONNECT_MS = 5000;  // 이 시간 넘게 Wi-Fi가 안 붙으면 접속을 처음부터 다시 시도한다
constexpr uint32_t CAMERA_RETRY_MS = 5000;

// 전송 형식: 매직 4바이트 + 종류 1바이트 + 길이(uint32, little-endian) + 데이터
// server/frameParser.js와 같은 값을 써야 한다.
constexpr uint8_t FRAME_MAGIC[4] = {0xAA, 0x55, 0xA5, 0x5A};
constexpr uint8_t TYPE_VIDEO = 1;  // JPEG 한 장
constexpr uint8_t TYPE_AUDIO = 2;  // 16비트 PCM 조각 (모노, little-endian)
constexpr uint8_t TYPE_BUTTON = 3; // 컨트롤러 버튼 눌림 (데이터 1바이트)
constexpr uint8_t TYPE_SPEAKER = 4; // 노트북 -> 안경 스피커 소리 (16비트 PCM, 24kHz, 모노). 브릿지가 그대로 전달해 준다.
constexpr size_t HEADER_SIZE = 9;
constexpr uint32_t MAX_RX_PAYLOAD = 8192;  // 노트북이 보내는 프레임은 작다. 이보다 크면 잘못 읽은 것으로 보고 버린다

// 마이크 (XIAO ESP32S3 Sense 내장 PDM 마이크)
constexpr int MIC_CLK_PIN = 42;
constexpr int MIC_DATA_PIN = 41;
constexpr uint32_t MIC_SAMPLE_RATE = 16000;  // server/server.js의 AUDIO_SAMPLE_RATE와 같아야 한다
constexpr int MIC_GAIN = 4;                  // 소리가 작으면 올리고, 깨지면 내린다
constexpr size_t AUDIO_CHUNK_BYTES = 3200;   // 100ms 분량 (16000Hz x 2바이트 x 0.1초)
constexpr size_t AUDIO_BUFFER_BYTES = 49152; // 사진을 보내는 동안 소리가 사라지지 않게 약 1.5초까지 쌓는다 (전송이 풀리면 밀린 소리를 빠르게 보낸다)

// 내장 LED (GPIO21, 반전 로직: LOW = 켜짐)
constexpr uint8_t LED_PIN = 21;
constexpr uint32_t BLINK_HALF_PERIOD_MS = 250;

// 서보모터 2개 (신호선만 보드에 연결. 전원은 5V 핀, GND는 공통)
// 카메라가 PWM 타이머 0 / 채널 0을 쓰므로, 서보는 타이머 2 / 채널 2, 3을 직접 지정해서 서로 부딪히지 않게 한다.
// 명령(한 줄, 줄 끝 \n)은 USB 시리얼이나 브릿지로 받는다: TALK, STOP, TEST, ANGLE n, ANGLE1 n, ANGLE2 n
// 영점(STOP, 부팅, TEST가 끝났을 때): 틸트(D1, ANGLE1) = SERVO1_HOME(65도), 팬(D0, ANGLE2) = SERVO_CENTER(68도)
constexpr int SERVO1_PIN = D1;   // 틸트 서보 신호선 (점퍼선을 바꿔 끼워서 D1)
constexpr int SERVO2_PIN = D0;   // 팬 서보 신호선 (점퍼선을 바꿔 끼워서 D0)
constexpr ledc_timer_t SERVO_TIMER = LEDC_TIMER_2;
constexpr ledc_channel_t SERVO1_CHANNEL = LEDC_CHANNEL_2;
constexpr ledc_channel_t SERVO2_CHANNEL = LEDC_CHANNEL_3;
constexpr int SERVO_MIN_US = 500;
constexpr int SERVO_MAX_US = 2400;
constexpr int SERVO_CENTER = 68;                 // 팬(D0)의 영점(쉬는 자리)
constexpr int SERVO1_HOME = 65;                  // 틸트(D1)의 영점(지금 맞춰 둔 자리). 서버의 TILT_HOME과 같아야 한다.
constexpr int SERVO1_DOWN = 1;                   // 틸트가 아래로 갈 때 각도가 커지면 1, 작아지면 -1. 지금은 영점 80도에서 커질수록 아래다. 서버의 TILT_DOWN과 같아야 한다.
constexpr int SERVO_SWING = 10;                  // 말할 때 팬(D0)이 가운데에서 좌우로 움직이는 폭
constexpr int SERVO1_SWING = 12;                 // 말할 때 틸트(D1)가 영점에서 아래로 움직이는 폭. 키트가 걸리면 줄인다
constexpr uint32_t SERVO_SWING_PERIOD_MS = 3500; // 말할 때 동그라미를 한 바퀴 그리는 시간
constexpr uint32_t SERVO_TALK_RAMP_MS = 600;     // 말하기 시작할 때 폭을 0에서 최대로 서서히 키우는 시간 (영점에서 갑자기 튀지 않게)
constexpr uint32_t SERVO_UPDATE_MS = 15;
constexpr uint32_t SERVO_TEST_STEP_MS = 700;

// 날개 모터 (D2, 180도 서보). 펄스 폭이 곧 각도다 (D0, D1과 같이 0~180도 = 500~2400us).
// 원점(wingHomeDeg): 날개가 쉬는 자리. 보드에 저장해 두고, 켤 때 이 자리로 간다 (처음에는 90도).
// 날갯짓(WING SWING): 원점에서 WING_SWING_DEG도 떨어진 자리까지 부드럽게 왕복한다 (원점 0도면 0도 <-> 130도).
//   원점 + WING_SWING_DEG가 180도를 넘으면 반대쪽(원점 - WING_SWING_DEG)으로 오간다.
// 멈춤(WING STOP, WING HOME): 원점으로 부드럽게 돌아간 뒤 잠시 뒤 신호를 끊는다 (서보가 버티는 전류가 스피커 잡음이 되지 않게).
// 명령: WING SWING, WING STOP, WING HOME, WING SPEED n (10~100, 클수록 빠름),
//       WING SET n (n도로 가기), WING NUDGE n (지금 각도에서 n도 옮기기), WING ZERO (지금 각도를 원점으로 저장), WING POS
constexpr int WING_PIN = D2;
constexpr ledc_channel_t WING_CHANNEL = LEDC_CHANNEL_4;
constexpr int WING_HOME_DEFAULT = 90;          // 저장된 원점이 없을 때의 원점
constexpr int WING_SWING_DEG = 130;            // 날갯짓 때 원점에서 움직이는 각도 (원점 <-> 원점+130도)
constexpr int WING_DEFAULT_SPEED = 50;         // 기본 빠르기
constexpr uint32_t WING_RETURN_MS = 300;       // 원점이나 지정한 각도로 옮겨 가는 시간
constexpr uint32_t WING_RELEASE_MS = 400;      // 멈춘 뒤 이 시간이 지나면 신호를 끊는다

// 스피커 앰프 MAX98357A (I2S 출력). 앰프 SD-GAIN 핀은 비워 둔다.
// 마이크 I2S와 별개로 쓰는 출력이라 마이크 초기화 뒤에 만든다. 앰프는 좌우를 섞어 내보내서 양쪽에 같은 소리를 보낸다.
constexpr int SPK_BCLK_PIN = D3;
constexpr int SPK_LRC_PIN = D4;
constexpr int SPK_DIN_PIN = D5;
constexpr uint32_t SPK_SAMPLE_RATE = 24000;  // Gemini 대답 소리가 24kHz 16비트 모노라서 같은 값을 쓴다
constexpr float SPK_VOLUME = 0.30f;          // 0~1. 처음엔 낮게. 크게 하면 전류가 솟아 보드가 끊길 수 있다
constexpr size_t SPK_BUFFER_BYTES = 65536;   // 받은 소리를 쌓아 두는 곳 (약 1.4초). 서버가 재생 속도에 맞춰 보내서 보통 조금만 찬다
constexpr size_t SPK_CHUNK_SAMPLES = 480;    // 한 번에 스피커로 내보내는 양 (20ms)

// XIAO ESP32S3 Sense 카메라 핀
constexpr int CAM_PIN_PWDN = -1;
constexpr int CAM_PIN_RESET = -1;
constexpr int CAM_PIN_XCLK = 10;
constexpr int CAM_PIN_SIOD = 40;
constexpr int CAM_PIN_SIOC = 39;
constexpr int CAM_PIN_Y9 = 48;
constexpr int CAM_PIN_Y8 = 11;
constexpr int CAM_PIN_Y7 = 12;
constexpr int CAM_PIN_Y6 = 14;
constexpr int CAM_PIN_Y5 = 16;
constexpr int CAM_PIN_Y4 = 18;
constexpr int CAM_PIN_Y3 = 17;
constexpr int CAM_PIN_Y2 = 15;
constexpr int CAM_PIN_VSYNC = 38;
constexpr int CAM_PIN_HREF = 47;
constexpr int CAM_PIN_PCLK = 13;

bool ledOn = false;
uint32_t lastBlinkMs = 0;
uint32_t lastFrameMs = 0;
uint32_t lastCameraTryMs = 0;
uint32_t lastBridgeTryMs = 0;
bool cameraReady = false;
bool micReady = false;
bool streaming = false;  // 접속해 있으면 true
char controlLine[16];
size_t controlLen = 0;
WiFiClient bridge;
I2SClass i2s;
I2SClass i2sOut;  // 스피커 출력용
bool speakerReady = false;
StreamBufferHandle_t audioBuffer;
StreamBufferHandle_t spkBuffer;  // 스피커로 낼 소리 (모노 16비트)
volatile uint32_t statSpkBytes = 0;     // 스피커 버퍼에 받은 바이트
volatile uint32_t statSpkDropped = 0;   // 버퍼가 가득 차서 버린 바이트
volatile uint32_t statSpkGaps = 0;      // 소리를 내다가 버퍼가 비어 멈춘 횟수 (소리 하나가 끝날 때 1번은 정상, 그보다 많으면 중간에 끊긴 것)

// 진단용 통계 (10초마다 USB 시리얼에 출력. 브릿지로 가는 데이터에는 섞이지 않는다)
constexpr uint32_t STATS_INTERVAL_MS = 10000;
volatile uint32_t statMicBytes = 0;      // 마이크에서 읽은 바이트 (정상: 10초에 320000)
volatile uint32_t statMicDropped = 0;    // 버퍼가 가득 차서 버린 바이트 (전송이 밀린다는 신호)
uint32_t statAudioSent = 0;              // 브릿지로 보낸 소리 조각 수 (정상: 10초에 100)
uint32_t statFramesSent = 0;
uint32_t statFramesFailed = 0;
uint32_t statMaxFrameMs = 0;             // 사진 한 장을 보내는 데 걸린 가장 긴 시간
uint32_t statBridgeConnects = 0;         // 브릿지 TCP 연결 횟수 (자주 늘면 연결이 끊긴다는 신호)
uint32_t lastStatsMs = 0;

void setLed(bool on) {
  ledOn = on;
  digitalWrite(LED_PIN, on ? LOW : HIGH);
}

void writeHeader(uint8_t* out, uint8_t type, uint32_t len) {
  memcpy(out, FRAME_MAGIC, 4);
  out[4] = type;
  out[5] = len & 0xFF;
  out[6] = (len >> 8) & 0xFF;
  out[7] = (len >> 16) & 0xFF;
  out[8] = (len >> 24) & 0xFF;
}

// ---- 서보 ----
bool servoTalking = false;
uint32_t servoTalkStartMs = 0;  // TALK을 시작한 시각
int servoTestStep = -1;  // -1이면 TEST 중이 아님
uint32_t servoTestStepMs = 0;

void servoWritePulse(ledc_channel_t channel, uint32_t pulseUs) {
  uint32_t duty = pulseUs * 16384UL / 20000UL;  // 14비트, 50Hz(20ms)
  ledc_set_duty(LEDC_LOW_SPEED_MODE, channel, duty);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, channel);
}

void servoWrite(ledc_channel_t channel, int angle) {
  angle = constrain(angle, 0, 180);
  servoWritePulse(channel, SERVO_MIN_US + (uint32_t)angle * (SERVO_MAX_US - SERVO_MIN_US) / 180);
}

// ---- 날개 모터 (180도 서보, 원점을 가운데로 오가기) ----
Preferences wingPrefs;                   // 원점을 보드에 저장해서 껐다 켜도 기억한다
int wingHomeDeg = WING_HOME_DEFAULT;     // 원점 각도
int wingSpeed = WING_DEFAULT_SPEED;      // 날갯짓 빠르기 (WING SPEED)
float wingDeg = WING_HOME_DEFAULT;       // 지금 보내고 있는(마지막으로 보낸) 각도
bool wingSwinging = false;               // 날갯짓 중
bool wingSwingAfterMove = false;         // 원점에 닿으면 날갯짓을 시작한다
float wingPhase = 0;                     // 날갯짓 위치 (0~1). 빠르기를 바꿔도 튀지 않게 쌓아서 센다
bool wingMoving = false;                 // 지정한 각도로 옮겨 가는 중
float wingFromDeg = 0, wingToDeg = 0;
uint32_t wingMoveStartMs = 0, wingMoveMs = 1;
uint32_t wingReleaseAtMs = 0;            // 0이 아니면 이 시각에 신호를 끊는다
uint32_t wingLastMs = 0;

void wingWrite(float deg) {
  wingDeg = constrain(deg, 0.0f, 180.0f);
  servoWritePulse(WING_CHANNEL, SERVO_MIN_US + (uint32_t)lroundf(wingDeg * (SERVO_MAX_US - SERVO_MIN_US) / 180.0f));
}

void wingRelease() {
  ledc_set_duty(LEDC_LOW_SPEED_MODE, WING_CHANNEL, 0);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, WING_CHANNEL);
}

// 한 번 왕복하는 시간 (빠르기 30 = 1.9초, 50 = 1.1초, 80 = 0.7초. 80은 서버의 "빠르게")
uint32_t wingPeriodMs() { return 56000UL / (uint32_t)wingSpeed; }

// 날갯짓 반대쪽 끝: 원점에서 WING_SWING_DEG만큼. 180도를 넘으면 반대 방향으로
float wingFarDeg() { return wingHomeDeg + WING_SWING_DEG <= 180 ? wingHomeDeg + WING_SWING_DEG : wingHomeDeg - WING_SWING_DEG; }

// deg도로 ms 동안 부드럽게 옮겨 간다 (날갯짓은 멈춘다)
void wingGoTo(float deg, uint32_t ms) {
  wingSwinging = false;
  wingSwingAfterMove = false;
  wingMoving = true;
  wingFromDeg = wingDeg;
  wingToDeg = constrain(deg, 0.0f, 180.0f);
  wingMoveStartMs = millis();
  wingMoveMs = max(ms, (uint32_t)1);
  wingReleaseAtMs = 0;
}

// 날갯짓 시작: 원점에 있지 않으면 먼저 원점으로 간 다음 시작한다 (튀지 않게)
void wingStartSwing() {
  if (wingSwinging) return;
  if (fabsf(wingDeg - wingHomeDeg) > 1.0f) {
    wingGoTo(wingHomeDeg, WING_RETURN_MS);
    wingSwingAfterMove = true;
    return;
  }
  wingMoving = false;
  wingSwinging = true;
  wingPhase = 0;
  wingLastMs = millis();
  wingReleaseAtMs = 0;
}

void updateWing() {
  uint32_t now = millis();
  if (wingSwinging) {
    if (now - wingLastMs < SERVO_UPDATE_MS) return;
    wingPhase += (now - wingLastMs) / (float)wingPeriodMs();
    wingPhase -= floorf(wingPhase);
    wingLastMs = now;
    // 원점에서 출발해 반대쪽 끝까지 갔다가 돌아온다. 양 끝에서 천천히, 가운데서 빠르게
    wingWrite(wingHomeDeg + (wingFarDeg() - wingHomeDeg) * (0.5f - 0.5f * cosf(2.0f * PI * wingPhase)));
    return;
  }
  if (wingMoving) {
    if (now - wingLastMs < SERVO_UPDATE_MS) return;
    wingLastMs = now;
    float t = min(1.0f, (now - wingMoveStartMs) / (float)wingMoveMs);
    wingWrite(wingFromDeg + (wingToDeg - wingFromDeg) * (0.5f - 0.5f * cosf(PI * t)));  // 천천히 출발해서 천천히 도착
    if (t >= 1.0f) {
      wingMoving = false;
      if (wingSwingAfterMove) { wingSwingAfterMove = false; wingSwinging = true; wingPhase = 0; }
      else wingReleaseAtMs = now + WING_RELEASE_MS;
    }
    return;
  }
  if (wingReleaseAtMs && (int32_t)(now - wingReleaseAtMs) >= 0) { wingReleaseAtMs = 0; wingRelease(); }
}

void servoMoveBoth(int angle) {
  servoWrite(SERVO1_CHANNEL, angle);
  servoWrite(SERVO2_CHANNEL, angle);
}

// 두 서보를 각자의 영점으로 보낸다. 틸트(D1)는 SERVO1_HOME(65도), 팬(D0)은 SERVO_CENTER(68도).
void servoHome() {
  servoWrite(SERVO1_CHANNEL, SERVO1_HOME);
  servoWrite(SERVO2_CHANNEL, SERVO_CENTER);
}

void initServos() {
  ledc_timer_config_t timer = {};
  timer.speed_mode = LEDC_LOW_SPEED_MODE;
  timer.duty_resolution = LEDC_TIMER_14_BIT;
  timer.timer_num = SERVO_TIMER;
  timer.freq_hz = 50;
  timer.clk_cfg = LEDC_AUTO_CLK;
  ledc_timer_config(&timer);

  const int pins[2] = {SERVO1_PIN, SERVO2_PIN};
  const ledc_channel_t channels[2] = {SERVO1_CHANNEL, SERVO2_CHANNEL};
  for (int i = 0; i < 2; i++) {
    ledc_channel_config_t ch = {};
    ch.gpio_num = pins[i];
    ch.speed_mode = LEDC_LOW_SPEED_MODE;
    ch.channel = channels[i];
    ch.timer_sel = SERVO_TIMER;
    ch.duty = 0;
    ch.hpoint = 0;
    ledc_channel_config(&ch);
  }
  servoHome();

  ledc_channel_config_t wing = {};  // 날개 모터(D2)는 같은 타이머 2를 쓰고 채널 4를 쓴다
  wing.gpio_num = WING_PIN;
  wing.speed_mode = LEDC_LOW_SPEED_MODE;
  wing.channel = WING_CHANNEL;
  wing.timer_sel = SERVO_TIMER;
  wing.duty = 0;
  wing.hpoint = 0;
  ledc_channel_config(&wing);
  wingPrefs.begin("wing", false);
  wingHomeDeg = constrain(wingPrefs.getInt("home", WING_HOME_DEFAULT), 0, 180);
  wingWrite(wingHomeDeg);  // 날개는 저장된 원점에서 시작한다
  wingReleaseAtMs = millis() + WING_RELEASE_MS;
  Serial.println("Servo OK (tilt D1, pan D0, wing D2)");
}

// ---- 스피커 ----
// 소리를 스피커로 내는 곳은 이 태스크 하나뿐이다. (BEEP도, 노트북이 보낸 소리 프레임도 spkBuffer에 넣으면 여기서 나온다)
// 버퍼가 비면 무음을 계속 내보내서 스피커에서 지지직 소리가 나지 않게 한다.
// Wi-Fi로 오는 소리는 조금씩 늦게 도착할 때가 있어서, 바로 재생하면 중간중간 비어 "지직" 소리가 난다.
// 그래서 소리가 들어오기 시작하면 SPK_PREBUFFER_BYTES(0.12초)만큼 모일 때까지 기다렸다가 재생한다(완충).
// 짧은 소리는 그만큼 안 모일 수 있어서, 처음 들어온 뒤 SPK_PREBUFFER_WAIT_MS가 지나면 모인 만큼 재생한다.
// 재생 중에 버퍼가 비면 다시 완충 상태로 돌아간다.
constexpr size_t SPK_PREBUFFER_BYTES = SPK_SAMPLE_RATE * 2 * 120 / 1000;
constexpr uint32_t SPK_PREBUFFER_WAIT_MS = 150;

void speakerTask(void*) {
  static int16_t in[SPK_CHUNK_SAMPLES];
  static int16_t out[SPK_CHUNK_SAMPLES * 2];  // 왼쪽/오른쪽 같은 값
  uint8_t carry = 0;                          // 16비트가 2바이트씩 안 맞게 들어온 경우 남는 1바이트
  bool hasCarry = false;
  bool playing = false;
  uint32_t firstDataMs = 0;  // 완충 중에 처음 소리가 들어온 시각 (0 = 아직 없음)
  for (;;) {
    if (!playing) {
      size_t avail = xStreamBufferBytesAvailable(spkBuffer);
      if (avail > 0 && firstDataMs == 0) firstDataMs = millis();
      if (avail >= SPK_PREBUFFER_BYTES || (avail > 0 && millis() - firstDataMs >= SPK_PREBUFFER_WAIT_MS)) {
        playing = true;
        firstDataMs = 0;
      } else {
        memset(out, 0, sizeof(out));
        i2sOut.write((uint8_t*)out, sizeof(out));  // 모이는 동안 20ms 무음
        continue;
      }
    }
    uint8_t* dst = (uint8_t*)in;
    size_t offset = 0;
    if (hasCarry) { dst[0] = carry; offset = 1; hasCarry = false; }
    size_t n = xStreamBufferReceive(spkBuffer, dst + offset, sizeof(in) - offset, pdMS_TO_TICKS(20)) + offset;
    if (n & 1) { carry = dst[n - 1]; hasCarry = true; n--; }
    size_t samples = n / 2;
    if (samples == 0) {
      playing = false;  // 버퍼가 비었다: 다음 소리는 다시 완충한 뒤 재생
      statSpkGaps++;
      memset(out, 0, sizeof(out));
      i2sOut.write((uint8_t*)out, sizeof(out));  // 20ms 무음
      continue;
    }
    for (size_t i = 0; i < samples; i++) {
      int16_t v = (int16_t)(in[i] * SPK_VOLUME);
      out[i * 2] = v;
      out[i * 2 + 1] = v;
    }
    i2sOut.write((uint8_t*)out, samples * 4);
  }
}

bool initSpeaker() {
  spkBuffer = xStreamBufferCreate(SPK_BUFFER_BYTES, 1);
  if (!spkBuffer) {
    Serial.println("Speaker buffer failed");
    return false;
  }
  i2sOut.setPins(SPK_BCLK_PIN, SPK_LRC_PIN, SPK_DIN_PIN);
  if (!i2sOut.begin(I2S_MODE_STD, SPK_SAMPLE_RATE, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO)) {
    Serial.println("Speaker init failed");
    return false;
  }
  xTaskCreatePinnedToCore(speakerTask, "speaker", 4096, nullptr, 2, nullptr, 0);
  Serial.printf("Speaker OK (BCLK=%d LRC=%d DIN=%d, %luHz)\n", SPK_BCLK_PIN, SPK_LRC_PIN, SPK_DIN_PIN, (unsigned long)SPK_SAMPLE_RATE);
  return true;
}

// 시험음: 880Hz를 0.4초. 시작과 끝을 부드럽게 올리고 내려서 "딱" 소리가 나지 않게 한다.
// 음량은 speakerTask가 SPK_VOLUME으로 줄이므로 여기서는 최대 크기로 만든다.
void playBeep() {
  const uint32_t total = SPK_SAMPLE_RATE * 4 / 10;
  const uint32_t ramp = SPK_SAMPLE_RATE / 50;  // 20ms
  static int16_t buf[SPK_SAMPLE_RATE * 4 / 10];
  for (uint32_t k = 0; k < total; k++) {
    float env = 1.0f;
    if (k < ramp) env = (float)k / ramp;
    else if (k > total - ramp) env = (float)(total - k) / ramp;
    buf[k] = (int16_t)(sinf(TWO_PI * 880.0f * k / SPK_SAMPLE_RATE) * 32767.0f * env);
  }
  xStreamBufferSend(spkBuffer, buf, sizeof(buf), pdMS_TO_TICKS(100));
}

// 명령 한 줄을 처리한다. 서보 명령이면 true.
bool handleServoCommand(const char* line) {
  char cmd[24];
  size_t n = 0;
  for (; line[n] && n < sizeof(cmd) - 1; n++) cmd[n] = toupper((unsigned char)line[n]);
  cmd[n] = '\0';

  if (strcmp(cmd, "TALK") == 0) {
    servoTalking = true;
    servoTalkStartMs = millis();
    servoTestStep = -1;
    Serial.println("OK TALK");
  } else if (strcmp(cmd, "STOP") == 0) {
    servoTalking = false;
    servoTestStep = -1;
    servoHome();
    Serial.println("OK STOP");
  } else if (strcmp(cmd, "TEST") == 0) {
    servoTalking = false;
    servoTestStep = 0;
    servoTestStepMs = 0;  // 다음 loop에서 바로 시작
    Serial.println("OK TEST");
  } else if (strncmp(cmd, "ANGLE1 ", 7) == 0 || strncmp(cmd, "ANGLE2 ", 7) == 0) {
    servoTalking = false;
    servoTestStep = -1;
    int angle = constrain(atoi(cmd + 7), 0, 180);
    servoWrite(cmd[5] == '1' ? SERVO1_CHANNEL : SERVO2_CHANNEL, angle);
    Serial.printf("OK ANGLE%c %d\n", cmd[5], angle);
  } else if (strncmp(cmd, "ANGLE ", 6) == 0) {
    servoTalking = false;
    servoTestStep = -1;
    int angle = constrain(atoi(cmd + 6), 0, 180);
    servoMoveBoth(angle);
    Serial.printf("OK ANGLE %d\n", angle);
  } else if (strcmp(cmd, "WING STOP") == 0 || strcmp(cmd, "WING HOME") == 0) {
    wingGoTo(wingHomeDeg, WING_RETURN_MS);
    Serial.printf("OK %s (%d도 -> 원점 %d도)\n", cmd, (int)lroundf(wingDeg), wingHomeDeg);
  } else if (strcmp(cmd, "WING SWING") == 0) {
    wingStartSwing();
    Serial.printf("OK WING SWING (%d도 <-> %d도)\n", wingHomeDeg, (int)wingFarDeg());
  } else if (strcmp(cmd, "WING ZERO") == 0) {
    wingHomeDeg = constrain((int)lroundf(wingDeg), 0, 180);
    wingPrefs.putInt("home", wingHomeDeg);
    wingGoTo(wingHomeDeg, WING_RETURN_MS);  // 날갯짓 중이었다면 멈추고 그 자리에 선다
    Serial.printf("OK WING ZERO (원점 = %d도, 저장함)\n", wingHomeDeg);
  } else if (strcmp(cmd, "WING POS") == 0) {
    Serial.printf("OK WING POS %d도 (원점 %d도)\n", (int)lroundf(wingDeg), wingHomeDeg);
  } else if (strncmp(cmd, "WING SPEED ", 11) == 0) {
    wingSpeed = constrain(atoi(cmd + 11), 10, 100);
    Serial.printf("OK WING SPEED %d (한 번 왕복 %lums)\n", wingSpeed, (unsigned long)wingPeriodMs());
  } else if (strncmp(cmd, "WING SET ", 9) == 0) {
    wingGoTo(atoi(cmd + 9), WING_RETURN_MS);
    Serial.printf("OK WING SET %d도\n", (int)lroundf(wingToDeg));
  } else if (strncmp(cmd, "WING NUDGE ", 11) == 0) {
    float base = wingMoving ? wingToDeg : wingDeg;
    wingGoTo(base + atoi(cmd + 11), 150);
    Serial.printf("OK WING NUDGE -> %d도 (원점 %d도)\n", (int)lroundf(wingToDeg), wingHomeDeg);
  } else if (strcmp(cmd, "BEEP") == 0) {
    if (speakerReady) {
      playBeep();
      Serial.println("OK BEEP");
    } else {
      Serial.println("ERR SPEAKER");
    }
  } else {
    return false;
  }
  return true;
}

// USB 시리얼로 들어온 명령을 읽는다. (시험용)
void readServoSerial() {
  static char line[24];
  static size_t len = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      line[len] = '\0';
      if (len > 0 && !handleServoCommand(line)) Serial.println("ERR UNKNOWN");
      len = 0;
    } else if (c != '\r' && len < sizeof(line) - 1) {
      line[len++] = c;
    }
  }
}

// 멈추지 않고(delay 없이) 서보를 움직인다. 소리와 사진 전송이 끊기지 않게 loop마다 조금씩만 처리한다.
void updateServos() {
  uint32_t now = millis();
  updateWing();

  if (servoTestStep >= 0) {  // TEST: 0 -> 90 -> 180 -> 90도
    const int steps[] = {0, 90, 180, 90};
    if (servoTestStepMs == 0 || now - servoTestStepMs >= SERVO_TEST_STEP_MS) {
      if (servoTestStep >= 4) {
        servoTestStep = -1;
        servoHome();  // 시험이 끝나면 영점으로
      } else {
        servoMoveBoth(steps[servoTestStep++]);
        servoTestStepMs = now ? now : 1;
      }
    }
    return;
  }

  static uint32_t lastUpdate = 0;
  if (now - lastUpdate < SERVO_UPDATE_MS) return;
  lastUpdate = now;
  if (!servoTalking) return;
  // 동그라미: 팬은 cos, 틸트는 sin으로 위상을 90도 어긋나게 움직인다. TALK을 시작한 순간부터 한 바퀴를 센다.
  uint32_t elapsed = now - servoTalkStartMs;
  float phase = (elapsed % SERVO_SWING_PERIOD_MS) / (float)SERVO_SWING_PERIOD_MS;
  float ramp = elapsed < SERVO_TALK_RAMP_MS ? (float)elapsed / SERVO_TALK_RAMP_MS : 1.0f;  // 시작할 때 폭을 서서히 키운다
  float angle = phase * TWO_PI;
  servoWrite(SERVO2_CHANNEL, SERVO_CENTER + (int)(ramp * SERVO_SWING * cosf(angle)));                       // 팬: 가운데에서 좌우로
  servoWrite(SERVO1_CHANNEL, SERVO1_HOME + SERVO1_DOWN * (int)(ramp * SERVO1_SWING * (0.5f + 0.5f * sinf(angle))));       // 틸트: 영점에서 아래로 0 ~ SERVO1_SWING도
}

bool initCamera() {
  camera_config_t config = {};
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = CAM_PIN_Y2;
  config.pin_d1 = CAM_PIN_Y3;
  config.pin_d2 = CAM_PIN_Y4;
  config.pin_d3 = CAM_PIN_Y5;
  config.pin_d4 = CAM_PIN_Y6;
  config.pin_d5 = CAM_PIN_Y7;
  config.pin_d6 = CAM_PIN_Y8;
  config.pin_d7 = CAM_PIN_Y9;
  config.pin_xclk = CAM_PIN_XCLK;
  config.pin_pclk = CAM_PIN_PCLK;
  config.pin_vsync = CAM_PIN_VSYNC;
  config.pin_href = CAM_PIN_HREF;
  config.pin_sccb_sda = CAM_PIN_SIOD;
  config.pin_sccb_scl = CAM_PIN_SIOC;
  config.pin_pwdn = CAM_PIN_PWDN;
  config.pin_reset = CAM_PIN_RESET;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.frame_size = FRAMESIZE_VGA;  // 640x480
  config.jpeg_quality = 16;           // 낮을수록 화질이 좋고 용량이 큼 (용량을 줄여 전송 시간을 짧게)
  config.fb_count = 2;
  config.fb_location = CAMERA_FB_IN_PSRAM;
  config.grab_mode = CAMERA_GRAB_LATEST;

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("Camera init failed: 0x%x\n", err);
    return false;
  }
  // 카메라가 안경에 거꾸로 달려 있어서 사진이 180도 뒤집혀 나온다. 위아래(vflip)와 좌우(hmirror)를 같이 뒤집으면 180도 회전이 된다.
  // 장표 화면과 Gemini 모두 바로 선 사진을 받는다. 위아래만/좌우만 틀어지면 둘 중 하나를 0으로 바꾼다.
  sensor_t* sensor = esp_camera_sensor_get();
  if (sensor) {
    sensor->set_vflip(sensor, CAMERA_FLIP_V);
    sensor->set_hmirror(sensor, CAMERA_FLIP_H);
  }
  Serial.println("Camera OK (VGA JPEG)");
  return true;
}

// 마이크를 계속 읽어서 스트림 버퍼에 쌓는다. 카메라 전송이 오래 걸려도 소리가 끊기지 않게 별도 태스크로 돈다.
void audioTask(void*) {
  int16_t samples[512];
  for (;;) {
    size_t n = i2s.readBytes((char*)samples, sizeof(samples));
    n &= ~(size_t)1;  // 샘플(2바이트) 단위로만 다룬다
    if (n == 0) continue;

    for (size_t i = 0; i < n / 2; i++) {
      int32_t v = (int32_t)samples[i] * MIC_GAIN;
      samples[i] = (int16_t)constrain(v, -32768, 32767);
    }
    statMicBytes += n;
    if (xStreamBufferSpacesAvailable(audioBuffer) >= n) {  // 가득 차면 이번 조각은 버린다
      xStreamBufferSend(audioBuffer, samples, n, 0);
    } else {
      statMicDropped += n;
    }
  }
}

bool initMic() {
  audioBuffer = xStreamBufferCreate(AUDIO_BUFFER_BYTES, 1);
  if (!audioBuffer) return false;

  i2s.setPinsPdmRx(MIC_CLK_PIN, MIC_DATA_PIN);
  if (!i2s.begin(I2S_MODE_PDM_RX, MIC_SAMPLE_RATE, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO)) {
    Serial.println("Mic init failed");
    return false;
  }
  xTaskCreatePinnedToCore(audioTask, "audio", 4096, nullptr, 2, nullptr, 0);
  Serial.printf("Mic OK (PDM CLK=%d DATA=%d, %luHz mono 16bit)\n", MIC_CLK_PIN, MIC_DATA_PIN, (unsigned long)MIC_SAMPLE_RATE);
  return true;
}

void pumpIncoming();  // 아래에 있다

// 큰 데이터(사진)를 보내는 동안에도 받는 쪽을 틈틈이 읽는다.
// 안 그러면 브릿지가 노트북 소리를 안경에 보내려고 기다리고, 안경은 사진을 브릿지에 보내려고 기다리며 서로 멈춘다.
bool sendAll(const uint8_t* data, size_t len) {
  constexpr size_t PIECE = 1460;  // TCP 한 조각 크기
  size_t sent = 0;
  while (sent < len) {
    size_t n = bridge.write(data + sent, min(len - sent, PIECE));
    if (n == 0) return false;
    sent += n;
    pumpIncoming();  // 소리 프레임은 버퍼에 쌓고, 글자 줄은 큐에 둔다. (여기서는 브릿지로 아무것도 보내지 않는다)
  }
  return true;
}

bool connectBridge() {
  if (bridge.connected()) return true;
  if (millis() - lastBridgeTryMs < BRIDGE_RETRY_MS) return false;  // 너무 자주 시도하지 않는다
  lastBridgeTryMs = millis();

  bridge.stop();
  if (!bridge.connect(WiFi.gatewayIP(), BRIDGE_PORT, 2000)) {
    Serial.printf("Bridge TCP connect failed (%s:%u)\n", WiFi.gatewayIP().toString().c_str(), BRIDGE_PORT);
    return false;
  }
  bridge.setNoDelay(true);
  statBridgeConnects++;
  Serial.printf("Bridge TCP connected (%s:%u)\n", WiFi.gatewayIP().toString().c_str(), BRIDGE_PORT);
  return true;
}

void sendFrame() {
  if (!connectBridge()) return;

  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("Camera capture failed");
    return;
  }

  uint8_t header[HEADER_SIZE];
  writeHeader(header, TYPE_VIDEO, fb->len);

  uint32_t startMs = millis();
  bool ok = sendAll(header, sizeof(header)) && sendAll(fb->buf, fb->len);
  uint32_t tookMs = millis() - startMs;
  esp_camera_fb_return(fb);
  if (tookMs > statMaxFrameMs) statMaxFrameMs = tookMs;

  if (ok) {
    statFramesSent++;
  } else {
    statFramesFailed++;
    Serial.printf("Frame send failed after %lums\n", (unsigned long)tookMs);
    bridge.stop();
  }
}

// 쌓인 마이크 데이터를 100ms 조각으로 보낸다. 브릿지에 못 보내면 조각을 버려서 소리가 밀리지 않게 한다.
void sendAudio() {
  static uint8_t packet[HEADER_SIZE + AUDIO_CHUNK_BYTES];

  while (xStreamBufferBytesAvailable(audioBuffer) >= AUDIO_CHUNK_BYTES) {
    xStreamBufferReceive(audioBuffer, packet + HEADER_SIZE, AUDIO_CHUNK_BYTES, 0);
    if (!connectBridge()) continue;

    writeHeader(packet, TYPE_AUDIO, AUDIO_CHUNK_BYTES);
    if (sendAll(packet, sizeof(packet))) statAudioSent++;
    else bridge.stop();
  }
}

// 컨트롤러 버튼을 눌렀다(1)/뗐다(0)는 걸 노트북 서버에 알린다. 영상/소리와 같은 loop에서 보내서 프레임이 섞이지 않는다.
void sendButton(uint8_t pressed) {
  if (!connectBridge()) return;
  uint8_t packet[HEADER_SIZE + 1];
  writeHeader(packet, TYPE_BUTTON, 1);
  packet[HEADER_SIZE] = pressed;
  if (sendAll(packet, sizeof(packet))) {
    Serial.printf("Button frame sent (%s)\n", pressed ? "down" : "up");
  } else {
    bridge.stop();
  }
}

void setStreaming(bool on) {
  if (on == streaming) return;
  streaming = on;
  setLed(on);  // 스트리밍 중일 때만 LED 켜짐
  if (on) {
    lastFrameMs = 0;  // 첫 프레임을 바로 보낸다
    if (micReady) xStreamBufferReset(audioBuffer);  // 오래된 소리는 버린다
  }
  Serial.println(on ? "Streaming ON" : "Streaming OFF");
}

// 컨트롤러가 브릿지를 거쳐 보낸 줄을 읽는다: "DOWN"(버튼 누름), "UP"(버튼 뗌).
// 컨트롤러 접속이 끊기면 브릿지가 "OFF"를 보낸다. 누른 채로 끊겼을 수 있으니 "뗌"으로 처리해서 서버가 계속 듣지 않게 한다.
// (안경은 계속 스트리밍하므로 OFF로 스트리밍을 끄지는 않는다)
//
// 같은 연결로 노트북이 보낸 소리 프레임도 들어온다: [AA 55 A5 5A] [종류 1바이트] [길이 4바이트, little-endian] [데이터]
// 종류 4(스피커 소리)면 데이터를 spkBuffer에 넣는다. 글자 줄은 0xAA로 시작하지 않아서 줄 맨 앞의 0xAA를 프레임 시작으로 본다.
// 받은 글자 줄은 바로 처리하지 않고 큐에 둔다. 처리하다가 브릿지로 보내는 일(버튼 프레임)이 생기는데,
// 사진을 보내는 도중에 끼어들면 프레임이 섞이기 때문이다. 큐는 runQueuedCommands()가 loop에서 비운다.
constexpr size_t CMD_QUEUE_SIZE = 8;
char cmdQueue[CMD_QUEUE_SIZE][sizeof(controlLine)];
size_t cmdHead = 0;  // 다음에 넣을 자리
size_t cmdTail = 0;  // 다음에 꺼낼 자리

void queueCommand(const char* line) {
  size_t next = (cmdHead + 1) % CMD_QUEUE_SIZE;
  if (next == cmdTail) return;  // 가득 차면 버린다
  strncpy(cmdQueue[cmdHead], line, sizeof(controlLine) - 1);
  cmdQueue[cmdHead][sizeof(controlLine) - 1] = '\0';
  cmdHead = next;
}

void runQueuedCommands() {
  while (cmdTail != cmdHead) {
    const char* line = cmdQueue[cmdTail];
    if (strcmp(line, "DOWN") == 0) sendButton(1);
    else if (strcmp(line, "UP") == 0 || strcmp(line, "OFF") == 0) sendButton(0);
    else handleServoCommand(line);  // 서보 명령(TALK 등)도 브릿지로 받을 수 있다
    cmdTail = (cmdTail + 1) % CMD_QUEUE_SIZE;
  }
}

void pumpIncoming() {
  enum { RX_LINE, RX_HEADER, RX_PAYLOAD };
  static int state = RX_LINE;
  static uint8_t header[HEADER_SIZE];
  static size_t headerLen = 0;
  static uint32_t payloadLeft = 0;
  static uint8_t frameType = 0;

  while (bridge.connected() && bridge.available()) {
    if (state == RX_PAYLOAD) {  // 데이터는 한꺼번에 읽는다
      uint8_t buf[512];
      int n = bridge.read(buf, min((size_t)payloadLeft, min((size_t)bridge.available(), sizeof(buf))));
      if (n <= 0) break;
      if (frameType == TYPE_SPEAKER && speakerReady) {
        if (xStreamBufferSpacesAvailable(spkBuffer) >= (size_t)n) {  // 가득 차면 이번 조각은 버린다
          xStreamBufferSend(spkBuffer, buf, n, 0);
          statSpkBytes += n;
        } else {
          statSpkDropped += n;
        }
      }
      payloadLeft -= n;
      if (payloadLeft == 0) state = RX_LINE;
      continue;
    }

    uint8_t c = bridge.read();
    if (state == RX_HEADER) {
      header[headerLen++] = c;
      if (headerLen <= 4 && c != FRAME_MAGIC[headerLen - 1]) {  // 프레임이 아니었다
        state = RX_LINE;
        continue;
      }
      if (headerLen == HEADER_SIZE) {
        frameType = header[4];
        uint32_t len = header[5] | (header[6] << 8) | (header[7] << 16) | ((uint32_t)header[8] << 24);
        if (len == 0 || len > MAX_RX_PAYLOAD) {
          state = RX_LINE;  // 이상한 길이는 버리고 다시 맞춘다
        } else {
          payloadLeft = len;
          state = RX_PAYLOAD;
        }
      }
      continue;
    }

    if (c == FRAME_MAGIC[0] && controlLen == 0) {  // 소리 프레임의 시작일 수 있다
      header[0] = c;
      headerLen = 1;
      state = RX_HEADER;
    } else if (c == '\n') {
      controlLine[controlLen] = '\0';
      queueCommand(controlLine);
      controlLen = 0;
    } else if (c != '\r' && controlLen < sizeof(controlLine) - 1) {
      controlLine[controlLen++] = c;
    }
  }
}

// loop에서 부르는 함수: 들어온 것을 읽고, 쌓인 글자 명령을 처리한다.
void readControl() {
  pumpIncoming();
  runQueuedCommands();
}

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);  // USB에 모니터가 없어도(배터리 전원) 출력 때문에 멈추지 않게 한다
  pinMode(LED_PIN, OUTPUT);
  setLed(false);

  initServos();
  cameraReady = initCamera();
  lastCameraTryMs = millis();
  micReady = initMic();
  speakerReady = initSpeaker();  // 마이크 I2S를 먼저 잡은 뒤에 스피커 I2S를 만든다

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);         // 전송 지연을 줄이기 위해 절전 끔
  WiFi.setAutoReconnect(true);  // 끊기면 자동으로 다시 접속
  // 접속 실패/끊김 이유를 남긴다. 예) 201 = Dating을 못 찾음(브릿지 꺼짐), 15/204 = 비밀번호 불일치
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
    static uint32_t lastMs = 0;
    static uint8_t lastReason = 0;
    uint8_t reason = info.wifi_sta_disconnected.reason;
    if (reason != lastReason || millis() - lastMs >= 5000) {  // 같은 이유는 5초에 한 번만
      Serial.printf("Wi-Fi disconnected from %s, reason=%u\n", AP_SSID, reason);
      lastReason = reason;
      lastMs = millis();
    }
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.begin(AP_SSID, AP_PASSWORD);
  WiFi.setTxPower(WIFI_TX_POWER);  // begin 뒤에 정해야 적용된다
  Serial.printf("Wi-Fi connecting to %s... (tx power %.1f dBm)\n", AP_SSID, WiFi.getTxPower() / 4.0f);
}

// 10초마다: 마이크가 모은 양 vs 실제로 보낸 양. 둘 다 정상이면 안경 쪽은 문제없다.
void printStats() {
  if (millis() - lastStatsMs < STATS_INTERVAL_MS) return;
  lastStatsMs = millis();
  Serial.printf("[stats 10s] wifi=%s rssi=%d | mic read %lu B (ok~320000) dropped %lu B | audio sent %lu chunks (ok~100) | frames sent %lu failed %lu max %lums | bridge connects %lu | spk recv %lu B dropped %lu B gaps %lu\n",
                WiFi.status() == WL_CONNECTED ? "on" : "off", WiFi.RSSI(),
                (unsigned long)statMicBytes, (unsigned long)statMicDropped, (unsigned long)statAudioSent,
                (unsigned long)statFramesSent, (unsigned long)statFramesFailed, (unsigned long)statMaxFrameMs,
                (unsigned long)statBridgeConnects,
                (unsigned long)statSpkBytes, (unsigned long)statSpkDropped, (unsigned long)statSpkGaps);
  statMicBytes = statMicDropped = statSpkBytes = statSpkDropped = statSpkGaps = 0;
  statAudioSent = statFramesSent = statFramesFailed = statMaxFrameMs = statBridgeConnects = 0;
}

void loop() {
  readServoSerial();
  updateServos();

  static bool wasConnected = false;
  bool connected = WiFi.status() == WL_CONNECTED;

  if (connected) {
    if (!wasConnected) {
      Serial.printf("Connected to %s, IP=%s, bridge(gateway)=%s, RSSI=%d\n", AP_SSID, WiFi.localIP().toString().c_str(),
                    WiFi.gatewayIP().toString().c_str(), WiFi.RSSI());
      setStreaming(true);  // 접속하면 바로 스트리밍을 시작하고 LED를 켠다
    }
    connectBridge();  // 컨트롤러 신호를 받으려면 평소에도 브릿지에 붙어 있어야 한다
    readControl();
  } else {
    if (wasConnected) {
      Serial.println("Disconnected, reconnecting...");
      bridge.stop();
    }
    streaming = false;
    // 접속이 오래 안 되면(브릿지가 재시작된 직후 등) 처음부터 다시 접속한다.
    static uint32_t downSinceMs = 0;
    if (wasConnected || downSinceMs == 0) downSinceMs = millis();
    if (millis() - downSinceMs >= WIFI_RECONNECT_MS) {
      downSinceMs = millis();
      WiFi.disconnect();
      WiFi.begin(AP_SSID, AP_PASSWORD);
      WiFi.setTxPower(WIFI_TX_POWER);
    }
    if (millis() - lastBlinkMs >= BLINK_HALF_PERIOD_MS) {
      lastBlinkMs = millis();
      setLed(!ledOn);
    }
    if (micReady) xStreamBufferReset(audioBuffer);  // 연결 전 소리는 오래된 것이니 버린다
  }
  wasConnected = connected;

  if (!cameraReady && millis() - lastCameraTryMs >= CAMERA_RETRY_MS) {
    lastCameraTryMs = millis();
    cameraReady = initCamera();
  }

  if (connected && micReady) {
    if (streaming) {
      sendAudio();
    } else {
      xStreamBufferReset(audioBuffer);  // 스트리밍하지 않는 동안의 소리는 버린다
    }
  }

  if (connected && streaming && cameraReady && millis() - lastFrameMs >= FRAME_INTERVAL_MS) {
    lastFrameMs = millis();
    sendFrame();
  }

  printStats();
}
