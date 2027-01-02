---
title: "[ONVIF] 04. RTSP 세션과 RTP frame 수신 경계 확인하기"
published: 2026-09-17
description: "PLAY 200 OK까지 받았는데 왜 영상이 안 나올까? 실제 JPEG multicast 시험 기록에서 출발해 RTSP 세션, RTP 패킷 도착, 프레임 복원과 디코딩 단계를 가르고 Wireshark와 FFmpeg로 실패 경계를 짚어 본다."
image: ""
tags: [ONVIF, Network, IP Camera, RTSP, RTP, Wireshark, FFmpeg]
category: "Protocol & Security"
draft: false
---

[3편](/posts/embedded-system/protocol-security/onvif-device-media-stream-uri/)에서 `GetStreamUri`로 스트림 URI를 받아 냈다. 이제 그 주소로 붙기만 하면 영상이 뜰 것 같지만 막상 시험을 돌려 보면 한 관문이 더 남아 있었다.

RTSP `DESCRIBE`, `SETUP`, `PLAY`는 전부 통과했다. `PLAY` 응답도 `200 OK`였다. 근데 정작 그다음 단계에서 시험 도구가 센 프레임은 0개였다.

여기서 성급하게 “UDP가 막혔다”거나 “인코더가 고장 났다”고 찍어 버리면 조사 방향이 어긋날 수 있다. `200 OK` 응답과 패킷 도착, 프레임 복원은 서로 다른 관측 지점이다.

마지막으로 확인된 성공 지점과 아직 확인 못 한 다음 단계 사이에 어떻게 선을 그을지 정리해 둔다.

:::note
2026년 9월 작업 세션에 남은 시험 결과와 RTSP 응답 발췌를 보고 정리했다. 당시 실패 실행의 패킷 캡처는 남기지 못해서 패킷이 어디서 빠졌는지나 근본 원인은 확정하지 않는다.

RTSP·SDP·패킷 예제는 설명용으로 새로 만들었고 실제 장치 주소나 계정, 세션 식별자, 내부 경로는 쓰지 않았다.
:::

## 시리즈 구성

- [1편: ONVIF의 역할과 전체 구조 이해하기](/posts/embedded-system/protocol-security/onvif-introduction/)
- [2편: WS-Discovery로 같은 네트워크의 ONVIF 장치 찾기](/posts/embedded-system/protocol-security/onvif-ws-discovery/)
- [3편: Device/Media Service를 호출해 스트림 URI 얻기](/posts/embedded-system/protocol-security/onvif-device-media-stream-uri/)
- 4편: RTSP 세션과 RTP frame 수신 경계 확인하기 — 현재 글

## 1. 시험 결과가 알려 준 것과 알려 주지 않은 것

기록에 남은 실패 건은 JPEG 영상의 RTP multicast/UDP 시험이다. 핵심 단계만 추려 보면 이렇다.

```text
Media Service 주소 확인       PASS
Media Profile 조회            PASS
GetStreamUri                  PASS
RTSP DESCRIBE                 PASS
RTSP SETUP                    PASS
RTSP PLAY                     PASS  (응답: 200 OK)
100 frames / 최대 8000 ms 대기 FAIL  (수집: 0 frames)
```

이 로그만 보고 확실히 말할 수 있는 건 “시험 도구의 프레임 수집 단계가 실패했다”는 사실뿐이다. 프레임이 0개 찍혔어도 패킷 자체는 도착했을 수 있다. 도구가 어떤 조건을 채워야 프레임 하나로 치는지, 그 아래 계층에 실제로 뭐가 들어왔는지는 따로 근거를 잡아야 한다.

| 관측 지점 | 성공을 확인하는 근거 | 아직 보장하지 않는 것 |
| --- | --- | --- |
| URI 획득 | `GetStreamUri` 성공 | RTSP 접속과 인증 |
| RTSP 제어 | 해당 세션의 `SETUP`, `PLAY` 성공 응답 | 미디어 패킷 도착 |
| 네트워크 수신 | 수신 측 캡처에 해당 스트림의 RTP 존재 | 애플리케이션 소켓까지 전달됨 |
| 프레임 복원 | depayloader가 완성한 codec 데이터 | 디코더의 정상 출력 |
| 디코딩·표시 | 디코더 출력과 실제 화면 확인 | 장시간 안정성, 다른 전송 방식의 정상 동작 |

나중에 다른 네트워크 환경에서는 같은 시험이 통과했다는 기록도 남아 있다. 다만 두 실행 사이에 네트워크 말고 다른 조건까지 같았는지는 확인되지 않아서 예전 실패를 특정 스위치나 설정 탓으로 확정할 수는 없다.

## 2. RTSP 세션이 성공했다는 말부터 정확히 하자

여기서는 RTSP 1.0을 기준으로 얘기한다. ONVIF Streaming 26.06은 세션 제어에 RFC 2326과 TCP를 쓰도록 정해 뒀다. RTP 미디어가 UDP로 날아오더라도 RTSP 제어 연결 자체는 TCP다. [ONVIF Streaming §5.2.2](https://www.onvif.org/specs/2606/ONVIF-Streaming-Spec-v2606.pdf)

RTSP 2.0은 RFC 7826으로 따로 떨어져 나와 있고 기본 버전 협상 빼고는 1.0과 하위 호환이 안 된다. 최신 RFC라고 두 버전 규칙을 섞어 쓰면 안 된다. [RFC 7826 §1](https://www.rfc-editor.org/rfc/rfc7826.html#section-1)

자주 오가는 요청 네 가지 역할부터 정리해 둔다.

| 요청 | 확인할 대상 |
| --- | --- |
| `DESCRIBE` | SDP에 실린 트랙과 codec 정보 |
| `SETUP` | 선택한 트랙의 전송 방식과 세션 |
| `PLAY` | 재생 시작 요청의 수락 |
| `TEARDOWN` | 사용한 세션의 해제 |

요청과 응답은 `CSeq`로 짝을 맞추고 `SETUP` 응답에서 받은 `Session` 식별자를 뒤따르는 요청에 실어 보낸다. TCP 연결이 붙었다는 것과 RTSP 세션이 준비됐다는 건 따로 봐야 한다. [RFC 2326 §10, §12.17, §12.37](https://www.rfc-editor.org/rfc/rfc2326.html#section-10)

SOAP 인증을 통과했더라도 RTSP 인증은 별개로 다시 거친다. 첫 `401` 뒤에 인증 재요청이 성공했는지 봐야지 첫 응답 한 줄만 보고 바로 실패로 분류하지 않는다.

`PLAY` 응답의 `RTP-Info`에는 서버가 알려 주는 sequence와 timestamp 기준값이 실린다. 근데 그건 서버 쪽 기준이고 실제로 패킷이 왔는지는 수신 측에서 따로 확인해야 한다. [RFC 2326 §12.33](https://www.rfc-editor.org/rfc/rfc2326.html#section-12.33)

## 3. SDP에서 무엇을 받을지 먼저 확인한다

H.264 unicast를 설명하려고 뽑아 둔 SDP 발췌다.

```text
m=video 0 RTP/AVP 96
a=rtpmap:96 H264/90000
a=fmtp:96 packetization-mode=1
a=control:trackID=0
```

`m=`은 media 종류와 payload type을, `a=rtpmap`은 payload type과 codec·clock rate 매핑을 보여 준다. `90000`은 RTP timestamp clock rate를 Hz로 적은 값이고 `96`이 어떤 codec인지는 이 SDP 매핑에서 확인한다. [RFC 4566 §5.14, §6](https://www.rfc-editor.org/rfc/rfc4566.html#section-5.14)

이렇게 RTSP로 포트를 협상하는 SDP에서는 `m=` 포트가 `0`으로 올 수 있다. 이걸 보고 UDP 목적지 포트를 0으로 잡으면 안 되고 `SETUP` 협상 결과를 봐야 한다. [RFC 2326 부록 C.1.2](https://www.rfc-editor.org/rfc/rfc2326.html#appendix-C.1.2)

`a=control`이 상대 URI면 기준 주소에 붙여 해석한다. `Content-Base`가 `rtsp://192.0.2.10/live/`일 때 위 트랙 주소는 `rtsp://192.0.2.10/live/trackID=0`이 된다. 제품별 규칙을 감으로 짐작해서 경로를 붙이면 곤란하다. `SETUP`에 쓰는 트랙 URI와 aggregate `PLAY` URI도 늘 같지는 않다. [RFC 2326 부록 C.1.1](https://www.rfc-editor.org/rfc/rfc2326.html#appendix-C.1.1)

디버깅 메모에는 세 가지를 같이 적어 두는 게 편하다.

- 고른 video 트랙과 해석된 control URI
- payload type, codec, `fmtp` 설정
- 그 트랙으로 실제로 성공한 `SETUP` 응답

그래야 엉뚱한 audio 트랙 패킷을 받아 놓고 “RTP는 정상”이라고 착각하는 실수를 피할 수 있다.

## 4. SETUP 응답을 기준으로 수신 경로를 나눈다

미디어가 UDP로 오갈지 TCP로 오갈지는 RTSP 전송 협상 결과에서 정해진다. 서로 다른 `SETUP` 응답의 Transport 헤더 세 가지다.

```text
# UDP unicast
Transport: RTP/AVP;unicast;client_port=50000-50001;server_port=60000-60001

# TCP interleaved
Transport: RTP/AVP/TCP;unicast;interleaved=0-1

# UDP multicast
Transport: RTP/AVP;multicast;destination=239.255.42.42;port=50000-50001;ttl=1
```

첫 번째는 클라이언트의 UDP 수신 포트, 두 번째는 RTSP TCP 연결 안의 채널 번호, 세 번째는 multicast 그룹과 포트를 확인해야 하는 경우다. 요청한 값만 적어 두지 말고 서버가 골라 응답한 값까지 남겨 둬야 한다. [RFC 2326 §12.39](https://www.rfc-editor.org/rfc/rfc2326.html#section-12.39)

### 4.1 UDP unicast: 제어 연결과 수신 소켓을 따로 본다

RTSP 응답이 잘 왔더라도 미디어용 UDP 소켓의 bind 주소와 목적지 포트, 방화벽·NAT 경로는 따로 확인해야 한다.

서버 쪽 송신 캡처와 클라이언트 쪽 수신 캡처를 나란히 비교하면 어디서 끊기는지 범위가 확 줄어든다. 다만 로컬 송신 캡처에 찍혔다는 사실만으로 상대 장비까지 갔다고 볼 수는 없다.

### 4.2 TCP interleaved: recv 한 번이 RTP 한 패킷은 아니다

이 방식은 같은 TCP byte stream 안에 RTSP 메시지와 RTP/RTCP를 섞어 보낸다. binary block 앞에 `$`, 채널 번호, 2바이트 길이가 붙고 그 뒤로 RTP나 RTCP 데이터가 따라온다. [RFC 2326 §10.12](https://www.rfc-editor.org/rfc/rfc2326.html#section-10.12)

클라이언트를 직접 짠다면 네 가지 경계 상태를 다 처리해야 한다.

- block 헤더의 일부만 읽힌 상태
- payload가 여러 번의 읽기로 쪼개진 상태
- 여러 block이 한 번에 뭉쳐 읽힌 상태
- RTSP 응답과 binary block이 연달아 들어온 상태

TCP에서 바이트를 읽었다는 로그 하나만으로 RTP parsing까지 성공했다고 단정할 수 없다. 수신 바이트 수와 완성된 RTP packet 수를 따로 세 두면 이 경계가 바로 드러난다.

### 4.3 UDP multicast: 그룹 가입과 수신 인터페이스까지 본다

multicast는 장치 IP로 가는 unicast 경로만 봐서는 부족하다. IPv4 그룹 membership은 IGMP로 알리고 NIC가 여러 개인 환경에서는 어느 인터페이스로 그룹에 가입했는지도 중요하다. [RFC 2236 §2](https://www.rfc-editor.org/rfc/rfc2236.html#section-2)

따져 볼 건 SDP·Transport의 그룹 주소와 포트, 클라이언트의 membership, 송신 인터페이스와 TTL, 스위치의 multicast 전달 상태다. ONVIF multicast SDP의 `c=` 줄에는 유효한 multicast 주소가 들어가 있어야 한다. [ONVIF Streaming §5.2.2.5](https://www.onvif.org/specs/2606/ONVIF-Streaming-Spec-v2606.pdf)

방금 짚은 항목들은 모두 다음 캡처에서 확인해 볼 원인 후보다. IGMP 패킷이 하나 찍혔다고 실제 미디어까지 온다는 보장도 없다.

:::tip
TCP는 되고 UDP만 실패한다면 UDP 수신 경로를 먼저 파 볼 이유가 생긴다. 근데 전송 방식을 바꾸면 서버 내부 처리 경로도 달라질 수 있어서 그것만으로 방화벽 문제라고 못 박지는 않는다.
:::

## 5. Wireshark에서 패킷 도착을 확인한다

가능하면 RTSP 접속 전부터 수신 인터페이스를 캡처해 두는 게 좋다. 제어 협상 과정까지 잡혀 있어야 동적 포트와 payload type을 해석하기 수월하다. Wireshark가 RTP로 안 띄워 줬다고 패킷 자체가 없는 건 아니다. [Wireshark Wiki — RTP](https://wiki.wireshark.org/RTP)

이건 display filter 예제고 capture filter와는 문법이 다르다.

```text
# RTSP 제어 흐름
rtsp

# RTP 또는 RTCP로 해석된 패킷
rtp || rtcp

# 아직 RTP로 해석되지 않은 경우: 협상된 UDP 포트부터 확인
udp.port == 50000 || udp.port == 50001

# multicast 예제: 그룹 목적지와 협상된 포트로 확인
ip.dst == 239.255.42.42 && (udp.port == 50000 || udp.port == 50001)

# interleaved 예제: 해당 RTSP 연결의 stream 번호로 바꿔 사용
tcp.stream eq 3
```

필터는 한 번에 하나씩 걸어 본다. 예제의 포트·그룹·stream 번호는 실제 협상값으로 갈아 끼워야 한다. multicast 패킷은 목적지가 그룹 주소라서 `ip.dst == 장치_IP`만 걸면 수신 트래픽을 놓칠 수 있다.

협상 내용을 확인한 뒤 필요하면 **Decode As**로 RTP 해석을 지정한다. 아무 UDP나 RTP로 억지 해석한 화면 자체를 증거로 삼지는 않는다. RTP Streams와 Stream Analysis를 열면 sequence, delta, jitter, 추정 손실 같은 지표를 볼 수 있지만 캡처 자체가 빠진 건 아닌지도 같이 따져 봐야 한다. [Wireshark RTP Streams·Stream Analysis](https://www.wireshark.org/docs/wsug_html_chunked/ChTelRTP.html)

RTP 헤더에서는 우선 다섯 가지 값을 비교한다.

| 필드 | 확인할 내용 |
| --- | --- |
| SSRC | 조사 중인 스트림의 송신원인가? |
| Payload Type | SDP에서 선택한 codec과 맞는가? |
| Sequence Number | 빠짐·중복·순서 뒤바뀜이 있는가? |
| Timestamp | 같은 시점의 미디어 조각과 다음 시점을 구분할 수 있는가? |
| Marker | 해당 codec의 경계 규칙에 맞는가? |

sequence는 RTP 패킷 순서를 매기고 timestamp는 미디어 clock에 맞춰 올라간다. RTCP Sender Report가 RTP와 NTP 시간 대응 같은 정보를 주긴 하지만 그게 잡혔다고 영상 디코딩까지 보장되지는 않는다. [RFC 3550 §5.1, §6.4.1](https://www.rfc-editor.org/rfc/rfc3550.html#section-5.1)

여기서 “도착했다”는 건 딱 그 캡처 지점에서 관측됐다는 뜻일 뿐이다. 애플리케이션이 다른 포트나 인터페이스에 bind해 뒀다면 NIC 캡처에 찍힌 패킷도 정작 수신 콜백에는 안 들어올 수 있다.

## 6. RTP packet과 영상 frame은 같은 단위가 아니다

제목에 쓴 “RTP frame 수신”은 RTP에 실려 온 영상 프레임을 받아 내는 과정을 말한다. 영상 프레임을 RTP 패킷에 쪼개 담는 규칙은 codec마다 다르다.

```text
수신 소켓
  → RTP packet 구분·순서 처리
  → codec payload 복원(depacketization)
  → 디코더 입력 구성
  → 디코딩된 영상 frame
  → 화면 표시
```

### 6.1 실제 시험의 JPEG: 조각이 완성됐는가

RTP/JPEG에서는 프레임 하나가 패킷 여러 개로 나뉠 수 있다. fragment offset, timestamp, marker와 필요한 JPEG 헤더 정보를 같이 봐야 한다. 마지막 패킷까지 들어왔더라도 앞쪽 조각이 하나 빠졌다면 정상 프레임을 못 맞출 수 있다. [RFC 2435 §3.1, §4.3](https://www.rfc-editor.org/rfc/rfc2435.html#section-3.1)

개념만 짚으려고 만든 가상 수신 목록이다. 같은 SSRC·timestamp를 쓰는 프레임 하나가 세 조각으로 나뉜 상황이다.

```text
seq=4100  timestamp=900000  offset=0     marker=0  수신
seq=4101  timestamp=900000  offset=1200  marker=0  관측되지 않음
seq=4102  timestamp=900000  offset=2400  marker=1  수신
```

RTP 패킷 두 개와 마지막 marker 표시는 찍혔지만 중간 구간 데이터가 비었다. 순서가 꼬여서 늦게 오는 건지 캡처 자체가 빠진 건지부터 확인한 뒤에 프레임 완성 여부를 따져야 한다.

JPEG의 quantization 정보처럼 복원에 꼭 필요한 헤더도 같이 봐야 한다. 여기까지 확인도 안 해 보고 H.264용 SPS/PPS나 IDR부터 뒤지고 있으면 엉뚱한 codec을 디버깅하는 꼴이 된다.

### 6.2 H.264라면 NAL unit과 access unit까지 구분한다

H.264에서는 큰 NAL unit을 FU-A로 쪼개거나 여러 NAL unit을 STAP-A로 묶을 수 있다. RTP packet 하나, NAL unit 하나, 영상 frame 하나를 1:1로 짝지어 세면 안 된다. [RFC 6184 §5.6–5.8](https://www.rfc-editor.org/rfc/rfc6184.html#section-5.6)

H.264 RTP에서 marker는 access unit의 마지막 패킷을 뜻한다. 앞 조각이 다 들어왔는지와 디코딩이 실제로 됐는지는 따로 봐야 한다. SPS/PPS 같은 parameter set이나 참조 영상이 필요한 상태인지도 확인 대상이다. 스트림 중간에 붙었다면 디코딩을 시작할 수 있는 지점, 이를테면 IDR picture를 기다리는 구간도 갈라놓는다. [RFC 6184 §5.1, §8.5](https://www.rfc-editor.org/rfc/rfc6184.html#section-5.1)

“패킷은 오는데 프레임이 없다” 싶으면 네트워크 설정만 계속 만지기보다 수신 소켓 → payload 복원 → 디코더 사이에서 어디까지 통과했는지부터 끊어 보는 게 빠르다.

## 7. FFmpeg로 전송 방식과 디코딩을 나눠 시험한다

직접 짠 클라이언트 말고 다른 도구로 같은 스트림을 한 번 읽어 보면 비교 기준이 딱 선다. FFmpeg RTSP demuxer의 `udp`, `tcp`, `udp_multicast` 옵션으로 미디어 전송 경로를 골라 테스트할 수 있다. [FFmpeg RTSP 문서](https://ffmpeg.org/ffmpeg-protocols.html#rtsp)

Linux에서 인증 없는 격리 실습 스트림을 확인하는 예제다. 문서용 주소를 그대로 돌리지 말고 본인이 관리하는 장치가 돌려준 URI로 바꿔 써야 한다. 운영 장치에서는 인증을 유지한다.

```bash
STREAM_URI='rtsp://192.0.2.10/live/'

# TCP interleaved: 30초 뒤 종료 요청, 출력 영상은 저장하지 않음
timeout --signal=INT --kill-after=5s 30s \
  ffmpeg -hide_banner -loglevel info \
  -rtsp_transport tcp -timeout 5000000 \
  -i "$STREAM_URI" \
  -map 0:v:0 -an -sn -dn -frames:v 100 -f null -
```

UDP unicast와 비교할 때는 입력 옵션의 `tcp`만 `udp`로 바꾸면 된다. multicast는 그 profile과 URI가 해당 전송 방식을 지원하는지 먼저 확인하고 `udp_multicast`로 따로 돌린다. 세 결과를 나란히 비교할 때는 codec, 해상도, profile, 네트워크 조건과 시험 시각을 같이 적어 둔다.

이 명령을 쓸 때 헷갈리기 쉬운 포인트 네 가지가 있다.

- `-timeout 5000000`은 RTSP TCP socket의 I/O timeout이고 단위는 마이크로초다. 명령 전체의 제한 시간은 바깥에 감싼 GNU `timeout`이 맡는다.
- 바깥의 GNU `timeout`은 30초 뒤 종료를 요청하고 안 끝나면 5초 뒤 강제 종료한다. 종료 코드 `124`는 시간 제한, `137`은 강제 종료다. 실제로 몇 프레임 받았는지는 로그에서 확인한다.
- `-frames:v 100`은 출력 프레임 수 상한이다. 수신이 멈추면 100개를 채울 때까지 계속 기다릴 수 있다.
- `-c copy`를 안 줬으니 디코딩 경로까지 거친다. `frame=` 숫자가 올라가는지와 decode 오류 로그를 같이 봐야 한다. `-f null -`은 화면 표시까지는 시험하지 않는다.

각 옵션의 정확한 의미는 [FFmpeg RTSP 입력 옵션](https://ffmpeg.org/ffmpeg-protocols.html#rtsp), [FFmpeg main options](https://ffmpeg.org/ffmpeg.html#Main-options), [GNU timeout](https://www.gnu.org/software/coreutils/manual/html_node/timeout-invocation.html) 문서를 기준으로 삼았다.

`ffprobe`가 codec 이름이나 해상도를 띄워 줬다고 지속적인 프레임 수신이 검증됐다고 볼 수는 없다. 그 정보는 SDP나 초기 데이터만 읽어도 나올 수 있다. 위 명령으로 100프레임을 처리했더라도 전체 ONVIF 적합성 시험을 대신해 주지는 않는다.

:::note
작성 환경의 FFmpeg 6.1.1에서 위 RTSP transport와 timeout 옵션이 지원되는 것을 확인했다.
:::

## 8. 처음부터 안 오는 경우와 중간에 끊기는 경우

두 증상을 똑같이 “영상 안 나옴”으로 퉁치면 추적이 꼬인다.

처음부터 0프레임이면 `SETUP` 결과, 송신 여부, 수신 인터페이스, payload 복원 순서대로 훑는다. 반면 처음엔 잘 나오다가 일정 시간 뒤에 끊긴다면 마지막 프레임 시각과 세션 만료 시각부터 비교해 봐야 한다.

`Session` 응답에 `timeout`이 붙어 있다면 keep-alive가 그 안에 처리됐는지 확인한다. ONVIF는 `TEARDOWN`을 뺀 나머지 RTSP 요청을 keep-alive로 보고 unicast에서는 RTCP Receiver Report도 쳐 준다. 장치가 지원하는지도 모르면서 `GET_PARAMETER` 하나를 모든 장치의 필수 방식이라고 가정하면 안 된다. [ONVIF Streaming §5.2.2.2](https://www.onvif.org/specs/2606/ONVIF-Streaming-Spec-v2606.pdf)

RTSP session timeout은 `GetStreamUri`가 돌려준 URI의 유효기간과는 다른 값이다. 이미 끝난 세션 식별자를 재사용해서 생기는 문제도 “주소가 만료됐다”는 문제와 따로 떼어 봐야 한다.

이런 확인이 반복된다면 클라이언트 쪽에 최소한 이 시각과 카운터 정도는 남겨 둘 수 있다.

```text
PLAY 응답 시각
첫 RTP packet 수신 시각 / 누적 packet 수
첫 codec 데이터 복원 시각 / 복원 실패 수
첫 decoded frame 시각 / 누적 frame 수
마지막 frame 시각 / 마지막 keep-alive 응답 시각
```

진단 로그를 덧붙일 때 참고할 만한 예시다. 덩그러니 `stream started` 한 줄 찍는 것보다 어느 단계에서 멈췄는지 훨씬 잘 보인다.

## 9. 실패 경계를 다음 행동으로 연결하기

| 마지막으로 확인한 사실 | 다음에 확보할 근거 |
| --- | --- |
| URI만 확보 | RTSP 인증, `DESCRIBE` 응답과 SDP |
| `DESCRIBE` 성공 | 트랙 control URI, `SETUP`의 Transport·Session |
| `PLAY` 성공, 수신 캡처에 RTP 없음 | 올바른 인터페이스·필터 여부, 송신 측 캡처, 협상된 경로 |
| NIC 캡처에 RTP 있음, 애플리케이션 packet 수 0 | 소켓 bind, multicast 가입, source 필터, 수신·parsing 로그 |
| RTP packet 수 증가, codec 데이터 복원 실패 | sequence gap, payload format, 조각 경계와 codec 설정 |
| codec 데이터 복원, decoded frame 없음 | 디코더 오류와 초기화·참조 데이터 |
| decoded frame 증가, 화면은 정지 | 렌더링, 출력 큐, timestamp 처리 |
| 처음에는 정상, 이후 중단 | keep-alive·timeout, 마지막 송수신 시각, 서버 작업 상태 |

표에서 지금 위치에 맞는 줄을 찾아 다음 관측 지점을 고르면 된다. 디코더가 손상된 데이터를 일부 복구해 낼 수도 있고 캡처가 패킷을 몇 개 놓칠 수도 있으니 카운터 하나만 보고 정상·비정상을 단정하지는 않는다.

서버 내부 상태나 객체 수명이 어긋나서 성공 응답은 내려왔는데 데이터가 안 나오는 경우도 있다. 그쪽 구현 이야기는 [비동기 서버의 수명 관리](/posts/languages-tools/c-cpp/async-server-object-lifetime/)에 따로 적어 뒀다. 이번 JPEG multicast 실패 원인은 추가 캡처를 떠서 확인해야 한다.

:::warning
패킷 캡처 파일에는 인증 헤더나 URI의 계정·query 값, Session 식별자뿐 아니라 실제 영상과 음성까지 그대로 들어갈 수 있다. 공개 글에는 필요한 필드만 비식별화해서 옮기고 원본 캡처를 통째로 첨부하면 안 된다. 암호를 URI나 명령행에 그대로 넣는 예제도 피해야 한다.

RTSPS/TLS나 SRTP로 보호된 구간은 복호화 자료 없이 같은 수준으로 뜯어볼 수 없으니 여기 나온 평문 필터 결과를 그대로 적용하면 안 된다.
:::

## 10. 정리

이번 기록에서 확실히 그은 선은 RTSP 제어 단계는 통과했는데 시험 도구의 프레임 수집은 실패했다는 경계까지다. 패킷 캡처가 없는 상태에서는 그 사이 어느 지점이 원인인지까지 단정할 수 없다.

원인을 좁힐 때는 이 순서를 지켜 나가는 게 낫다.

1. SDP와 `SETUP` 응답을 보고 어떤 트랙을 어디서 받을지 먼저 확인한다.
2. UDP unicast, TCP interleaved, UDP multicast를 갈라 수신 경로를 본다.
3. RTP packet 도착, codec 데이터 복원, 디코딩 단계를 따로 기록한다.
4. 처음부터 안 오는 경우와 일정 시간 뒤 끊기는 경우를 나눠서 본다.

`200 OK`는 그 RTSP 요청이 통과했다는 뜻일 뿐이다. 그 뒤로 화면이 안 뜬다면 먼저 RTP 패킷이 실제로 들어왔는지, 들어왔다면 디코더가 프레임을 제대로 복원했는지부터 차례로 확인하면 된다.

## 참고 자료

- [ONVIF Streaming Specification v26.06](https://www.onvif.org/specs/2606/ONVIF-Streaming-Spec-v2606.pdf)
- [RFC 2326 — RTSP 1.0](https://www.rfc-editor.org/rfc/rfc2326.html)
- [RFC 7826 — RTSP 2.0](https://www.rfc-editor.org/rfc/rfc7826.html)
- [RFC 4566 — SDP](https://www.rfc-editor.org/rfc/rfc4566.html)
- [RFC 3550 — RTP / RTCP](https://www.rfc-editor.org/rfc/rfc3550.html)
- [RFC 2435 — RTP Payload Format for JPEG](https://www.rfc-editor.org/rfc/rfc2435.html)
- [RFC 6184 — RTP Payload Format for H.264 Video](https://www.rfc-editor.org/rfc/rfc6184.html)
- [Wireshark — RTP Streams / Stream Analysis](https://www.wireshark.org/docs/wsug_html_chunked/ChTelRTP.html)
- [FFmpeg — RTSP](https://ffmpeg.org/ffmpeg-protocols.html#rtsp)
