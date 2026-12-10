#include <Arduino.h>
#include <WiFi.h>
#include <lwip/sockets.h>

// Soft AP + TCP 브리지
//  - 데이터 포트(8080): 안경 보드가 접속한다.
//      안경 보드가 보낸 데이터(카메라 프레임, 소리) -> USB 시리얼(노트북)로 그대로 전달
//      노트북이 USB 시리얼로 보낸 데이터 -> 데이터 포트에 접속한 모든 기기에 전달
//  - 제어 포트(8081): 컨트롤러 보드가 접속한다.
//      컨트롤러가 보낸 "ON\n" / "OFF\n" -> 데이터 포트에 접속한 기기(안경 보드)에 전달
//      컨트롤러 접속이 끊기면 안경 보드가 계속 켜져 있지 않게 "OFF\n"를 대신 보낸다.
//  - 눈 포트(8082): 눈 보드(전자 눈)가 접속한다. (팀에 제안 중인 이름, SPEC의 "제안 중인 이름" 참고)
//      노트북이 USB 시리얼로 보낸 한 줄 명령 중 "EYE "로 시작하는 것(예: "EYE WINK\n")만 눈 보드로 전달하고 안경에는 보내지 않는다.
// 시리얼로는 전달할 데이터 외에 아무것도 출력하지 않는다. (노트북 서버가 프레임을 파싱함)
constexpr char AP_SSID[] = "Dating";
constexpr char AP_PASSWORD[] = "12345678";
constexpr int AP_CHANNEL = 1;
constexpr int MAX_STATIONS = 8;  // Soft AP에 동시에 붙을 수 있는 기기 수 (꺼진 보드가 잠시 남아도 여유 있게)
constexpr uint16_t DATA_PORT = 8080;
constexpr uint16_t CONTROL_PORT = 8081;
constexpr uint16_t EYES_PORT = 8082;
constexpr int MAX_DATA_CLIENTS = 4;
constexpr int MAX_CONTROL_CLIENTS = 4;
constexpr int MAX_EYE_CLIENTS = 2;

constexpr size_t SERIAL_TX_BUFFER = 16384;
constexpr size_t SERIAL_RX_BUFFER = 16384;  // 노트북이 보낸 안경 스피커 소리를 받는 곳. 기본 256바이트는 소리 프레임(969바이트)이 한꺼번에 오면 넘친다
constexpr uint32_t SERIAL_TX_TIMEOUT_MS = 0;  // 노트북이 안 읽으면 기다리지 않고 버린다.
// (200ms로 두면, 서버가 꺼져 있거나 다시 켜지는 동안 USB가 안 읽힐 때 write 한 번이 최대 20번 x 200ms = 4초까지 멈춘다.
//  그동안 loop가 돌지 못해 안경의 새 연결을 받지 못하고(connect failed), 서버를 다시 켜도 한참 데이터가 안 오는 일이 생겼다)

WiFiServer dataServer(DATA_PORT);
WiFiServer controlServer(CONTROL_PORT);
WiFiServer eyesServer(EYES_PORT);
WiFiClient dataClients[MAX_DATA_CLIENTS];
WiFiClient controlClients[MAX_CONTROL_CLIENTS];
WiFiClient eyeClients[MAX_EYE_CLIENTS];
uint32_t dataSince[MAX_DATA_CLIENTS] = {};        // 각 자리에 연결된 시각
uint32_t controlSince[MAX_CONTROL_CLIENTS] = {};
uint32_t eyeSince[MAX_EYE_CLIENTS] = {};

// 전원이 갑자기 꺼진 보드는 연결이 끊겼다는 걸 알릴 수 없어서, 자리를 계속 차지한 채 남는다.
// keepalive로 몇 초 안에 끊긴 연결을 알아채게 한다.
void enableKeepAlive(WiFiClient& client) {
  int fd = client.fd();
  int on = 1, idle = 3, interval = 1, count = 3;
  setsockopt(fd, SOL_SOCKET, SO_KEEPALIVE, &on, sizeof(on));
  setsockopt(fd, IPPROTO_TCP, TCP_KEEPIDLE, &idle, sizeof(idle));
  setsockopt(fd, IPPROTO_TCP, TCP_KEEPINTVL, &interval, sizeof(interval));
  setsockopt(fd, IPPROTO_TCP, TCP_KEEPCNT, &count, sizeof(count));
}

// 새 연결을 빈 자리에 넣는다. 자리가 없으면 가장 오래된 연결을 내보내고 새 연결을 받는다.
// (다시 켠 보드가 먼저 끊어졌다고 알려지지 않은 옛 연결 때문에 거절되는 일을 막는다)
template <size_t N>
void acceptInto(WiFiServer& server, WiFiClient (&slots)[N], uint32_t (&since)[N]) {
  WiFiClient incoming = server.accept();
  if (!incoming) return;

  size_t target = 0;
  bool found = false;
  for (size_t i = 0; i < N; i++) {
    if (!slots[i] || !slots[i].connected()) {
      target = i;
      found = true;
      break;
    }
    if (since[i] < since[target]) target = i;  // 가장 오래된 자리
  }
  if (!found) slots[target].stop();

  slots[target] = incoming;
  slots[target].setNoDelay(true);
  enableKeepAlive(slots[target]);
  since[target] = millis();
}

// 안경 데이터 -> USB 시리얼. USB 보내기 버퍼에 빈 자리만큼만 Wi-Fi에서 읽어 와서 보낸다.
// 자리가 없으면 읽지 않고 다음 loop로 넘긴다. 읽지 않은 데이터는 Wi-Fi(TCP) 쪽에 그대로 남아 있어서 잃지 않는다.
// (예전처럼 덩어리를 버리면 사진 한 장(조각 20개쯤) 중 하나만 버려져도 사진 전체가 깨졌다.
//  write가 기다리지도 않으니 loop가 멈추지 않아서, 안경의 새 연결도 계속 받을 수 있다)
void forwardToSerial(WiFiClient& client) {
  uint8_t buf[1460];
  while (true) {
    int space = Serial.availableForWrite();
    if (space <= 0) return;
    int avail = client.available();
    if (avail <= 0) return;
    int n = client.read(buf, min(min(avail, space), (int)sizeof(buf)));
    if (n <= 0) return;
    Serial.write(buf, n);
  }
}

// 기다리지 않고 보낸다. 받는 쪽이 못 받으면(보낼 자리가 꽉 참, 또는 이미 죽은 연결) 이번 것은 버린다.
// (WiFiClient.write는 못 보내면 1초씩 10번, 최대 10초를 기다린다. 모터를 움직이다 안경 연결이 잠깐 끊기면
//  명령을 보낼 때마다 여기서 멈춰서, 안경이 다시 붙어도 데이터를 넘기지 못하고 "아예 죽은" 것처럼 보였다)
void sendNoWait(WiFiClient& client, const uint8_t* buf, size_t n) {
  int fd = client.fd();
  if (fd < 0) return;
  int sent = send(fd, buf, n, MSG_DONTWAIT);
  if (sent < 0 && errno != EAGAIN && errno != EWOULDBLOCK) client.stop();  // 죽은 연결은 정리해서 자리를 비운다
}

void writeToDataClients(const uint8_t* buf, size_t n) {
  for (int i = 0; i < MAX_DATA_CLIENTS; i++) {
    if (dataClients[i] && dataClients[i].connected()) sendNoWait(dataClients[i], buf, n);
  }
}

void writeToEyeClients(const uint8_t* buf, size_t n) {
  for (int i = 0; i < MAX_EYE_CLIENTS; i++) {
    if (eyeClients[i] && eyeClients[i].connected()) sendNoWait(eyeClients[i], buf, n);
  }
}

// ---- 노트북(시리얼)이 보낸 데이터 나누기 ----
// 노트북이 보내는 데이터는 두 종류가 섞여 있다. 하나는 안경 스피커 소리 프레임([AA 55 A5 5A] [종류 1] [길이 4, little-endian] [데이터]),
// 다른 하나는 한 줄 명령("TALK\n" 등)이다. 소리 프레임과 줄 명령은 모두 안경(데이터 포트)으로 그대로 보내고,
// 줄 명령 중 "EYE "로 시작하는 것만 눈 보드(눈 포트)로 보낸다. 프레임 안의 소리 데이터는 줄로 읽지 않게 길이만큼 건너뛴다.
constexpr size_t FRAME_HEADER_SIZE = 9;
constexpr uint32_t MAX_FRAME_BODY = 8192;  // 소리 조각은 960바이트라 이보다 크면 잘못 읽은 것으로 본다
constexpr size_t MAX_LINE = 64;
enum SerialState { AT_START, IN_FRAME_HEADER, IN_FRAME_BODY, IN_LINE };
SerialState serialState = AT_START;
uint8_t frameHeader[FRAME_HEADER_SIZE];
size_t frameHeaderLen = 0;
uint32_t frameBodyLeft = 0;
uint8_t lineBuf[MAX_LINE];
size_t lineLen = 0;

void flushLine() {
  if (lineLen >= 4 && memcmp(lineBuf, "EYE ", 4) == 0) writeToEyeClients(lineBuf, lineLen);
  else writeToDataClients(lineBuf, lineLen);
  lineLen = 0;
}

void routeFromSerial(const uint8_t* buf, size_t n) {
  size_t i = 0;
  while (i < n) {
    switch (serialState) {
      case AT_START:  // 새 덩어리의 첫 바이트를 보고 프레임인지 줄인지 정한다 (바이트는 아직 쓰지 않음)
        if (buf[i] == 0xAA) { serialState = IN_FRAME_HEADER; frameHeaderLen = 0; }
        else { serialState = IN_LINE; lineLen = 0; }
        break;
      case IN_FRAME_HEADER:
        frameHeader[frameHeaderLen++] = buf[i++];
        if (frameHeaderLen == FRAME_HEADER_SIZE) {
          frameBodyLeft = (uint32_t)frameHeader[5] | ((uint32_t)frameHeader[6] << 8) | ((uint32_t)frameHeader[7] << 16) | ((uint32_t)frameHeader[8] << 24);
          writeToDataClients(frameHeader, FRAME_HEADER_SIZE);
          serialState = (frameBodyLeft > 0 && frameBodyLeft <= MAX_FRAME_BODY) ? IN_FRAME_BODY : AT_START;
        }
        break;
      case IN_FRAME_BODY: {
        size_t take = min((size_t)frameBodyLeft, n - i);
        writeToDataClients(buf + i, take);
        i += take;
        frameBodyLeft -= take;
        if (frameBodyLeft == 0) serialState = AT_START;
        break;
      }
      case IN_LINE: {
        uint8_t c = buf[i++];
        lineBuf[lineLen++] = c;
        if (c == '\n' || lineLen == MAX_LINE) { flushLine(); serialState = AT_START; }
        break;
      }
    }
  }
}

void setup() {
  Serial.setTxBufferSize(SERIAL_TX_BUFFER);
  Serial.setRxBufferSize(SERIAL_RX_BUFFER);  // begin() 전에 불러야 한다
  Serial.begin(115200);
  Serial.setTxTimeoutMs(SERIAL_TX_TIMEOUT_MS);

  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, AP_PASSWORD, AP_CHANNEL, 0, MAX_STATIONS);

  dataServer.begin();
  dataServer.setNoDelay(true);
  controlServer.begin();
  controlServer.setNoDelay(true);
  eyesServer.begin();
  eyesServer.setNoDelay(true);
}

void loop() {
  acceptInto(dataServer, dataClients, dataSince);
  acceptInto(controlServer, controlClients, controlSince);
  acceptInto(eyesServer, eyeClients, eyeSince);

  // 데이터 포트 기기(안경) -> 시리얼
  for (int i = 0; i < MAX_DATA_CLIENTS; i++) {
    if (!dataClients[i]) continue;
    forwardToSerial(dataClients[i]);
    if (!dataClients[i].connected() && dataClients[i].available() <= 0) dataClients[i].stop();
  }

  // 제어 포트 기기(컨트롤러) -> 데이터 포트 기기(안경)
  for (int i = 0; i < MAX_CONTROL_CLIENTS; i++) {
    if (!controlClients[i]) continue;
    uint8_t buf[64];
    int avail;
    while ((avail = controlClients[i].available()) > 0) {
      int n = controlClients[i].read(buf, min(avail, (int)sizeof(buf)));
      if (n <= 0) break;
      writeToDataClients(buf, n);
    }
    if (!controlClients[i].connected()) {
      controlClients[i].stop();
      writeToDataClients((const uint8_t*)"OFF\n", 4);
    }
  }

  // 끊긴 눈 보드 연결 정리
  for (int i = 0; i < MAX_EYE_CLIENTS; i++) {
    if (eyeClients[i] && !eyeClients[i].connected()) eyeClients[i].stop();
  }

  // 시리얼 -> 데이터 포트 기기(안경). 단 "EYE "로 시작하는 한 줄 명령은 눈 포트 기기(눈 보드)로 간다.
  while (Serial.available()) {
    uint8_t buf[1024];
    size_t n = Serial.readBytes(buf, min((size_t)Serial.available(), sizeof(buf)));
    routeFromSerial(buf, n);
  }
}
