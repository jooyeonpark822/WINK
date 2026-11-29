// 보드에 올리는 코드: 눈 보드(Waveshare ESP32-S3-DualEye-NoTouch-LCD-1.28)
// 2단계: microSD의 PNG 눈 그림 27장을 읽어서 기본 깜빡임, 윙크, 하트 모션을 재생한다.
//  - 그림: /eyes/ (없으면 /WINK_eyes_microSD/eyes/) 의 open_L, open_R, half_*, closed_*, wink_*, heart_start_*, heart_up_*, heart_big_*, heart_pop_*, heart_pop2_*, heart_fade_*, wink_lid_R, shy_start_*, shy_*, shy_peek_* (.png, 240x240)
//  - 모션과 시간: Figma "전자 눈 모션 템플릿 (240x240)" 스토리보드
//  - 명령(시리얼): EYE WINK = 윙크 한 번(방식 C), EYE HEART = 하트 한 번, EYE SHY = 부끄러움 한 번. 끝나면 기본 깜빡임으로 돌아간다. (Wi-Fi 명령은 다음 단계)
// 그림을 부팅할 때 한 번에 메모리(PSRAM)로 읽어 두기 때문에, 재생 중에는 SD 카드를 읽지 않는다.
#include <Arduino.h>
#include <Arduino_GFX_Library.h>
#include <SD_MMC.h>
#include <PNGdec.h>

// 화면 2개는 SPI 선(SCLK, MOSI, DC)을 같이 쓰고 CS로 하나씩 고른다. 보드 안쪽 배선이라 따로 연결할 것은 없다.
#define LCD_SCLK 41
#define LCD_MOSI 42
#define LCD_DC 45
#define LCD1_CS 47
#define LCD1_RST 48
#define LCD1_BL 46
#define LCD2_CS 38
#define LCD2_RST 8
#define LCD2_BL 39
// microSD 슬롯 (SD_MMC 1비트 방식). 확인용 코드로 찾은 핀이다.
#define SD_CLK 17
#define SD_CMD 21
#define SD_D0 18

Arduino_DataBus *bus1 = new Arduino_ESP32SPI(LCD_DC, LCD1_CS, LCD_SCLK, LCD_MOSI, GFX_NOT_DEFINED, HSPI, true);
Arduino_DataBus *bus2 = new Arduino_ESP32SPI(LCD_DC, LCD2_CS, LCD_SCLK, LCD_MOSI, GFX_NOT_DEFINED, HSPI, true);
// 화면 방향: 왼쪽 눈은 시계방향 90도(rotation 1), 오른쪽 눈은 반시계방향 90도(rotation 3)
Arduino_GFX *eyeL = new Arduino_GC9A01(bus1, LCD1_RST, 1 /*rotation*/, true /*ips*/);  // 왼쪽 눈 = LCD1(메인 보드 화면)
Arduino_GFX *eyeR = new Arduino_GC9A01(bus2, LCD2_RST, 3, true);                       // 오른쪽 눈 = LCD2

const int SIZE = 240;

// 그림 27장(부끄러움 6장 포함). 파일 이름은 Figma 규칙 그대로라 바꾸면 안 된다. (heart_big, heart_pop, heart_pop2는 하트 모션을 키우려고 새로 추가한 것)
enum Img { OPEN_L, OPEN_R, HALF_L, HALF_R, CLOSED_L, CLOSED_R, WINK_L, WINK_R,
           HEART_START_L, HEART_START_R, HEART_UP_L, HEART_UP_R, HEART_BIG_L, HEART_BIG_R, HEART_POP_L, HEART_POP_R, HEART_POP2_L, HEART_POP2_R,
           HEART_FADE_L, HEART_FADE_R, WINK_LID_R,
           SHY_START_L, SHY_START_R, SHY_L, SHY_R, SHY_PEEK_L, SHY_PEEK_R, IMG_COUNT };
const char *IMG_NAME[IMG_COUNT] = { "open_L", "open_R", "half_L", "half_R", "closed_L", "closed_R", "wink_L", "wink_R",
                                    "heart_start_L", "heart_start_R", "heart_up_L", "heart_up_R", "heart_big_L", "heart_big_R", "heart_pop_L", "heart_pop_R", "heart_pop2_L", "heart_pop2_R",
                                    "heart_fade_L", "heart_fade_R", "wink_lid_R",
                                    "shy_start_L", "shy_start_R", "shy_L", "shy_R", "shy_peek_L", "shy_peek_R" };
uint16_t *frames[IMG_COUNT];  // 240x240 RGB565. 부팅 때 전부 미리 올려 둔다 (PSRAM이 있으면 PSRAM, 없으면 내부 메모리)

PNG png;
uint16_t *decodeDst = nullptr;

int pngLine(PNGDRAW *d) {
  if (d->y >= SIZE) return 1;
  uint16_t line[SIZE];
  png.getLineAsRGB565(d, line, PNG_RGB565_LITTLE_ENDIAN, 0x00000000);  // 투명한 곳은 검정으로
  int w = d->iWidth < SIZE ? d->iWidth : SIZE;
  memcpy(decodeDst + d->y * SIZE, line, w * 2);
  return 1;
}

bool loadPng(const String &path, uint16_t *dst) {
  File f = SD_MMC.open(path);
  if (!f) return false;
  size_t n = f.size();
  uint8_t *buf = (uint8_t *)ps_malloc(n);
  if (!buf) { f.close(); return false; }
  f.read(buf, n);
  f.close();
  memset(dst, 0, SIZE * SIZE * 2);
  decodeDst = dst;
  int rc = png.openRAM(buf, n, pngLine);
  int rd = (rc == PNG_SUCCESS) ? png.decode(nullptr, 0) : -1;
  bool ok = rc == PNG_SUCCESS && rd == PNG_SUCCESS;
  if (!ok) Serial.printf("[눈] PNG 오류 %s: 크기 %u, open=%d, decode=%d, 너비 %d, 높이 %d, 비트 %d, 색종류 %d\n", path.c_str(), (unsigned)n, rc, rd, png.getWidth(), png.getHeight(), png.getBpp(), png.getPixelType());
  png.close();
  free(buf);
  return ok;
}

// 부팅할 때 SD에서 그림을 전부 읽는다. 읽은 그림 수를 돌려준다.
int loadAllImages() {
  SD_MMC.setPins(SD_CLK, SD_CMD, SD_D0);
  if (!SD_MMC.begin("/sdcard", true, false, 20000)) {
    Serial.println("[눈] SD 카드를 열지 못했어요");
    return 0;
  }
  // SD 맨 바깥의 /eyes 를 먼저 찾고, 없으면 옛 위치(/WINK_eyes_microSD/eyes)를 찾는다
  String dir = SD_MMC.exists("/eyes") ? "/eyes/" : "/WINK_eyes_microSD/eyes/";
  Serial.printf("[눈] PSRAM %s (남은 %u바이트)\n", psramFound() ? "있음, 그림을 PSRAM에 올림" : "없음, 내부 메모리에 올림", (unsigned)(psramFound() ? ESP.getFreePsram() : ESP.getFreeHeap()));
  Serial.println("[눈] 그림 폴더: " + dir);
  int ok = 0;
  for (int i = 0; i < IMG_COUNT; i++) {
    frames[i] = (uint16_t *)(psramFound() ? ps_malloc(SIZE * SIZE * 2) : malloc(SIZE * SIZE * 2));
    if (frames[i] && loadPng(dir + IMG_NAME[i] + ".png", frames[i])) ok++;
    else Serial.println(String("[눈] 그림을 못 읽음: ") + IMG_NAME[i]);
  }
  // 안내 파일이 있으면 시리얼에 한 번 보여 준다
  File rd = SD_MMC.open("/WINK_eyes_microSD/읽어주세요.txt");
  if (rd) { Serial.println("[눈] --- 읽어주세요.txt ---"); while (rd.available()) Serial.write(rd.read()); Serial.println("\n[눈] ---"); rd.close(); }
  return ok;
}

void show(Arduino_GFX *g, int img) { g->draw16bitRGBBitmap(0, 0, frames[img], SIZE, SIZE); }

// ---- 그래픽 영역 맞추기 ----
// 화면(1.28인치 원, 지름 32.53mm = 240px) 전체가 아니라, 설계 도면의 "그래픽이 얻어질 영역"(검은 원, 지름 25.82mm)에 눈이 보인다.
// 도면 기준: 검은 원은 화면 중심에서 아래로 2.215mm 치우쳐 있고, 두 검은 원 사이 간격(가장자리끼리)이 22.42mm가 되도록 왼쪽 눈은 왼쪽으로 / 오른쪽 눈은 오른쪽으로 치우친다.
// 치우친 양 = (눈 사이 간격 + 영역 지름 - 두 화면 중심 거리) / 2. 두 화면 중심 거리는 도면의 파란 원 중심 간격이다.
// 그림 파일은 240x240 전체로 그려져 있으므로, 부팅할 때 한 번 줄여서 이 영역으로 옮겨 둔다.
const float SCREEN_MM = 32.53f;
const float AREA_MM = 25.82f;
const float AREA_DOWN_MM = 2.215f;
const float EYE_GAP_MM = 22.42f;                                    // 두 그래픽 영역 가장자리 사이 간격 (도면)
const float LCD_PITCH_MM = 47.54f;                                  // 두 화면(파란 원) 중심 사이 거리 (도면에서 잼)
// 보드를 분리하지 않고 지금 그대로 쓰면 두 화면이 도면보다 훨씬 멀다(실제 눈 가장자리 간격 74.06mm, 도면 22.42mm).
// 소프트웨어로는 눈 그림을 화면 안에서 안쪽으로 붙이는 것까지만 되므로, true이면 영역이 화면 유리 밖으로 잘리지 않는 만큼 최대한 안쪽으로 붙인다.
// 보드를 분리해서 화면 중심 거리가 도면(47.54mm)과 같아지면 false로 바꾼다.
const bool USE_BOARD_AS_IS = true;
const float INWARD_MARGIN_MM = 0.15f;   // 유리 가장자리에 딱 붙지 않게 남기는 여유
const float INWARD_MAX_MM = sqrtf(((SCREEN_MM - AREA_MM) / 2) * ((SCREEN_MM - AREA_MM) / 2) - AREA_DOWN_MM * AREA_DOWN_MM) - INWARD_MARGIN_MM;  // 약 2.37mm (아래로 2.215mm 내려간 만큼 줄어든다)
const float AREA_SIDE_MM = USE_BOARD_AS_IS ? -INWARD_MAX_MM : (EYE_GAP_MM + AREA_MM - LCD_PITCH_MM) / 2;  // 음수 = 안쪽(왼쪽 눈은 오른쪽으로, 오른쪽 눈은 왼쪽으로)
const float PX_PER_MM = SIZE / SCREEN_MM;
const float AREA_SCALE = AREA_MM / SCREEN_MM;                       // 약 0.794
const float AREA_CY = SIZE / 2 + AREA_DOWN_MM * PX_PER_MM;          // 눈 영역의 가운데 y (두 눈 같음)
const float AREA_CX_L = SIZE / 2 - AREA_SIDE_MM * PX_PER_MM;        // 왼쪽 눈 영역의 가운데 x (AREA_SIDE_MM이 음수면 오른쪽으로)
const float AREA_CX_R = SIZE / 2 + AREA_SIDE_MM * PX_PER_MM;        // 오른쪽 눈 영역의 가운데 x

// src의 (srcCx, srcCy)가 dst의 (cx, cy)로 가도록 scale배로 바꿔 그린다. 부드럽게 보이게 이웃 4칸을 섞는다(bilinear). 밖은 검정.
static inline void unpack565(uint16_t p, int &r, int &g, int &b) { r = (p >> 11) & 31; g = (p >> 5) & 63; b = p & 31; }
void transformImage(const uint16_t *src, uint16_t *dst, float scale, float cx, float cy, float srcCx, float srcCy) {
  const float inv = 1.0f / scale;
  for (int y = 0; y < SIZE; y++) {
    float fy = (y - cy) * inv + srcCy;
    int y0 = (int)floorf(fy); int wy = (int)((fy - y0) * 256);
    uint16_t *row = dst + y * SIZE;
    for (int x = 0; x < SIZE; x++) {
      float fx = (x - cx) * inv + srcCx;
      int x0 = (int)floorf(fx); int wx = (int)((fx - x0) * 256);
      int rr = 0, gg = 0, bb = 0;
      for (int dy = 0; dy < 2; dy++) for (int dx = 0; dx < 2; dx++) {
        int sx = x0 + dx, sy = y0 + dy;
        int w = (dx ? wx : 256 - wx) * (dy ? wy : 256 - wy);   // 0~65536
        if (sx < 0 || sx >= SIZE || sy < 0 || sy >= SIZE || w == 0) continue;
        int r, g, b; unpack565(src[sy * SIZE + sx], r, g, b);
        rr += r * w; gg += g * w; bb += b * w;
      }
      row[x] = (uint16_t)((((rr + 32768) >> 16) << 11) | (((gg + 32768) >> 16) << 5) | ((bb + 32768) >> 16));
    }
  }
}

uint16_t *scaledBuf = nullptr;
uint16_t *tmpBuf = nullptr;
bool isRightImg(int img) { return String(IMG_NAME[img]).endsWith("_R"); }

// 읽어 둔 그림 전부를 그래픽 영역에 맞게 줄여서 제자리에 옮긴다 (부팅할 때 한 번)
void fitAllToArea() {
  if (!tmpBuf) tmpBuf = (uint16_t *)ps_malloc(SIZE * SIZE * 2);
  for (int i = 0; i < IMG_COUNT; i++) {
    float cx = isRightImg(i) ? AREA_CX_R : AREA_CX_L;
    transformImage(frames[i], tmpBuf, AREA_SCALE, cx, AREA_CY, SIZE / 2, SIZE / 2);
    memcpy(frames[i], tmpBuf, SIZE * SIZE * 2);
  }
}

// 이미 영역에 맞춰진 그림을 영역 가운데 기준으로 pct%(예: 110이면 110%)로 키우거나 줄여서 보여 준다 (윙크 튕김용)
void showScaled(Arduino_GFX *g, int img, int pct) {
  if (!scaledBuf) scaledBuf = (uint16_t *)ps_malloc(SIZE * SIZE * 2);
  float cx = isRightImg(img) ? AREA_CX_R : AREA_CX_L;
  transformImage(frames[img], scaledBuf, pct / 100.0f, cx, AREA_CY, cx, AREA_CY);
  g->draw16bitRGBBitmap(0, 0, scaledBuf, SIZE, SIZE);
}

// 모션 한 단계: 왼쪽 그림, 오른쪽 그림(-1이면 그대로 둠), 머무는 시간(ms)
// pct: 오른쪽 그림 크기(%), 0이면 원래 크기(100)
struct Step { int8_t l, r; uint16_t ms; uint8_t pct = 0; };

// 시리얼 명령을 보고 있다가, 들어오면 true
String cmdBuf;
String pollCommand() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      String s = cmdBuf; cmdBuf = "";
      s.trim(); s.toUpperCase();
      if (s.length()) return s;
    } else if (cmdBuf.length() < 40) cmdBuf += c;
  }
  return "";
}

// 단계 목록을 순서대로 보여 준다. 각 단계 시간 동안 기다리는 중에도 명령을 받아 둔다(pending).
String pending = "";
// interruptible=true이면 기다리는 중에 명령이 들어오면 바로 멈춘다 (기본 깜빡임의 뜬 눈 유지 때 쓴다. 윙크와 하트는 끝까지 보여 준다)
void play(const Step *steps, int n, bool interruptible = false) {
  for (int i = 0; i < n; i++) {
    unsigned long t0 = millis();
    if (steps[i].l >= 0) show(eyeL, steps[i].l);
    if (steps[i].r >= 0) {
      if (steps[i].pct && steps[i].pct != 100) showScaled(eyeR, steps[i].r, steps[i].pct);
      else show(eyeR, steps[i].r);
    }
    while (millis() - t0 < steps[i].ms) {
      String c = pollCommand();
      if (c.length()) pending = c;
      if (interruptible && pending.length()) return;
      delay(5);
    }
  }
}

// 기본: 뜬 눈 3~5초 -> 반쯤 감음 0.15초 -> 감음 0.1초 -> 반쯤 0.2초 -> 뜬 눈
void blinkOnce() {
  Step open = { OPEN_L, OPEN_R, (uint16_t)random(3000, 5001) };
  play(&open, 1, true);
  if (pending.length()) return;
  const Step blink[] = { { HALF_L, HALF_R, 150 }, { CLOSED_L, CLOSED_R, 100 }, { HALF_L, HALF_R, 200 } };
  play(blink, 3);
}

// 윙크 (채택: Figma 방식 C "톡 바뀌고 통 튕기기"): 눈꺼풀 없이 바로 윙크 그림으로 바뀌고, 그림이 살짝 커졌다 작아졌다 하며 튕긴다.
// 튕기는 단계는 Figma의 0.04초보다 조금 길게(0.06초), 윙크 유지는 1초로 했다.
void doWink() {
  const Step seq[] = {
    { WINK_L, OPEN_R, 40 },
    { -1, WINK_R, 60, 110 },   // 톡 바뀜 110%
    { -1, WINK_R, 60, 96 },    // 살짝 작아짐 96%
    { -1, WINK_R, 1000, 100 }, // 윙크 유지 1초
    { -1, OPEN_R, 60, 105 },   // 톡 돌아옴 105%
    { OPEN_L, OPEN_R, 120 },   // 기본 눈으로
  };
  play(seq, sizeof(seq) / sizeof(seq[0]));
}

// 하트: 뜬 눈 0.2 -> 동공이 하트로 0.2 -> [하트가 떠오름 0.3 -> 가장 크게 0.3 -> 팡 0.1 -> 조각이 퍼짐 0.1] 를 2~3번 반복
//       (반복 사이에 작은 하트 0.15) -> 흐려지며 사라짐 0.3 -> 기본 눈 0.2
// 팡 터지는 모션을 몇 번 반복할지: 기본은 2~3번 중 무작위. 항상 같은 횟수로 하려면 두 값을 같게 한다.
const int HEART_POP_MIN = 2;
const int HEART_POP_MAX = 3;

void doHeart() {
  const Step intro[] = { { OPEN_L, OPEN_R, 200 }, { HEART_START_L, HEART_START_R, 200 } };
  play(intro, 2);
  int times = random(HEART_POP_MIN, HEART_POP_MAX + 1);
  Serial.printf("[눈] 하트 팡 %d번\n", times);
  const Step pop[] = {
    { HEART_UP_L, HEART_UP_R, 300 },
    { HEART_BIG_L, HEART_BIG_R, 300 },
    { HEART_POP_L, HEART_POP_R, 100 },    // 팡: 분홍 조각이 가까이 터짐
    { HEART_POP2_L, HEART_POP2_R, 100 },  // 조각이 더 멀리 퍼지며 연해짐 (팡 합쳐서 0.2초)
  };
  const Step again[] = { { HEART_START_L, HEART_START_R, 150 } };  // 다음 팡을 위해 다시 작은 하트
  for (int i = 0; i < times; i++) {
    play(pop, 4);
    if (i < times - 1) play(again, 1);
  }
  const Step outro[] = { { HEART_FADE_L, HEART_FADE_R, 300 }, { OPEN_L, OPEN_R, 200 } };
  play(outro, 2);
}

// 부끄러움: 양쪽 open -> shy_start 0.1 -> shy 0.8 -> shy_peek 0.3 -> shy 0.6 -> shy_start 0.12 -> open 0.2 (끝나면 기본 깜빡임)
void doShy() {
  const Step seq[] = {
    { OPEN_L, OPEN_R, 0 },
    { SHY_START_L, SHY_START_R, 100 },
    { SHY_L, SHY_R, 800 },
    { SHY_PEEK_L, SHY_PEEK_R, 300 },
    { SHY_L, SHY_R, 600 },
    { SHY_START_L, SHY_START_R, 120 },
    { OPEN_L, OPEN_R, 200 },
  };
  play(seq, sizeof(seq) / sizeof(seq[0]));
}

void setup() {
  Serial.begin(115200);
  delay(1500);
  pinMode(LCD1_BL, OUTPUT); pinMode(LCD2_BL, OUTPUT);
  digitalWrite(LCD1_BL, HIGH); digitalWrite(LCD2_BL, HIGH);
  bool ok1 = eyeL->begin(40000000);
  bool ok2 = eyeR->begin(40000000);
  eyeL->fillScreen(RGB565_BLACK); eyeR->fillScreen(RGB565_BLACK);
  int n = loadAllImages();
  Serial.printf("[눈] 화면 %s/%s, 그림 %d/%d장 읽음\n", ok1 ? "OK" : "실패", ok2 ? "OK" : "실패", n, (int)IMG_COUNT);
  if (n < IMG_COUNT) {  // 전부 못 읽으면 빨간 화면으로 알려 준다 (그림 없이 재생하면 멈춘 것처럼 보여서)
    eyeL->fillScreen(RGB565_RED); eyeR->fillScreen(RGB565_RED);
    while (true) { delay(1000); Serial.println("[눈] 그림 읽기 실패: SD 카드와 /eyes 폴더, 파일 이름을 확인하세요"); }
  }
  unsigned long t1 = millis();
  fitAllToArea();   // 그래픽 영역(도면의 검은 원)에 맞게 줄여서 옮김
  Serial.printf("[눈] 그래픽 영역에 맞춤: 크기 %.1f%%, 가운데 y %.1f, 가운데 x 왼쪽 %.1f 오른쪽 %.1f (%lums)\n", AREA_SCALE * 100, AREA_CY, AREA_CX_L, AREA_CX_R, millis() - t1);
  show(eyeL, OPEN_L); show(eyeR, OPEN_R);
  Serial.println("[눈] 준비됨. 명령: EYE WINK, EYE HEART, EYE SHY");
}

void loop() {
  String c = pending.length() ? pending : pollCommand();
  pending = "";
  if (c == "EYE WINK") { Serial.println("[눈] 윙크"); doWink(); }
  else if (c == "EYE HEART") { Serial.println("[눈] 하트"); doHeart(); }
  else if (c == "EYE SHY") { Serial.println("[눈] 부끄러움"); doShy(); }
  else if (c.length()) Serial.println("[눈] 모르는 명령: " + c);
  blinkOnce();
}
