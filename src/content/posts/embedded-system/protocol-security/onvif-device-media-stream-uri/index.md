---
title: "[ONVIF] 03. Device/Media Service를 호출해 스트림 URI 얻기"
published: 2026-09-01
description: "Device Service의 GetServices로 Media Service endpoint를 찾고 GetProfiles와 GetStreamUri를 호출해 RTSP 스트림 URI를 얻기까지의 흐름이다."
image: ""
tags: [ONVIF, Network, IP Camera, SOAP, RTSP, Media Service]
category: "Protocol & Security"
draft: false
---

[2편](/posts/embedded-system/protocol-security/onvif-ws-discovery/)에서 WS-Discovery의 `ProbeMatches`를 받아 Device Service의 `XAddrs`를 뽑는 데까지 봤다. 이제 그 주소에서 출발해 `GetServices`, `GetProfiles`, `GetStreamUri`를 차례로 호출해서 RTSP 스트림 URI를 받아 오는 단계다.

기존 시험 기록에서 직접 확인된 근거는 세 가지다.

- 원문으로 남아 있는 Device Service의 `GetServices` 요청
- 별도 시험 결과에 기록된 Media Service 주소 확인, Media Profile 조회, `GetStreamUri` 성공
- 한 RTP multicast/UDP 시험에서 RTSP `DESCRIBE`, `SETUP`, `PLAY` 단계는 통과했지만 뒤이은 frame 수신은 실패한 결과

다만 `GetServicesResponse`, `GetProfilesResponse`, `GetStreamUriResponse`의 SOAP 원문은 남아 있지 않다. `GetProfiles`와 `GetStreamUri`는 시험 도구에 찍힌 송수신 성공 기록으로 확인했다.

:::note
시험 기록으로 확인한 결과와 공식 명세 내용은 확실히 갈라 적는다. 아래 나오는 SOAP 응답 XML은 ONVIF 공식 WSDL에 맞춰 만든 예제고 주소와 token도 문서용 값으로 치환했다.
:::

## 시리즈 구성

- [1편: ONVIF의 역할과 전체 구조 이해하기](/posts/embedded-system/protocol-security/onvif-introduction/)
- [2편: WS-Discovery로 같은 네트워크의 ONVIF 장치 찾기](/posts/embedded-system/protocol-security/onvif-ws-discovery/)
- 3편: Device/Media Service를 호출해 스트림 URI 얻기 — 현재 글
- [4편: RTSP 세션과 RTP frame 수신 경계 확인하기](/posts/embedded-system/protocol-security/onvif-rtsp-rtp-frame-boundary/)

## 1. 이번 글의 완료 조건

전체 흐름을 단순하게 그리면 이렇게 이어진다.

```text
Device Service XAddr
        |
        | GetServices
        v
Media 또는 Media2 Service XAddr
        |
        | GetProfiles
        v
Media Profile + profile token
        |
        | GetStreamUri
        v
RTSP stream URI
        |
        | DESCRIBE -> SETUP -> PLAY
        v
RTP/RTCP media packets
```

여기서 끊는 지점은 장치가 돌려준 RTSP URI를 받아 내는 데까지다. URI를 손에 쥔 다음에야 영상 세션을 열 수 있고 그 뒤로도 RTSP 세션 설정과 RTP/RTCP 수신, codec 처리가 따로 남아 있다.

단계마다 확인되는 범위도 다르다.

| 성공한 단계 | 확인할 수 있는 사실 | 아직 확인하지 못한 것 |
| --- | --- | --- |
| `GetServices` | 장치가 지원하는 Service와 endpoint | Media Profile과 stream URI |
| `GetProfiles` | profile token, 그리고 Media1 또는 Media2의 `Type` 요청에 따라 반환된 configuration | 해당 profile의 RTSP 접속 성공 |
| `GetStreamUri` | 선택한 profile과 전송 방식에 쓸 URI | RTSP 인증, SDP, RTP frame 수신 |
| RTSP `PLAY` | RTSP 제어 세션의 재생 요청 수락 | 실제 media packet 도착과 decode 성공 |

이 경계를 안 섞어 둬야 "URI는 받았는데 영상이 안 나온다"는 이슈가 터졌을 때 SOAP·RTSP·RTP 중 어디부터 파야 할지 바로 잡힌다.

## 2. Device Service와 Media Service는 다른 endpoint다

WS-Discovery가 돌려준 `XAddrs`는 일단 Device Service 주소다. 장치 관리는 여기서 시작하고 다른 서비스 요청은 각 서비스에 맞는 주소로 따로 보내야 한다.

```text
http://192.0.2.10/onvif/device_service
```

Device Service의 `GetServices`를 호출하면 장치가 지원하는 Service 목록이 namespace, endpoint, version과 함께 내려온다. `IncludeCapability`는 필수 boolean 값인데 Service 목록만 먼저 볼 거면 `false`로 보내면 된다.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:tds="http://www.onvif.org/ver10/device/wsdl">
  <s:Body>
    <tds:GetServices>
      <tds:IncludeCapability>false</tds:IncludeCapability>
    </tds:GetServices>
  </s:Body>
</s:Envelope>
```

SOAP action은 이 값을 쓴다.

```text
http://www.onvif.org/ver10/device/wsdl/GetServices
```

Media1 Service 항목 하나만 남긴 축약 응답 예시는 이런 모양이다.

```xml
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:tds="http://www.onvif.org/ver10/device/wsdl"
  xmlns:tt="http://www.onvif.org/ver10/schema">
  <s:Body>
    <tds:GetServicesResponse>
      <tds:Service>
        <tds:Namespace>http://www.onvif.org/ver10/media/wsdl</tds:Namespace>
        <tds:XAddr>http://192.0.2.10/onvif/media_service</tds:XAddr>
        <tds:Version>
          <tt:Major>21</tt:Major>
          <tt:Minor>6</tt:Minor>
        </tds:Version>
      </tds:Service>
    </tds:GetServicesResponse>
  </s:Body>
</s:Envelope>
```

`Version`에는 해당 Service 명세 버전이 들어간다. 위 숫자는 응답 구조만 보여 주려고 넣은 예시 값이다.

여기서 챙겨야 할 값은 `Namespace`와 `XAddr` 두 개다.

- `Namespace`를 보고 Media1인지 Media2인지 구분한다.
- 다음 SOAP 요청은 응답에 찍힌 Media Service `XAddr`로 보낸다.
- `/onvif/media_service` 같은 경로를 Client 쪽에서 짐작해서 고정해 두지 않는다.
- scheme, host, port, path를 뜯어서 다시 조립하지 말고 장치가 돌려준 URI 그대로 endpoint로 쓴다.

기존 시험 기록에 남아 있던 `GetServices` 요청도 `IncludeCapability=false`였다. 다만 요청 원문만 남아 있어서 응답 결과까지는 미확인 상태다.

:::note
예전 방식인 `GetCapabilities`로도 구버전 ONVIF Service 주소를 얻을 수는 있지만 하위 호환용 인터페이스다. 임의의 namespace를 쓰는 새 Service까지 빠짐없이 뽑으려면 `GetServices`를 쓰는 쪽이 맞다.
:::

## 3. Media1과 Media2를 먼저 구분한다

ONVIF에는 Media1과 Media2 Service가 둘 다 있다. 이름은 비슷한데 namespace도 다르고 요청 구조도 다르다.

| 구분 | Media1 | Media2 |
| --- | --- | --- |
| namespace | `http://www.onvif.org/ver10/media/wsdl` | `http://www.onvif.org/ver20/media/wsdl` |
| `GetProfiles` | 빈 요청으로 전체 profile과 configuration 반환 | `Token`, `Type`을 선택적으로 지정 |
| `GetStreamUri` 입력 | `StreamSetup` + `ProfileToken` | `Protocol` + `ProfileToken` |
| `GetStreamUri` 출력 | `MediaUri` 구조 | `Uri` 하나 |

기존 시험 기록에서 통과한 흐름은 Media1이었다. 그래서 실제 호출 순서는 우선 Media1 쪽으로 쭉 풀어 가고 Media2는 6절에서 공식 WSDL과 다른 부분만 따로 떼어 적는다.

둘을 섞어 쓰면 바로 꼬인다. 특히 이런 실수는 피해야 한다.

- Media1 endpoint에 Media2 namespace의 body 전송
- Media1에서 받은 token이 Media2에서도 같을 거라고 가정
- Media1의 `StreamSetup` 구조를 Media2 요청에 그대로 사용
- Media2의 `Protocol` 값 규칙을 Media1의 `tt:Protocol`에 그대로 적용

`GetServices`에서 고른 namespace에 맞춰 같은 WSDL의 요청·응답 형식을 끝까지 일관되게 써야 한다.

## 4. GetProfiles로 profile token 얻기

Media Profile은 영상 source, encoder, audio, metadata 같은 media configuration을 하나로 묶어 둔 단위다. 스트림 URI를 요청하려면 이 Profile을 가리키는 profile token이 있어야 한다.

Media1의 `GetProfiles`는 요청 body에 따로 넣을 값이 없다.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:trt="http://www.onvif.org/ver10/media/wsdl">
  <s:Body>
    <trt:GetProfiles />
  </s:Body>
</s:Envelope>
```

SOAP action은 이렇다.

```text
http://www.onvif.org/ver10/media/wsdl/GetProfiles
```

응답에는 `trt:Profiles`가 0개 이상 내려온다. 각 항목에 붙은 `token` 속성이 다음 요청에 넘길 ProfileToken이다.

```xml
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:trt="http://www.onvif.org/ver10/media/wsdl"
  xmlns:tt="http://www.onvif.org/ver10/schema">
  <s:Body>
    <trt:GetProfilesResponse>
      <trt:Profiles token="profile-token-1" fixed="true">
        <tt:Name>Main Stream</tt:Name>
        <!-- VideoSourceConfiguration, VideoEncoderConfiguration 등은 생략 -->
      </trt:Profiles>
      <trt:Profiles token="profile-token-2" fixed="true">
        <tt:Name>Sub Stream</tt:Name>
        <!-- 연결된 configuration은 생략 -->
      </trt:Profiles>
    </trt:GetProfilesResponse>
  </s:Body>
</s:Envelope>
```

여기서 `profile-token-1`은 문서용 값이다. 실제 token은 장치가 정하는 opaque identifier라 문자열 모양만 보고 의미를 붙이면 안 된다.

Profile을 고를 때도 배열 첫 번째 항목이거나 token 이름만 보고 main/sub stream을 짐작하면 위험하다. 실제 응답에 들어 있는 configuration 값을 직접 읽고 용도에 맞는 Profile을 골라야 한다.

- `VideoEncoderConfiguration`의 codec과 해상도
- bitrate, frame rate와 encoding interval
- audio와 metadata configuration의 연결 여부
- multicast configuration이 필요한 경우 그 설정 유무

하나 헷갈리기 쉬운 게 있다. ONVIF Profile S·T·G와 여기서 말하는 Media Profile은 아예 다른 개념이다. 앞의 건 제품이 지원하는 적합성 기능 묶음이고 뒤의 건 장치 하나 안에 들어 있는 stream configuration 묶음이다. `VideoEncoderConfiguration` 자체의 token도 ProfileToken과는 별개 식별자다.

기존 시험 기록에서도 Media Profile 조회는 성공했고 여러 Profile을 순회한 사실까지 확인했다. 다만 SOAP 응답 원문은 남아 있지 않다.

## 5. GetStreamUri로 RTSP URI 얻기

이제 고른 ProfileToken을 Media1의 `GetStreamUri`에 넘긴다. 아래 XML은 호출 구조를 보여 주려고 RTP를 RTSP/TCP interleaved 방식으로 요청한 예시다. 참고로 보존된 실제 시험 기록은 이 예시와 다르게 `RTP-Multicast`와 `UDP` 조합이었다.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:trt="http://www.onvif.org/ver10/media/wsdl"
  xmlns:tt="http://www.onvif.org/ver10/schema">
  <s:Body>
    <trt:GetStreamUri>
      <trt:StreamSetup>
        <tt:Stream>RTP-Unicast</tt:Stream>
        <tt:Transport>
          <tt:Protocol>RTSP</tt:Protocol>
        </tt:Transport>
      </trt:StreamSetup>
      <trt:ProfileToken>profile-token-1</trt:ProfileToken>
    </trt:GetStreamUri>
  </s:Body>
</s:Envelope>
```

SOAP action은 이 값을 쓴다.

```text
http://www.onvif.org/ver10/media/wsdl/GetStreamUri
```

Media1의 `StreamSetup` 조합은 이렇게 읽으면 된다.

| `tt:Stream` | `tt:Protocol` | 의미 |
| --- | --- | --- |
| `RTP-Unicast` | `UDP` | RTP over UDP unicast |
| `RTP-Unicast` | `RTSP` | RTP interleaved over RTSP/TCP |
| `RTP-Unicast` | `HTTP` | RTSP와 RTP를 HTTP/TCP로 tunnel |
| `RTP-Multicast` | `UDP` | RTP over UDP multicast |

`tt:Stream`의 XSD 값은 하이픈이 들어간 `RTP-Unicast`다. `tt:Protocol`에서 `TCP`는 deprecated라 RTSP/TCP를 원하면 `RTSP`를 넣어야 한다.

명세를 단순화한 응답 예시는 이런 모양이다.

```xml
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:trt="http://www.onvif.org/ver10/media/wsdl"
  xmlns:tt="http://www.onvif.org/ver10/schema">
  <s:Body>
    <trt:GetStreamUriResponse>
      <trt:MediaUri>
        <tt:Uri>rtsp://192.0.2.10:554/stream/profile-token-1</tt:Uri>
        <tt:InvalidAfterConnect>false</tt:InvalidAfterConnect>
        <tt:InvalidAfterReboot>false</tt:InvalidAfterReboot>
        <tt:Timeout>PT0S</tt:Timeout>
      </trt:MediaUri>
    </trt:GetStreamUriResponse>
  </s:Body>
</s:Envelope>
```

Media1 명세에서 세 수명 필드는 `false`, `false`, `PT0S`로 잡힌다. ONVIF에서 이 필드의 `PT0S`는 stream URI가 무기한 유효하다는 뜻이다. 첫 연결이나 재부팅, 시간 경과, Profile 변경만으로는 URI를 무효화하지 않는다는 얘기지 Profile을 지우거나 factory reset을 하거나 장치 주소가 바뀐 뒤에도 같은 URI가 유지된다고 넓혀 해석하면 안 된다. URI 수명이랑 RTSP 세션의 keep-alive timeout도 아예 다른 값이다.

URI path 역시 장치마다 제각각이다. 예시처럼 token이 그대로 붙는다고 지레짐작해서 URI를 직접 조립하지 말고 `tt:Uri`로 돌아온 값 전체를 opaque URI로 써야 한다.

## 6. Media2에서는 XML 구조가 달라진다

장치가 Media2 Service를 돌려줬다면 namespace만 `tr2`로 바꾼다고 끝나지 않는다.

우선 Media2의 빈 `GetProfiles`는 모든 Profile의 이름과 token만 내려 주고 configuration 정보는 빼고 준다.

```xml
<tr2:GetProfiles
  xmlns:tr2="http://www.onvif.org/ver20/media/wsdl" />
```

이 요청의 SOAP action은 `http://www.onvif.org/ver20/media/wsdl/GetProfiles`다.

전체 configuration까지 한 번에 받고 싶으면 `Type`에 `All`을 넣으면 된다.

```xml
<tr2:GetProfiles
  xmlns:tr2="http://www.onvif.org/ver20/media/wsdl">
  <tr2:Type>All</tr2:Type>
</tr2:GetProfiles>
```

특정 token 하나만 보려면 선택 필드인 `Token`을 넣고 video encoder 정보만 필요하면 `Type`에 `VideoEncoder`를 지정할 수 있다.

Media2의 `GetStreamUri`는 구조부터 다르다. Media1의 `StreamSetup` 대신 `Protocol` 문자열 하나가 들어간다.

```xml
<tr2:GetStreamUri
  xmlns:tr2="http://www.onvif.org/ver20/media/wsdl">
  <tr2:Protocol>RTSP</tr2:Protocol>
  <tr2:ProfileToken>profile-token-1</tr2:ProfileToken>
</tr2:GetStreamUri>
```

응답도 `Uri` 하나만 내려온다.

```xml
<tr2:GetStreamUriResponse
  xmlns:tr2="http://www.onvif.org/ver20/media/wsdl">
  <tr2:Uri>rtsp://192.0.2.10:554/stream/profile-token-1</tr2:Uri>
</tr2:GetStreamUriResponse>
```

`GetStreamUri`의 SOAP action은 `http://www.onvif.org/ver20/media/wsdl/GetStreamUri`다. Media2 응답에는 Media1에 있던 `InvalidAfterConnect`, `InvalidAfterReboot`, `Timeout` 필드가 없고 Media2 명세에도 reboot flag가 없다.

Media2의 protocol 값은 대소문자를 가린다.

| 값 | 전송 방식 |
| --- | --- |
| `RtspUnicast` | RTSP로 제어하는 RTP/UDP unicast |
| `RtspMulticast` | RTSP로 제어하는 RTP/UDP multicast |
| `RtspsUnicast` | RTSPS와 SRTP를 사용하는 unicast |
| `RtspsMulticast` | RTSPS와 SRTP를 사용하는 multicast |
| `RTSP` | RTP over RTSP/TCP |
| `RtspOverHttp` | RTSP와 RTP의 HTTP(S) tunnel |

이번 기록에서는 Media2의 성공한 SOAP/URI 흐름까지 확인하지는 못했다. 이 절은 Media2 26.06 명세와 WSDL을 대조해서 적어 둔 내용이라 실측 결과로 확대 해석하면 안 된다.

## 7. curl로 SOAP 요청 확인하기

앞의 요청 XML을 각각 `get-services.xml`, `get-profiles.xml`, `get-stream-uri.xml`로 저장해 뒀다면 `curl`로 바로 날려 볼 수 있다. 이때 `MEDIA_XADDR`는 대충 경로를 짐작해서 넣지 말고 첫 요청 응답에서 Media1 namespace와 같이 내려온 `XAddr`를 그대로 써야 한다.

```bash
soap_post() {
  endpoint=$1
  action=$2
  request_file=$3

  curl --fail-with-body --silent --show-error \
    --header "Content-Type: application/soap+xml; charset=utf-8; action=\"${action}\"" \
    --data-binary "@${request_file}" \
    "${endpoint}"
}

DEVICE_XADDR='REPLACE_WITH_DISCOVERED_DEVICE_XADDR'
MEDIA_XADDR='REPLACE_WITH_GETSERVICES_MEDIA_XADDR'

soap_post \
  "${DEVICE_XADDR}" \
  'http://www.onvif.org/ver10/device/wsdl/GetServices' \
  get-services.xml > get-services-response.xml

soap_post \
  "${MEDIA_XADDR}" \
  'http://www.onvif.org/ver10/media/wsdl/GetProfiles' \
  get-profiles.xml > get-profiles-response.xml

soap_post \
  "${MEDIA_XADDR}" \
  'http://www.onvif.org/ver10/media/wsdl/GetStreamUri' \
  get-stream-uri.xml > get-stream-uri-response.xml
```

이 명령은 SOAP body랑 endpoint만 확인하는 최소 예제라 인증 처리는 뺐다. Device Service의 `GetServices`는 `PRE_AUTH` access class라 원래 인증을 요구하지 않는 게 표준이다. 만약 이 요청 자체에서 `401`이나 `403`이 돌아온다면 그냥 흔한 Digest challenge겠거니 넘기지 말고 장치별 access policy나 구현, 중간 proxy부터 확인해야 한다.

반면 Media Service의 `GetProfiles`와 `GetStreamUri`는 `READ_MEDIA` access class다. 보호된 Media 요청이라면 첫 응답으로 `401`과 `WWW-Authenticate` challenge를 받은 뒤 HTTP Digest 인증값을 붙여 다시 보내는 흐름이 정상일 수 있다. Core 26.06은 HTTP Digest가 기본이고 legacy WS-Security UsernameToken을 쓰는 구현이라면 `Nonce`와 `Created`를 꼭 넣고 Client와 Device 간 시간 차이도 같이 봐야 한다.

받아 온 URI에 붙을 때는 RTSP 계층의 인증도 따로 챙겨야 한다.

:::warning
암호를 명령행 인수나 XML 파일, shell history에 그대로 남기면 안 된다. `Authorization`, WS-Security `UsernameToken`, nonce와 digest 값, 실제 stream URI 역시 로그를 공유하기 전에 지우거나 치환해야 한다.
:::

## 8. GetStreamUri 성공은 영상 재생 성공이 아니다

한 multicast/UDP 시험 기록에서 이 경계가 아주 뚜렷하게 드러났다.

1. Media Service 주소 확인이 통과했다.
2. Media Profile 조회도 성공했다.
3. `GetStreamUri`가 성공해서 RTSP URI가 내려왔다.
4. 그 URI로 보낸 RTSP `DESCRIBE`, `SETUP`, `PLAY`가 전부 통과했고 보존된 `PLAY` 응답도 `200 OK`였다.
5. 근데 바로 다음 media frame 수신 단계에서 frame을 받지 못했다.

SOAP 제어 흐름이랑 RTSP 제어 흐름이 다 통과했다고 해서 RTP 데이터가 실제로 들어온 건 아니다.

```text
GetStreamUri PASS
      !=
RTSP session PASS
      !=
RTP packets received
      !=
frames decoded and displayed
```

이 결과는 그 실행에서 어디까지 되고 어디서 막혔는지 경계를 좁혀 주는 근거다. 나중에 별도 환경에서는 관련 시험이 통과했으니 장치가 줄곧 같은 상태였다고 보면 안 된다. 어쨌든 `GetStreamUri`까지 통과했다면 다음으로 뜯어볼 계층은 RTSP와 RTP다. 구체적인 진단 방법은 4편에서 이어간다.

## 9. 단계별 실패 지점 찾기

| 관찰 결과 | 먼저 확인할 것 |
| --- | --- |
| `GetServices`가 `401` 또는 `403` | `PRE_AUTH` 동작과 어긋나므로 장치별 access policy, 구현과 중간 proxy 확인 |
| `GetProfiles` 또는 `GetStreamUri`가 `401` 또는 `403` | `WWW-Authenticate` challenge, Digest·UsernameToken 방식, 권한과 장치 시간 |
| Device Service는 되지만 Media Service 연결 실패 | 반환된 `XAddr`를 그대로 사용했는지, scheme·port·path와 TLS |
| `GetProfiles`가 SOAP Fault | Media1/Media2 endpoint와 namespace를 섞지 않았는지 |
| Profile이 0개 | 장치의 media configuration 상태와 해당 Service 지원 범위 |
| `GetStreamUri`가 Profile 관련 Fault | 다른 Service의 token, 오래된 token, configuration token을 넣지 않았는지 |
| stream setup 관련 Fault | 장치가 요청한 unicast/multicast와 transport 조합을 지원하는지 |

Service endpoint나 token, URI를 임의로 고쳐 넣으면 당장 증상이 바뀌어 보일 수는 있는데 진짜 원인이 가려질 수 있다. 일단 장치가 돌려준 원본 값을 그대로 기록해 두고 값을 바꿔 보는 건 routing 문제나 잘못된 address advertisement를 확인하는 진단 실험으로만 따로 떼는 편이 낫다.

암호화 없는 HTTP 구간이라면 Wireshark에서 이 필터로 SOAP POST부터 건져 볼 수 있다.

```text
http.request.method == "POST"
```

Device Service 경로야 알고 있지만 Media Service 경로는 장치가 내려 주는 값이라 처음부터 URI 문자열 하나로 필터를 좁히면 놓치기 쉽다. HTTPS 구간에서는 endpoint 뒤의 header와 SOAP body가 TLS 안에 들어 있어서 복호화 정보가 없으면 같은 방식으로는 내용을 확인할 수 없다.

## 10. 보안과 기록 정리

Service를 호출하고 stream URI를 기록으로 남길 때는 아래 정보들이 새어 나가지 않게 신경 써야 한다.

- 실제 장치의 내부 IP, hostname과 port
- ONVIF 사용자 이름과 암호
- HTTP `Authorization`과 Digest의 realm, nonce, response, opaque
- WS-Security `UsernameToken`, `Nonce`, `Created`
- 실제 Media Profile과 configuration token
- 인증 정보나 session parameter가 포함될 수 있는 stream URI

될 수 있으면 장치가 지원하는 HTTPS endpoint와 검증 가능한 인증서를 쓰는 게 맞다. SOAP 구간을 HTTPS로 감쌌더라도 돌아온 URI가 `rtsp://`라면 그 뒤 RTSP/RTP 구간의 보호 수준은 따로 따져 봐야 한다. Media2의 `Rtsps*`를 지원하는지도 장치 capability와 Profile 요구사항에 맞춰 확인해 둬야 한다.

여기 나온 `192.0.2.10`은 RFC 5737의 문서용 TEST-NET 주소다. endpoint와 token, 인증값도 전부 설명용 예시다.

## 11. 정리

- Media 요청은 경로를 짐작하지 않고 `GetServices`가 돌려준 `XAddr`로 보낸다.
- Media1의 `GetProfiles` 응답에서 ProfileToken을 뽑고 각 token에 붙은 configuration을 확인해서 stream을 고른다.
- Media1과 Media2는 namespace는 물론이고 `GetProfiles`·`GetStreamUri`의 XML 구조와 protocol 값도 다르다.
- ProfileToken과 stream URI는 장치가 준 값을 그대로 쓰며 Client가 token이나 URI path를 임의로 조립하지 않는다.
- `GetStreamUri`가 통과했다면 이어서 영상이 실제로 재생되는지 확인한다. 8절의 multicast/UDP 시험에서는 RTSP `PLAY`까지 통과하고도 frame 수신은 실패했다.

다음 글에서는 이렇게 받은 URI로 RTSP `DESCRIBE`, `SETUP`, `PLAY`를 보내 보고 RTP 패킷이 들어온 시점과 영상 프레임을 복원한 시점을 각각 갈라서 확인한다.

## 참고 자료

- [ONVIF Core Specification v26.06](https://www.onvif.org/specs/2606/ONVIF-Core-Spec-v2606.pdf)
- [ONVIF Device Management WSDL](https://www.onvif.org/ver10/device/wsdl/devicemgmt.wsdl)
- [ONVIF Media Service Specification v24.12](https://www.onvif.org/specs/2412/ONVIF-Media-Service-Spec-v2412.pdf)
- [ONVIF Media Service WSDL](https://www.onvif.org/ver10/media/wsdl/media.wsdl)
- [ONVIF Media2 Service Specification v26.06](https://www.onvif.org/specs/2606/ONVIF-Media2-Service-Spec-v2606.pdf)
- [ONVIF Media2 Service WSDL](https://www.onvif.org/ver20/media/wsdl/media.wsdl)
- [ONVIF Streaming Specification v26.06](https://www.onvif.org/specs/2606/ONVIF-Streaming-Spec-v2606.pdf)
- [ONVIF XML Schema](https://www.onvif.org/ver10/schema/onvif.xsd)
- [RFC 5737 - IPv4 Address Blocks Reserved for Documentation](https://www.rfc-editor.org/rfc/rfc5737.html)
