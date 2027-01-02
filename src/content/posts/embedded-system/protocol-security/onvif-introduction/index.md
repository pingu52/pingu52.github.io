---
title: "[ONVIF] 01. ONVIF란? IP 카메라 표준의 구조 이해하기"
published: 2026-08-18
description: "ONVIF가 풀려는 문제부터 Device/Client, WS-Discovery, SOAP, RTSP/RTP, ONVIF Profile이 어떻게 엮이는지 공식 문서를 기준으로 정리했다."
image: ""
tags: [ONVIF, Network, IP Camera, WS-Discovery, SOAP, RTSP]
category: "Protocol & Security"
draft: false
---

IP 카메라를 공부하다 보면 ONVIF와 RTSP가 거의 세트로 따라다닌다. 처음 보면 둘 다 영상 받아 오는 프로토콜 같지만 실제 맡은 역할은 꽤 다르다.

- ONVIF는 제조사가 다른 IP 기반 보안 장치와 클라이언트가 서로 붙을 수 있게 정해 둔 인터페이스 표준 모음이다.
- RTSP는 스트리밍 세션을 열고 제어하는 프로토콜이다.
- 실제 영상·음성·메타데이터는 주로 RTP로 전달된다.

실습에 들어가기 전에 ONVIF가 어디까지를 표준화하는지, 카메라를 찾고 스트림을 받기까지 어떤 기술이 이어지는지 먼저 뼈대부터 잡아 둔다.

:::note
ONVIF 공식 문서를 읽고 정리한 개념편이다. 아직 실제 장치 호출이나 패킷 캡처로 검증한 내용은 넣지 않았다. 예제 메시지와 장치별 차이는 뒤이은 실습편에서 직접 확인할 예정이다.
:::

## 시리즈 구성

- 1편: ONVIF의 역할과 전체 구조 이해하기 — 현재 글
- [2편: WS-Discovery로 같은 네트워크의 ONVIF 장치 찾기](/posts/embedded-system/protocol-security/onvif-ws-discovery/)
- [3편: Device/Media Service를 호출해 스트림 URI 얻기](/posts/embedded-system/protocol-security/onvif-device-media-stream-uri/)
- [4편: RTSP 세션과 RTP frame 수신 경계 확인하기](/posts/embedded-system/protocol-security/onvif-rtsp-rtp-frame-boundary/)

## 1. ONVIF가 필요한 이유

IP 카메라와 VMS(Video Management System), NVR(Network Video Recorder)이 전부 같은 제조사 제품이라면 제조사 전용 API만으로도 충분히 붙일 수 있다.

문제는 서로 다른 제조사 제품을 섞어 쓰려 할 때 생긴다.

- 카메라를 네트워크에서 찾는 법
- 제조사·모델·지원 기능을 조회하는 법
- 영상 해상도와 인코더 설정을 확인하는 법
- 스트림 주소를 받아 오는 법
- PTZ(Pan/Tilt/Zoom)를 제어하는 법
- 움직임 감지 같은 이벤트를 받는 법

이게 제조사마다 죄다 다르면 VMS나 NVR 쪽에서 제조사별 코드를 따로 짜 넣어야 한다. ONVIF는 IP 기반 물리 보안 제품 사이의 통신 인터페이스를 표준으로 묶어 이런 부담을 줄여 준다.

2008년에 Axis Communications, Bosch Security Systems, Sony Corporation이 함께 세운 포럼이다. 지금은 네트워크 비디오뿐 아니라 출입 통제와 분석 메타데이터 영역까지 범위가 넓어졌다.

여기서 표준을 정의해 두면 그걸 구현한 Device와 Client가 공통된 방식으로 통신할 수 있다.

## 2. ONVIF가 표준화하는 것과 하지 않는 것

ONVIF는 네트워크 경계에서 Device와 Client가 주고받는 요청, 응답, 데이터 형식을 정의한다.

| 구분 | 내용 |
| --- | --- |
| ONVIF가 정의하는 것 | 장치 발견, 장치 정보와 기능 조회, 미디어 설정, 스트림 URI 조회, PTZ, 이벤트, 녹화 검색과 제어 등의 네트워크 인터페이스 |
| ONVIF가 재사용하는 것 | XML, SOAP, WSDL, HTTP, WS-Discovery, RTSP, RTP 등 기존 표준 |
| ONVIF가 보장하지 않는 것 | 화질과 성능 같은 제품 품질, 모든 제조사 확장 기능, 설치 환경 전체의 보안성 |

제품마다 지원하는 ONVIF 기능이 다르다. 어떤 ONVIF Profile을 지원하는지, 필요한 기능이 그 Profile의 필수 항목인지 조건부 항목인지까지 따져 봐야 한다.

:::warning
ONVIF 적합성은 상호 운용을 위한 인터페이스 범위만 말해 준다. 제품 자체의 화질과 안정성, 보안 수준은 따로 평가해야 한다.
:::

## 3. Device와 Client

ONVIF에서는 요청을 보내는 쪽이 Client, 받아서 처리하는 쪽이 Device다.

- **Device**: ONVIF Service를 내주는 쪽이다. IP 카메라나 비디오 인코더가 대표적이다.
- **Client**: Device의 Service를 호출하는 쪽이다. VMS, NVR, 관리 프로그램 등이 여기 들어간다.

ONVIF Core Specification에서도 Device를 Service Provider, Client를 Service Requester라고 부른다. Client가 정해진 형식으로 요청을 보내면 Device가 자기 정보와 기능, 설정값을 돌려주는 식이다.

장치 관리의 첫 진입점은 Device Service다. 현재 Core Specification은 Device Service 경로를 이렇게 고정해 둔다.

```text
/onvif/device_service
```

실제로 붙을 때는 WS-Discovery 응답이나 미리 알고 있던 주소에서 scheme, IP, port까지 포함한 전체 endpoint를 얻어 접근한다.

```text
http://<device-address>:<port>/onvif/device_service
```

Device Service에서는 장치 정보와 네트워크·시스템 설정을 다룬다. 장치가 지원하는 다른 Service 목록도 여기서 `GetServices`나 `GetCapabilities` 연산으로 확인할 수 있다.

## 4. 하나의 프로토콜이 아니라 여러 표준의 조합

ONVIF가 처음에 잘 안 잡히는 건 통신 과정 전체가 프로토콜 하나로 끝나지 않아서다. 단계마다 기존 표준을 따로 가져다 쓴다.

| 기술 | ONVIF에서의 주요 역할 |
| --- | --- |
| WS-Discovery | 네트워크에서 Device와 Service endpoint 발견 |
| XML | 요청과 응답 데이터 표현 |
| SOAP | 구조화된 Web Service 메시지 전달 |
| WSDL | Service가 제공하는 연산과 메시지 형식 기술 |
| HTTP/HTTPS | 장치 관리와 미디어 설정 메시지의 전송 기반 |
| RTSP | 스트리밍 세션 설정과 재생 제어 |
| RTP/RTCP | 영상·음성·메타데이터 전송과 제어 정보 교환 |

Core Specification은 장치 발견과 장치 관리, 이벤트 프레임워크를 다룬다. 미디어 설정이나 PTZ, Imaging, Analytics, Recording 같은 기능은 각자 별도의 Service Specification으로 나뉜다.

먼저 Device가 지원하는 Service를 확인하고 목적에 맞는 연산을 차례로 호출하는 구조다.

## 5. 장치를 찾는 WS-Discovery

처음 붙이는 카메라의 IP 주소를 모른다면 Client가 일단 장치를 찾아야 한다. ONVIF는 이 장치 발견 단계에 WS-Discovery를 쓴다.

WS-Discovery의 ad hoc mode에서는 Client가 UDP multicast로 `Probe` 메시지를 보내고 조건에 맞는 Device가 `ProbeMatch`로 응답한다. IPv4 multicast 주소와 port는 정해져 있다.

```text
239.255.255.250:3702/UDP
```

발견 과정에서 주로 오가는 메시지는 다섯 가지다.

- `Hello`: Device가 네트워크에 참여했음을 알림
- `Probe`: Client가 조건에 맞는 Device를 검색
- `ProbeMatch`: 검색 조건에 맞는 Device가 자신의 endpoint 정보를 응답
- `Resolve`: endpoint reference에 해당하는 주소를 요청
- `Bye`: Device가 네트워크를 떠남을 알림

ONVIF Device는 discoverable mode일 때 `Probe`를 받아 조건이 맞으면 Device Service에 접근할 주소를 `XAddrs`에 담아 돌려준다.

:::note
WS-Discovery의 IPv4 검색 요청은 multicast로 나간다. 라우터나 VLAN 경계를 넘어 multicast가 그대로 전달된다고 장담할 수 없다. IP 통신은 되는데 자동 검색만 안 되는 상황은 따로 떼어 봐야 한다.
:::

## 6. SOAP와 WSDL로 장치를 제어한다

Device를 찾고 나면 이제 장치 정보를 읽거나 설정을 바꿔야 한다. ONVIF의 관리·설정 인터페이스는 Web Services 규격을 따른다.

- **XML**: 데이터를 표현한다.
- **SOAP**: 요청과 응답을 Envelope, Header, Body 구조에 담아 주고받는다.
- **WSDL**: 쓸 수 있는 연산과 각 메시지 형식을 기술한다.

예를 들어 Client가 Device의 제조사·모델·펌웨어 정보를 알고 싶으면 Device Service의 `GetDeviceInformation` 연산을 호출할 수 있다. 지원하는 Service 목록을 보려면 `GetServices`를 쓰면 된다.

Service마다 맡은 역할이 따로 나뉜다.

| Service | 역할 예시 |
| --- | --- |
| Device | 장치 정보, 네트워크, 시스템, 보안, Service 탐색 |
| Media / Media2 | 영상·음성 source와 encoder 설정, Media Profile, 스트림 URI |
| Imaging | 밝기, 색상, 노출 등 영상 센서 설정 |
| PTZ | Pan, Tilt, Zoom 제어 |
| Event | 이벤트 구독과 알림 수신 |
| Recording / Search / Replay | 녹화 제어, 검색, 재생 |
| Analytics | 영상 분석 기능과 규칙 설정 |

장치마다 지원하는 Service와 선택 기능은 다를 수 있다. 특정 endpoint나 연산이 늘 있을 거라고 짐작하기보다 Device가 응답한 Service와 capability를 보고 다음 요청을 맞춰야 한다.

## 7. 스트림 URI를 얻기까지의 흐름

IP 카메라 영상을 받기까지의 대표 흐름을 단순하게 그려 보면 이런 순서로 이어진다.

```text
Client                                                   Device
  |                                                         |
  | -- Probe (WS-Discovery multicast) ---------------------> |
  | <- ProbeMatch + Device Service XAddr ------------------- |
  |                                                         |
  | -- GetServices / GetCapabilities (SOAP) --------------> |
  | <- Media 또는 Media2 Service endpoint ----------------- |
  |                                                         |
  | -- GetProfiles (SOAP) --------------------------------> |
  | <- Media Profile과 profile token ----------------------- |
  |                                                         |
  | -- GetStreamUri(profile token, transport) ------------> |
  | <- rtsp://... 또는 지원되는 stream URI ---------------- |
  |                                                         |
  | == RTSP session control / RTP media stream ============ |
```

다섯 단계로 나눠 볼 수 있다.

1. WS-Discovery로 Device Service endpoint를 찾는다.
2. Device Service에서 장치가 지원하는 Service와 capability를 확인한다.
3. Media 또는 Media2 Service에서 쓸 Media Profile을 조회한다.
4. 고른 Media Profile의 token으로 `GetStreamUri`를 호출한다.
5. 돌려받은 URI에 RTSP 등으로 붙어 스트리밍 세션을 시작한다.

전체 그림을 잡기 위한 대표 흐름일 뿐이다. 실제 호출에서는 장치 인증이나 지원 Profile, Media와 Media2의 차이, transport 설정에 따라 요청 내용이 달라질 수 있다.

## 8. ONVIF와 RTSP는 무엇이 다른가

ONVIF와 RTSP를 같은 층위에서 경쟁하는 기술로 보면 전체 흐름이 꼬인다.

### ONVIF

- 장치를 찾는다.
- 장치가 지원하는 기능을 조회한다.
- 미디어·PTZ·이벤트 같은 설정과 제어 인터페이스를 맡는다.
- Media Service로 Client가 쓸 stream URI를 요청할 수 있다.

### RTSP

- 받은 URI로 스트리밍 세션을 연다.
- `DESCRIBE`, `SETUP`, `PLAY`, `PAUSE`, `TEARDOWN` 같은 메서드로 세션을 제어한다.
- 실제 영상 데이터는 보통 RTP로 오간다.

RTSP 주소를 이미 알고 있다면 굳이 ONVIF를 거치지 않고 영상만 바로 재생할 수도 있다. 근데 그렇게만 붙이면 장치 자동 발견, capability 조회, 표준화된 미디어 설정, PTZ와 이벤트 같은 ONVIF 기능은 별개의 문제로 남는다.

**ONVIF로 장치와 스트림 정보를 얻고 RTSP로 재생을 제어한 뒤 RTP로 미디어 데이터를 받는다.**

## 9. ONVIF Profile은 기능 호환성의 기준이다

ONVIF Specification 전체 범위는 꽤 넓다. 모든 Device와 Client에 전체 기능을 다 구현하라고 요구하면 현실적으로 서로 맞추기 어렵다.

그래서 나온 게 ONVIF Profile이다. 특정 사용 사례에 필요한 기능만 고정된 집합으로 묶어 둔다. Profile 안에는 필수 기능과 조건부 기능이 나뉘어 있고 Device와 Client가 같은 Profile의 대응 요구사항을 구현했을 때 그 범위 안에서 상호 운용을 기대할 수 있다.

IP 비디오 쪽을 보다 보면 주로 네 가지 Profile을 자주 마주친다.

| Profile | 주요 목적 |
| --- | --- |
| Profile S | 기본 영상 스트리밍과 설정, 지원 장치의 PTZ·audio in·multicast·relay output |
| Profile T | H.264/H.265 기반 고급 영상 스트리밍, imaging, motion/tampering event, metadata, 양방향 audio 등 |
| Profile G | 장치 또는 네트워크의 edge storage 녹화, 검색과 재생 제어 |
| Profile M | 분석용 metadata와 event, object classification, analytics와 MQTT 연계 |

2026년 8월 기준으로 Profile S는 지원 종료(deprecation) 절차가 진행 중이다. 2027년 3월 31일 이후에는 제조사가 새 제품이나 새 firmware/software version을 Profile S 적합 제품으로 제출할 수 없다.

이미 배포된 Profile S 시스템이 바로 영향을 받는 건 아니다. ONVIF 설명에 따르면 기존 시스템 동작에는 영향이 없고 등록된 특정 software/firmware version의 적합성도 제조사가 선언을 철회하기 전까지 그대로 유지된다. 다만 지원 종료 배경이 현재 권고에 맞지 않는 username token authentication인 만큼 새 제품이나 구현을 따져 볼 때는 Profile T와 TLS/HTTPS 같은 보안 기능도 같이 챙겨야 한다.

접근 통제 영역에는 Profile A, C, D도 있지만 네트워크 비디오 개념만 다루는 여기서는 빼 둔다.

### Profile과 Add-on

Profile은 독립적인 제품 기능을 이루는 고정된 요구사항 집합이다. 반면 Add-on은 특정 사용 사례를 덧붙이는 더 작은 기능 묶음이고 Add-on 적합성을 주장하려면 기본적으로 하나 이상의 ONVIF Profile에도 적합해야 한다.

하위 호환성을 지키려고 고정되는 Profile과 달리 Add-on은 버전을 두고 기술 변화에 맞춰 갱신될 수 있다는 차이도 있다.

## 10. ONVIF Profile과 Media Profile은 다르다

ONVIF 문서를 읽다 보면 가장 먼저 헷갈리는 말이 바로 Profile이다. 이름만 같을 뿐 가리키는 대상이 다르다.

| 용어 | 의미 | 예시 |
| --- | --- | --- |
| ONVIF Profile | 제품 간 기능 호환성을 정의한 요구사항 집합 | Profile S, T, G, M |
| Media Profile | 한 Device 안에서 stream 구성을 묶은 설정 단위 | video source, encoder, audio, PTZ, analytics configuration의 조합 |

Media Profile에는 장치 capability에 따라 video source, encoder, audio, PTZ, analytics, metadata configuration 등이 묶여 들어간다. Client는 `GetProfiles`로 이 목록을 받아 온 뒤 원하는 Media Profile의 token을 `GetStreamUri`에 넘겨 그 구성의 stream URI를 요청한다.

예를 들어 카메라 한 대가 이런 식으로 여러 Media Profile을 내줄 수 있다.

- 고해상도 main stream용 Media Profile
- 낮은 bitrate의 sub stream용 Media Profile
- metadata와 analytics configuration이 포함된 Media Profile

제품이 ONVIF Profile T나 M에 적합한지는 따로 확인한다. 제품 적합성 Profile과 장치 내부의 stream configuration은 반드시 갈라놓고 봐야 한다.

## 11. “ONVIF 지원”을 볼 때 확인할 것

제품이나 소프트웨어의 ONVIF 지원 여부를 따질 때는 이 순서로 확인하는 게 덜 헷갈린다.

1. Device인지 Client인지 먼저 구분한다.
2. 지원한다고 밝힌 ONVIF Profile을 확인한다.
3. ONVIF Conformant Products 목록에서 정확한 제품이 맞는지 찾아본다.
4. 필요한 기능이 해당 Profile에서 필수인지 조건부인지 따져 본다.
5. 실제 환경에서는 장치 검색, 인증, Service 조회, stream 연결을 각각 따로 검증한다.

제조사가 적어 둔 “ONVIF compatible”이라는 문구만으로 공식 Profile conformant product라고 단정할 수는 없다. ONVIF 공식 설명에 따르면 Profile 적합성을 주장하려는 제품은 ONVIF test tool을 통과해야 하고 회원사가 정해진 적합성 절차에 따라 등록까지 마쳐야 한다.

같은 ONVIF Profile에 적합하더라도 제품 조합에 따라 제조사 고유 기능의 동작은 달라질 수 있다. Profile이 정한 범위와 실제로 필요한 기능의 교집합을 짚어 봐야 한다.

## 12. 정리

- ONVIF는 IP 기반 물리 보안 제품이 서로 연동하도록 정한 네트워크 인터페이스 명세 모음이다.
- Device는 Service를 내주고 Client는 정해진 Web Service 연산으로 이를 호출한다.
- WS-Discovery로 Device를 찾고 SOAP/WSDL Service로 장치와 미디어를 설정한다.
- RTSP는 streaming session을 제어하고 실제 media는 주로 RTP로 전달된다.
- ONVIF Profile은 제품의 기능 호환 범위를 뜻하고 Media Profile은 Device 내부의 stream configuration 묶음이다.
- ONVIF 적합성만으로는 제품 품질이나 시스템 전체의 보안을 보장하지 않는다.

다음 글에서는 WS-Discovery Probe를 보내고 `ProbeMatch` 응답에서 Device Service 주소를 찾는 과정을 다룬다.

## 참고 자료

- [ONVIF - Our Mission](https://www.onvif.org/about/mission/)
- [ONVIF Core Specification v26.06](https://www.onvif.org/specs/core/ONVIF-Core-Specification.pdf)
- [ONVIF Network Interface Specifications](https://www.onvif.org/profiles-specifications-new/)
- [ONVIF Profiles, Add-ons and Specifications](https://www.onvif.org/profiles-add-ons-specifications/)
- [ONVIF Profiles](https://www.onvif.org/profiles/)
- [ONVIF Profile S](https://www.onvif.org/profiles/profile-s/)
- [ONVIF Profile S Deprecation Q&A](https://www.onvif.org/profiles/profile-s/profile-s-deprecation-qna/)
- [ONVIF Profile T](https://www.onvif.org/profiles/profile-t/)
- [ONVIF Profile G](https://www.onvif.org/profiles/profile-g/)
- [ONVIF Profile M](https://www.onvif.org/profiles/profile-m/)
- [ONVIF Media Service Specification](https://www.onvif.org/specs/srv/media/ONVIF-Media-Service-Spec.pdf)
- [ONVIF Streaming Specification v26.06](https://www.onvif.org/specs/stream/ONVIF-Streaming-Spec.pdf)
- [OASIS WS-Discovery 1.1](https://docs.oasis-open.org/ws-dd/discovery/1.1/os/wsdd-discovery-1.1-spec-os.html)
