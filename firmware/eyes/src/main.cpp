// 보드에 올리는 코드: 눈 보드(Waveshare ESP32-S3-DualEye-NoTouch-LCD-1.28)
// 2단계: microSD의 PNG 눈 그림 14장을 읽어서 기본 깜빡임, 윙크, 하트 모션을 재생한다.
//  - 그림: /WINK_eyes_microSD/eyes/ (없으면 /eyes/) 의 open_L, open_R, half_*, closed_*, wink_*, heart_start_*, heart_up_*, heart_fade_*, wink_lid_R (.png, 240x240)
//  - 모션과 시간: Figma "전자 눈 모션 템플릿 (240x240)" 스토리보드
//  - 명령(시리얼): EYE WINK = 윙크 한 번(방식 C), EYE HEART = 하트 한 번. 끝나면 기본 깜빡임으로 돌아간다. (Wi-Fi 명령은 다음 단계)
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

// 그림 14장. 파일 이름은 Figma 규칙 그대로라 바꾸면 안 된다.
enum Img { OPEN_L, OPEN_R, HALF_L, HALF_R, CLOSED_L, CLOSED_R, WINK_L, WINK_R,
           HEART_START_L, HEART_START_R, HEART_UP_L, HEART_UP_R, HEART_FADE_L, HEART_FADE_R, WINK_LID_R, IMG_COUNT };
const char *IMG_NAME[IMG_COUNT] = { "open_L", "open_R", "half_L", "half_R", "closed_L", "closed_R", "wink_L", "wink_R",
                                    "heart_start_L", "heart_start_R", "heart_up_L", "heart_up_R", "heart_fade_L", "heart_fade_R", "wink_lid_R" };
uint16_t *frames[IMG_COUNT];  // 240x240 RGB565, PSRAM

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
  bool ok = png.openRAM(buf, n, pngLine) == PNG_SUCCESS && png.decode(nullptr, 0) == PNG_SUCCESS;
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
  String dir = SD_MMC.exists("/WINK_eyes_microSD/eyes") ? "/WINK_eyes_microSD/eyes/" : "/eyes/";
  Serial.println("[눈] 그림 폴더: " + dir);
  int ok = 0;
  for (int i = 0; i < IMG_COUNT; i++) {
    frames[i] = (uint16_t *)ps_malloc(SIZE * SIZE * 2);
    if (frames[i] && loadPng(dir + IMG_NAME[i] + ".png", frames[i])) ok++;
    else Serial.println(String("[눈] 그림을 못 읽음: ") + IMG_NAME[i]);
  }
  // 안내 파일이 있으면 시리얼에 한 번 보여 준다
  File rd = SD_MMC.open("/WINK_eyes_microSD/읽어주세요.txt");
  if (rd) { Serial.println("[눈] --- 읽어주세요.txt ---"); while (rd.available()) Serial.write(rd.read()); Serial.println("\n[눈] ---"); rd.close(); }
  return ok;
}

void show(Arduino_GFX *g, int img) { g->draw16bitRGBBitmap(0, 0, frames[img], SIZE, SIZE); }

// 그림을 가운데 기준으로 pct%(예: 110이면 110%)로 키우거나 줄여서 보여 준다. 화면 밖으로 나간 부분은 잘리고, 줄었을 때 남는 가장자리는 검정이다.
uint16_t *scaledBuf = nullptr;
void showScaled(Arduino_GFX *g, int img, int pct) {
  if (!scaledBuf) scaledBuf = (uint16_t *)ps_malloc(SIZE * SIZE * 2);
  const uint16_t *src = frames[img];
  for (int y = 0; y < SIZE; y++) {
    int sy = SIZE / 2 + ((y - SIZE / 2) * 100) / pct;
    uint16_t *row = scaledBuf + y * SIZE;
    for (int x = 0; x < SIZE; x++) {
      int sx = SIZE / 2 + ((x - SIZE / 2) * 100) / pct;
      row[x] = (sx < 0 || sx >= SIZE || sy < 0 || sy >= SIZE) ? 0 : src[sy * SIZE + sx];
    }
  }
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

// 하트: 뜬 눈 0.2 -> 동공이 하트로 0.2 -> 하트가 커지며 떠오름 0.6 -> 흐려지며 사라짐 0.3 -> 기본 눈 0.2
void doHeart() {
  const Step seq[] = {
    { OPEN_L, OPEN_R, 200 },
    { HEART_START_L, HEART_START_R, 200 },
    { HEART_UP_L, HEART_UP_R, 600 },
    { HEART_FADE_L, HEART_FADE_R, 300 },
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
  show(eyeL, OPEN_L); show(eyeR, OPEN_R);
  Serial.println("[눈] 준비됨. 명령: EYE WINK, EYE HEART");
}

void loop() {
  String c = pending.length() ? pending : pollCommand();
  pending = "";
  if (c == "EYE WINK") { Serial.println("[눈] 윙크"); doWink(); }
  else if (c == "EYE HEART") { Serial.println("[눈] 하트"); doHeart(); }
  else if (c.length()) Serial.println("[눈] 모르는 명령: " + c);
  blinkOnce();
}
