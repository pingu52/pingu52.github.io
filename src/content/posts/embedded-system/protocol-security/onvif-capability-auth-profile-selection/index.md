---
title: "[ONVIF] 05. nginx 전환 후 Media Profile 오류와 인증 처리 추적"
published: 2026-10-07
description: "nginx 전환 뒤 ONVIF DTT에서 난 Media Profile 오류를 쫓아간 기록이다. AAC 옵션과 이전 통과본을 비교하고 GetServiceCapabilities의 PRE_AUTH 인증 처리까지 확인했다."
image: ""
tags: [ONVIF, nginx, HTTP, Authentication, Debugging]
category: "Protocol & Security"
draft: false
---

Appweb에서 nginx로 웹 서버를 바꾸고 ONVIF DTT를 돌렸더니 전에 통과하던 시험에서 실패가 났다. 오디오 쪽 항목이 여러 개였고 오류 메시지도 비슷했다.

```text
Cannot find nor create Media Profile to run the test
```

시험에 쓸 Media Profile을 찾지도 못하고 만들지도 못했다는 얘기다. 근데 웹 서버만 바꿨는데 왜 뜬금없이 미디어 프로파일 쪽에서 터질까?

처음엔 AAC 옵션을 의심했다. 막상 전에 통과했던 소스랑 비교하고 로그를 다시 훑어보니 훨씬 앞에서 capability 조회가 인증 오류로 막히고 있었다. 2026년 9월에 이 원인을 쫓아갔던 기록이다.

## 시험 도구의 요청은 어디로 가는가

DTT(Device Test Tool)는 장치에 ONVIF 요청을 날려 응답과 동작을 검사하는 도구다. 여기서 Media Profile은 영상 소스나 인코더 같은 미디어 설정을 묶어 둔 구성이다. AAC 오디오 시험을 돌리려면 당연히 그 조건에 맞는 프로파일이 준비돼야 한다.

장치 기능을 미리 확인하는 요청도 따로 있다. `GetServiceCapabilities`는 각 서비스가 뭘 지원하는지 뽑아 오는 요청이다. 실제 미디어 구성을 읽는 요청이랑 역할은 다르지만 시험 도구가 장치를 파악하려면 둘 다 필요하다.

이번에 본 nginx 경로에서는 ONVIF 요청이 이 순서로 흘렀다.

```text
DTT
  → nginx: HTTP 요청 수신
  → FastCGI 브리지: ONVIF 요청을 내부 처리부로 전달
  → 내부 ONVIF 처리부: 요청의 인증 여부 판단 및 서비스 실행
```

웹 서버가 요청을 받았다고 끝이 아니다. 내부 서비스가 어떻게 처리했는지도 따로 봐야 한다. 앞단 브리지가 그냥 넘긴 요청도 내부 인증 처리에서 걸려 막힐 수 있다. 이 길을 먼저 머릿속에 그려 두고 로그를 봐야 HTTP 상태 코드랑 SOAP 응답을 같이 확인해야 한다는 게 바로 보인다.

## 1. AAC 옵션이 빠진 것은 맞았다

깨진 시험들에는 공통점이 있었다. 다 AAC 오디오를 요구하는 항목이었다.

근데 `GetAudioEncoderConfigurationOptions` 응답을 열어 보니 `PCMU` 하나만 들어 있었다. 옵션 부분만 남기고 namespace 접두어만 다듬으면 이런 모양이다.

```xml
<tr2:Options xmlns:tr2="http://www.onvif.org/ver20/media/wsdl"
             xmlns:tt="http://www.onvif.org/ver10/schema">
  <tt:Encoding>PCMU</tt:Encoding>
  <tt:BitrateList>
    <tt:Items>64</tt:Items>
  </tt:BitrateList>
  <tt:SampleRateList>
    <tt:Items>8</tt:Items>
  </tt:SampleRateList>
</tr2:Options>
```

AAC 시험을 돌려야 하는데 고를 수 있는 코덱이 PCMU뿐이면 맞는 프로파일을 못 만들 수도 있다. 프로파일 목록 조회나 구성 추가 요청 자체는 멀쩡히 통과하고 있었다. 그래서 요청이 깨졌다기보다 시험 조건에 맞는 코덱 조합이 없는 쪽을 먼저 의심했다.

소스에도 플랫폼에 따라 AAC를 옵션에서 빼는 조건이 들어가 있었다. 여기까지만 보면 그냥 이 조건만 풀면 끝날 것 같았다.

근데 전에 통과했던 커밋을 열어 보니 똑같은 조건이 거기에도 있었다.

관련 Media 파일들을 비교해 봤더니 내용도 해시도 완전히 같았다. AAC 옵션이 왜 빠졌는지는 알았는데 정작 전에 통과하던 시험이 왜 이번에 실패했는지는 설명이 안 됐다. 그래서 AAC를 넣는 수정은 일단 접어 두고 요청이 넘어가는 길목부터 보기로 했다.

## 2. 이전 통과본과 비교한 뒤 사전 단계를 봤다

개별 시험 실패 로그만 파고들다가 앞쪽 사전 단계 경고를 뒤늦게 발견했다. `DEFINE FEATURES`가 아예 실패해 있었다. DTT가 장치 지원 기능을 훑어보는 첫 단계다.

경고 내용을 보니 Recording·Search·Replay 서비스의 capability를 못 가져왔다고 떠 있었다. Search랑 Replay 상세 응답을 까 보니 둘 다 똑같은 에러가 찍혀 있었다.

```text
요청: GetServiceCapabilities
HTTP: 400 Bad Request
SOAP Fault: ter:NotAuthorized
Reason: Sender not authorized
```

Media Profile 오류랑은 아예 다른 요청에서 인증 오류가 터지고 있었다.

실패한 요청은 capability 조회였고 원인도 인증이었다. 여기서 AAC 인코더 옵션을 아무리 붙여 봤자 이 인증 오류는 안 없어진다. 그래서 프로파일 구성 쪽은 멈추고 기능 조회 경로로 방향을 틀었다.

코드랑 응답을 나란히 놓고 보니 FastCGI 브리지와 내부 ONVIF 처리부의 기준이 서로 어긋나 있었다. 브리지는 `GetServiceCapabilities`를 인증 없이 넘겨도 되는 요청으로 봤다. 근데 내부 인증 허용 목록에는 Media2·Recording·Search·Replay의 해당 요청이 빠져 있었다.

앞에서는 그냥 통과시켜 놓고 뒤에서 막고 있었던 거다.

## 3. 두 웹 서버 경로의 인증 응답이 달랐다

두 웹 서버 경로를 비교해 보니 인증을 처리하는 순서 자체가 달랐다. 당시 구현 흐름을 줄여 놓으면 이렇다.

```text
Appweb 경로
인증 정보 없이 요청
  → 401 응답으로 인증 요구
  → 클라이언트가 인증 정보를 붙여 재요청
  → capability 응답

nginx 경로
인증 정보 없이 요청
  → FastCGI 브리지가 내부로 전달
  → 내부 ONVIF 처리부에서 인증 정보가 없다고 거부
  → 400 응답 + NotAuthorized
```

Appweb 쪽에는 첫 요청에서 인증을 다시 시도하게 유도하는 경로가 있었다. 반면 nginx 쪽은 브리지가 요청을 그대로 넘겼고 내부에서 바로 거부했다. 원래부터 있던 허용 목록 누락이 웹 서버를 바꾸면서 아예 다른 에러 응답으로 튀어나온 셈이다.

HTTP 인증을 요구하는 `401` 응답에는 `WWW-Authenticate` challenge가 붙어야 한다. 그래야 클라이언트가 그걸 보고 인증 정보를 붙여 다시 요청할 수 있다. `400` 응답 본문에 `NotAuthorized`가 적혀 있다고 클라이언트가 똑같이 재시도해 주진 않는다. [RFC 9110 §15.5.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.2)

그럼 nginx에서도 똑같이 `401`을 내려 주면 해결일까? 그 전에 이 요청의 규격부터 확인해야 했다.

## 4. 응답 코드를 바꾸기 전에 접근 등급을 확인했다

ONVIF는 요청마다 접근 등급을 나눈다. 그중 `PRE_AUTH`는 사용자 인증 없이 열어 두는 등급인데 Media2의 `GetServiceCapabilities`가 딱 여기 들어간다. [ONVIF Core 26.06 §5.9.4.3](https://www.onvif.org/specs/2606/ONVIF-Core-Spec-v2606.pdf), [Media2 26.06 §5.14](https://www.onvif.org/specs/2606/ONVIF-Media2-Service-Spec-v2606.pdf)

Recording Control과 Replay Control의 같은 요청도 마찬가지로 `PRE_AUTH`다. Replay는 2026년 6월 명세 목록에서 연결해 주는 21.12 문서를 보고 확인했다. [Recording Control 26.06 §5.25](https://www.onvif.org/specs/2606/ONVIF-RecordingControl-Service-Spec-v2606.pdf), [Replay Control 21.12 §5.5](https://www.onvif.org/specs/2112/ONVIF-Replay-Service-Spec-v2112.pdf)

그렇다면 이 요청은 앞단이든 내부 처리부든 둘 다 인증 없이 통과하게 맞춰야 한다. Appweb 때 인증 거치고 성공했다고 기존 방식이 규격에 맞았던 건 아닌 셈이다.

허용 목록을 손볼 때는 서비스 구분도 같이 봐야 한다. Media2랑 Replay 모두 `GetServiceCapabilities`라는 같은 이름을 쓰지만 namespace가 다르다.

```text
Media2: http://www.onvif.org/ver20/media/wsdl
Replay: http://www.onvif.org/ver10/replay/wsdl
```

operation 이름만 보고 한 군데만 고치면 다른 서비스 처리가 빠질 수 있다. 그렇다고 `/onvif/` 경로 전체를 인증 없이 열어 버리면 원래 인증이 필요한 요청까지 뚫릴 위험이 있다. 고쳐야 할 자리는 각 서비스의 capability 요청을 정확히 가려내고 접근 등급을 판별하는 코드였다.

다시 검증할 때도 이 선을 지켜야 한다. 해당 `PRE_AUTH` 요청은 인증 정보 없이 정상 응답이 나와야 하고 인증이 필요한 나머지 요청은 계속 막혀 있어야 한다. capability 조회 하나 넘기자고 전체 인증 검사를 빼면 수정 범위가 아예 달라진다.

## 5. 확인한 문제와 남은 검증

인증 허용 목록이 어긋난 것과 Search·Replay에서 `NotAuthorized`가 떨어지는 건 확인했다. 다만 이것만으로 AAC 시험이 왜 선택됐는지까지 바로 확정할 수는 없었다.

DTT 26.06의 기능 판별 문서에는 필요한 응답을 못 받으면 해당 기능을 `UNDEFINED`로 두는 규칙이 있다. 정상 응답을 받아서 미지원으로 판정한 상태랑 조회 자체가 깨져서 지원 여부를 모르는 상태를 따로 가르는 구조다.

당시 실행 로그가 부족해서 Media2 AAC의 최종 기능값이 뭐로 잡혔는지는 확인이 안 됐다. capability 조회 실패가 시험 선택에 영향을 줬을 여지는 남지만 Search·Replay 인증 오류 때문에 AAC 시험이 돌았다고 단정할 수는 없다. 수정 뒤에 전체 시험이 통과했는지도 이 기록만으론 확인하지 못했다.

다음에 해 볼 순서는 분명하다. 우선 capability 인증 처리를 맞춘 펌웨어로 `DEFINE FEATURES`를 다시 돌려 보고 FeatureList랑 AAC 시험 선택 결과가 어떻게 바뀌는지 비교해 보면 된다. 그때도 똑같이 깨진다면 그제야 실제 코덱 옵션과 프로파일 구성 코드로 돌아가면 된다.

Media Profile이라는 오류 문구만 보고 처음부터 오디오 코드로 달려들었다. 전에 통과했던 커밋에도 똑같은 코드가 있다는 걸 알고 나서야 방향을 틀 수 있었다. 이번 건은 프로파일 만드는 코드를 건드리기 전에 그 앞단 기능 조회가 왜 막혔는지부터 짚고 넘어가야 했다.

다음 글은 [AdvancedSecurity 구현을 위해 KeyStore부터 만든 과정](/posts/embedded-system/protocol-security/onvif-advancedsecurity-keystore-foundation/)이다.

ONVIF 스트리밍 흐름은 앞 글 [RTSP 세션과 RTP frame 수신 경계 확인하기](/posts/embedded-system/protocol-security/onvif-rtsp-rtp-frame-boundary/)에 적어 뒀다.
