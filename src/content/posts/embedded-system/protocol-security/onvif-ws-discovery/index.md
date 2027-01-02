---
title: "[ONVIF] 02. WS-Discovery로 같은 네트워크의 ONVIF 장치 찾기"
published: 2026-08-31
description: "ONVIF Core 26.06 기준으로 Probe, ProbeMatches, XAddrs의 관계를 짚고 Python과 Wireshark로 장치 발견 트래픽을 확인하는 방법을 정리했다."
image: ""
tags: [ONVIF, Network, IP Camera, WS-Discovery, SOAP, Wireshark]
category: "Protocol & Security"
draft: false
---

[1편](/posts/embedded-system/protocol-security/onvif-introduction/)에서 ONVIF 장치를 찾아 스트림을 받기까지의 전체 뼈대를 훑었다. 이제 첫 단계인 WS-Discovery만 떼어 내서 Probe를 보내는 코드와 Wireshark 확인 포인트까지 짚어 본다.

시작 전에 예전 ONVIF 작업 기록도 다시 꺼내 봤다. 근데 막상 확인해 보니 기록에 남아 있던 건 이미 알고 있는 Device Service 주소로 보낸 SOAP 요청뿐이었고 `Probe`와 `ProbeMatches`를 같이 잡은 패킷 캡처는 없었다.

이런 HTTP 요청 하나만 보고 WS-Discovery가 돌았다고 말할 수는 없다.

```http
POST /onvif/device_service HTTP/1.1
```

클라이언트가 주소를 미리 설정해 뒀거나 캐시에 저장해 뒀을 수도 있고 Discovery가 끝난 뒤에야 캡처를 시작했을 수도 있다.

:::note
기존 기록에서 확인한 사실은 알고 있는 endpoint로 Device Service를 호출한 단계까지다. 여기 나오는 Probe와 ProbeMatches XML, Python 코드는 ONVIF 공식 명세를 보고 만든 학습용 예제이고 실제 장치에 `Probe`를 보내거나 응답을 캡처한 결과는 넣지 않았다.
:::

## 시리즈 구성

- [1편: ONVIF의 역할과 전체 구조 이해하기](/posts/embedded-system/protocol-security/onvif-introduction/)
- 2편: WS-Discovery로 같은 네트워크의 ONVIF 장치 찾기 — 현재 글
- [3편: Device/Media Service를 호출해 스트림 URI 얻기](/posts/embedded-system/protocol-security/onvif-device-media-stream-uri/)
- [4편: RTSP 세션과 RTP frame 수신 경계 확인하기](/posts/embedded-system/protocol-security/onvif-rtsp-rtp-frame-boundary/)

## 1. 어디까지가 장치 발견인가

일반적인 IPv4 로컬 네트워크의 active discovery 흐름을 단순하게 그리면 이렇게 흘러간다.

```text
Client                                            ONVIF Device
  |                                                     |
  | -- Probe (SOAP/UDP multicast) --------------------> |
  |    239.255.255.250:3702                             |
  |                                                     |
  | <- ProbeMatches (SOAP/UDP unicast) ---------------- |
  |    RelatesTo + ProbeMatch { XAddrs, ... }           |
  |                                                     |
  | -- SOAP/HTTP(S) POST to returned XAddr -----------> |
  |    <scheme>://<host>[:port]/onvif/device_service    |
```

1. 클라이언트가 `Probe`를 IPv4 multicast로 보낸다.
2. 조건에 맞는 장치가 `ProbeMatches`를 클라이언트에 unicast로 돌려준다.
3. Device Service 주소는 이 `ProbeMatches` 응답 안의 `XAddrs` 필드에 실려 온다.

패킷을 제대로 캡처했다면 `Probe`와 `ProbeMatches`가 같이 찍히고 주소는 응답의 `XAddrs`에서 꺼내 읽으면 된다.

둘 다 똑같이 SOAP 메시지를 쓴다.

| 구간 | 메시지 | 전송 |
| --- | --- | --- |
| 장치 발견 | `Probe`, `ProbeMatches` | SOAP over UDP |
| 장치 관리 | `GetServices`, `GetDeviceInformation` 등 | SOAP over HTTP 또는 HTTPS |

“Discovery가 끝나야 SOAP이 시작된다”고 보기보다 SOAP 메시지의 목적과 전송 방식이 바뀐다고 이해하는 게 정확하다.

## 2. ONVIF는 어느 WS-Discovery 버전을 사용하는가

넘어가기 전에 버전부터 짚어 둬야 한다.

2026년 6월에 공개된 ONVIF Core 26.06은 2005년 4월 XMLSOAP WS-Discovery를 규범으로 참조한다. 반면 OASIS WS-Discovery 1.1은 따로 2009년 namespace를 쓴다.

ONVIF Discovery 메시지에서 주로 쓰는 namespace는 네 가지다.

| 용도 | namespace |
| --- | --- |
| SOAP 1.2 | `http://www.w3.org/2003/05/soap-envelope` |
| WS-Addressing | `http://schemas.xmlsoap.org/ws/2004/08/addressing` |
| WS-Discovery | `http://schemas.xmlsoap.org/ws/2005/04/discovery` |
| ONVIF Device WSDL | `http://www.onvif.org/ver10/device/wsdl` |

인터넷에서 찾은 예제에 이 namespace가 보이면 OASIS WS-Discovery 1.1 예제일 가능성이 크다.

```text
http://docs.oasis-open.org/ws-dd/ns/discovery/2009/01
```

겉보기에 메시지 구조가 비슷해도 ONVIF 예제에 그대로 섞어 쓰면 장치가 요청을 못 알아들을 수 있다. 여기 쓰는 XML은 전부 ONVIF Core 26.06이 참조하는 2005년 namespace로 맞췄다.

## 3. Probe는 어디로 전송하는가

WS-Discovery의 IPv4 multicast 목적지 주소와 포트는 정해져 있다.

```text
239.255.255.250:3702/UDP
```

IPv6에서는 link-local multicast 주소 `FF02::C`와 UDP 3702를 쓰지만 여기서는 IPv4만 다룬다.

`239.255.255.250`은 multicast 그룹 주소다. 그래서 이런 상황에서는 일반 IP 통신이 되더라도 자동 검색만 실패할 수 있다.

- 잘못된 네트워크 인터페이스로 Probe를 보낸 경우
- 장치나 클라이언트 방화벽이 UDP 3702를 막아 둔 경우
- 장치가 non-discoverable mode인 경우
- VLAN이나 multicast routing 정책 때문에 트래픽이 넘어가지 않는 경우
- Probe의 `Types`나 `Scopes` 조건이 장치와 맞지 않는 경우

ONVIF Core는 discoverable mode 상태인 장치가 `Probe`와 `Resolve`를 받아 응답하도록 정해 뒀다. 기본값도 discoverable mode지만 DoS 공격 완화를 위해 Device Service의 `SetDiscoveryMode`로 non-discoverable mode를 설정할 수 있다.

:::note
여기서 다루는 건 일반적인 로컬 multicast discovery다. WS-Discovery에는 이미 주소를 알고 있을 때 보내는 unicast Probe도 있으니 “모든 Probe는 반드시 multicast”라고 일반화하면 안 된다.
:::

## 4. Probe 메시지 읽기

ONVIF 장치를 찾을 때 보내는 Probe 예제는 이렇게 생겼다. `MessageID`는 요청마다 새 UUID로 뽑아야 한다.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing"
  xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery"
  xmlns:tds="http://www.onvif.org/ver10/device/wsdl">
  <s:Header>
    <a:Action s:mustUnderstand="1">
      http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe
    </a:Action>
    <a:MessageID>urn:uuid:11111111-2222-4333-8444-555555555555</a:MessageID>
    <a:ReplyTo>
      <a:Address>
        http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous
      </a:Address>
    </a:ReplyTo>
    <a:To s:mustUnderstand="1">
      urn:schemas-xmlsoap-org:ws:2005:04:discovery
    </a:To>
  </s:Header>
  <s:Body>
    <d:Probe>
      <d:Types>tds:Device</d:Types>
    </d:Probe>
  </s:Body>
</s:Envelope>
```

눈여겨볼 필드는 네 가지다.

| 필드 | 의미 |
| --- | --- |
| `Action` | 이 메시지가 Discovery `Probe`임을 알린다. |
| `MessageID` | 요청과 응답을 짝짓는 고유 ID다. |
| `To` | WS-Discovery의 논리적 목적지다. |
| `Types` | 찾으려는 service type이다. 여기서는 ONVIF Device Service인 `tds:Device`를 넣었다. |

검색 대상을 분명히 하려고 `tds:Device`를 넣었지만 ONVIF Base Device Test에는 `Types`와 `Scopes`를 아예 비운 Probe 시험도 있다.

예전 ONVIF 예제나 구형 장치 패킷에서는 `dn:NetworkVideoTransmitter`가 보일 수도 있다. 현재 Core 26.06의 Device type은 `tds:Device`니까 새 예제는 이쪽으로 맞추되 오래된 캡처를 뜯어볼 때는 두 이름이 왜 갈렸는지 구분해 둬야 한다.

`Scopes`를 넣으면 장치의 location, hardware, name 같은 조건으로 결과를 좁힐 수 있다. 처음 확인할 때는 괜한 조건 때문에 응답을 놓치지 않게 `Scopes` 없이 단순하게 시작하는 게 낫다.

## 5. ProbeMatches와 XAddrs 읽기

조건에 맞는 장치는 Probe를 보낸 클라이언트의 주소와 UDP port로 `ProbeMatches`를 unicast 응답한다. 구조만 볼 수 있게 줄여 둔 예제다.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope
  xmlns:s="http://www.w3.org/2003/05/soap-envelope"
  xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing"
  xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery"
  xmlns:tds="http://www.onvif.org/ver10/device/wsdl">
  <s:Header>
    <a:Action>
      http://schemas.xmlsoap.org/ws/2005/04/discovery/ProbeMatches
    </a:Action>
    <a:MessageID>urn:uuid:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee</a:MessageID>
    <a:RelatesTo>urn:uuid:11111111-2222-4333-8444-555555555555</a:RelatesTo>
    <a:To>
      http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous
    </a:To>
    <d:AppSequence InstanceId="1" MessageNumber="1" />
  </s:Header>
  <s:Body>
    <d:ProbeMatches>
      <d:ProbeMatch>
        <a:EndpointReference>
          <a:Address>urn:uuid:01234567-89ab-4cde-8f01-23456789abcd</a:Address>
        </a:EndpointReference>
        <d:Types>tds:Device</d:Types>
        <d:Scopes>
          onvif://www.onvif.org/name/example-camera
        </d:Scopes>
        <d:XAddrs>
          http://192.0.2.10/onvif/device_service
          https://192.0.2.10:8443/onvif/device_service
        </d:XAddrs>
        <d:MetadataVersion>1</d:MetadataVersion>
      </d:ProbeMatch>
    </d:ProbeMatches>
  </s:Body>
</s:Envelope>
```

:::note
`192.0.2.10`은 문서 예시용 TEST-NET 주소다.
:::

응답을 받으면 이 순서로 뜯어본다.

1. `Action`이 `ProbeMatches`가 맞는지 확인한다.
2. `RelatesTo`가 보낸 Probe의 `MessageID`와 같은지 맞춰 본다.
3. 각 `ProbeMatch`의 `Types`와 `Scopes`가 검색 조건과 맞는지 본다.
4. `XAddrs`에서 Device Service 주소를 꺼낸다.

ONVIF Core 26.06은 일치한 Probe Match에 Device Service 주소를 담은 `XAddrs`를 넣도록 요구한다. `XAddrs` 하나에 공백으로 구분된 URI가 여러 개 들어올 수도 있으니 무조건 첫 번째 문자열만 집어 쓰면 안 된다. scheme, host, port까지 포함한 응답값을 보고 붙어야 한다.

일반 WS-Discovery에는 endpoint reference만 알고 전송 주소를 모를 때 쓰는 `Resolve`와 `ResolveMatch`도 있다. 근데 ONVIF는 Hello와 일치한 Probe Match에 아예 `XAddrs`를 같이 넣어 준다. 그래서 보통 Resolve를 따로 주고받을 일이 없다.

## 6. Python으로 학습용 Probe 보내기

Python 표준 라이브러리만 써서 Probe를 날리고 자신이 보낸 `MessageID`와 짝이 맞는 `ProbeMatches`에서 `XAddrs`를 뽑아 주는 코드다.

```python
#!/usr/bin/env python3
import argparse
import socket
import time
import uuid
from xml.etree import ElementTree as ET

MULTICAST_ENDPOINT = ("239.255.255.250", 3702)

NS = {
    "s": "http://www.w3.org/2003/05/soap-envelope",
    "a": "http://schemas.xmlsoap.org/ws/2004/08/addressing",
    "d": "http://schemas.xmlsoap.org/ws/2005/04/discovery",
}

PROBE_ACTION = f"{NS['d']}/Probe"
PROBE_MATCHES_ACTION = f"{NS['d']}/ProbeMatches"


def build_probe(message_id: str) -> bytes:
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope
  xmlns:s="{NS['s']}"
  xmlns:a="{NS['a']}"
  xmlns:d="{NS['d']}"
  xmlns:tds="http://www.onvif.org/ver10/device/wsdl">
  <s:Header>
    <a:Action s:mustUnderstand="1">{PROBE_ACTION}</a:Action>
    <a:MessageID>{message_id}</a:MessageID>
    <a:ReplyTo>
      <a:Address>{NS['a']}/role/anonymous</a:Address>
    </a:ReplyTo>
    <a:To s:mustUnderstand="1">
      urn:schemas-xmlsoap-org:ws:2005:04:discovery
    </a:To>
  </s:Header>
  <s:Body>
    <d:Probe>
      <d:Types>tds:Device</d:Types>
    </d:Probe>
  </s:Body>
</s:Envelope>"""
    return xml.encode("utf-8")


def get_xaddrs(data: bytes, expected_message_id: str) -> list[str]:
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return []

    action = (root.findtext("./s:Header/a:Action", namespaces=NS) or "").strip()
    relates_to = (
        root.findtext("./s:Header/a:RelatesTo", namespaces=NS) or ""
    ).strip()

    if action != PROBE_MATCHES_ACTION or relates_to != expected_message_id:
        return []

    result = []
    for match in root.findall("./s:Body/d:ProbeMatches/d:ProbeMatch", NS):
        text = match.findtext("d:XAddrs", default="", namespaces=NS) or ""
        result.extend(text.split())
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "interface_ip",
        help="Probe를 보낼 로컬 네트워크 인터페이스의 IPv4 주소",
    )
    parser.add_argument("--timeout", type=float, default=3.0)
    args = parser.parse_args()

    message_id = f"urn:uuid:{uuid.uuid4()}"
    payload = build_probe(message_id)

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((args.interface_ip, 0))
        sock.setsockopt(
            socket.IPPROTO_IP,
            socket.IP_MULTICAST_IF,
            socket.inet_aton(args.interface_ip),
        )
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
        sock.settimeout(0.2)

        print(f"MessageID: {message_id}")
        print(f"Local endpoint: {sock.getsockname()}")

        # 학습용으로 같은 MessageID의 Probe를 세 번 전송합니다.
        # 적합성 구현에서는 SOAP-over-UDP의 재전송 알고리즘을 따라야 합니다.
        for delay in (0.0, 0.25, 0.5):
            if delay:
                time.sleep(delay)
            sock.sendto(payload, MULTICAST_ENDPOINT)

        deadline = time.monotonic() + args.timeout
        discovered = set()

        while time.monotonic() < deadline:
            try:
                data, peer = sock.recvfrom(65535)
            except socket.timeout:
                continue

            for xaddr in get_xaddrs(data, message_id):
                if xaddr not in discovered:
                    discovered.add(xaddr)
                    print(f"{peer[0]}:{peer[1]} -> {xaddr}")

        if not discovered:
            print("일치하는 ProbeMatches를 받지 못했습니다.")


if __name__ == "__main__":
    main()
```

우선 장치와 통신하는 로컬 인터페이스의 IPv4 주소부터 확인한 뒤 돌린다.

```bash
ip -brief address
ip route get 239.255.255.250
python3 onvif_probe.py YOUR_LOCAL_IP
```

메시지 구조와 패킷 흐름만 확인하려고 최소한으로 짠 예제다. SOAP-over-UDP의 정확한 지연·재전송 알고리즘, IPv6, scope matching, 다중 네트워크 인터페이스, 잘못된 응답의 상세 오류 처리는 다 뺐다. ONVIF 적합성을 내세우는 Client 구현으로 쓰면 안 된다.

## 7. Wireshark에서 확인할 것

스크립트를 돌리기 전에 장치와 연결된 인터페이스에서 캡처부터 켠다. 첫 필터는 넓게 잡는 편이 낫다.

```text
udp.port == 3702
```

Probe multicast 요청만 따로 보고 싶다면 필터를 이렇게 좁힐 수 있다.

```text
ip.dst == 239.255.255.250 && udp.dstport == 3702
```

근데 이 필터만 걸어 두면 클라이언트로 돌아오는 unicast `ProbeMatches`를 놓칠 수 있다. 요청의 출발지 UDP port를 확인해 그 port까지 같이 보거나 일단 `udp.port == 3702`로 전체 흐름부터 확인해야 한다.

잡힌 패킷은 이 순서대로 체크한다.

- [ ] Probe가 `239.255.255.250:3702/UDP`로 나갔는가
- [ ] SOAP `Action`이 2005년 namespace의 `/Probe`인가
- [ ] `Types`를 넣었다면 의도한 조건이 맞는가
- [ ] 장치의 `ProbeMatches`가 unicast로 돌아왔는가
- [ ] `RelatesTo`가 Probe의 `MessageID`와 일치하는가
- [ ] `ProbeMatch` 안에 접근 가능한 `XAddrs`가 들어 있는가

그다음 Device Service 호출은 별도의 HTTP 트래픽으로 잡힌다. 평문 HTTP라면 이 필터로 걸러 볼 수 있다.

```text
http.request.method == "POST" &&
http.request.uri contains "/onvif/device_service"
```

HTTPS를 쓰면 URI와 SOAP body가 TLS로 암호화돼서 같은 방식으로는 내용을 볼 수 없다.

## 8. 패킷 조합으로 상태 판단하기

캡처에 어떤 패킷이 찍혔는지 조합만 봐도 문제 범위를 꽤 좁힐 수 있다.

| 관찰 결과 | 해석과 다음 확인 |
| --- | --- |
| Probe도 보이지 않음 | 캡처 인터페이스, 캡처 시작 시점, 클라이언트가 active discovery를 실제로 돌렸는지 확인한다. |
| Probe만 있고 응답이 없음 | 장치의 discovery mode, `Types`·`Scopes`, UDP 3702 방화벽, VLAN과 multicast 전달 경로를 확인한다. |
| ProbeMatches는 왔지만 앱에 장치가 없음 | `MessageID`–`RelatesTo`, namespace 버전, XML parsing, `XAddrs` 선택 로직을 확인한다. |
| XAddr는 얻었지만 Device Service 호출이 실패함 | Discovery는 이미 끝난 상태다. 반환된 scheme·host·port의 연결과 인증, TLS를 따로 확인한다. |
| `device_service` POST만 보임 | 주소를 미리 알았거나 캐시했을 수 있다. 이 패킷만으로는 Discovery가 돌았다고 증명할 수 없다. |

특히 마지막 줄이 기존 기록을 다시 뒤져 보면서 확실히 짚인 부분이다. Device Service 통신이 있다는 사실과 그 주소를 WS-Discovery로 방금 받아 왔다는 사실은 완전히 별개다.

:::warning
일반적인 ONVIF multicast discovery는 Device Service 인증을 거치기 전에 장치의 endpoint와 scope 정보를 알려 주는 단계다. 자동 검색이 필요 없는 운영 환경이라면 네트워크 분리나 multicast·방화벽 제한, SetDiscoveryMode를 써서 non-discoverable mode로 바꾸는 방안을 따져 봐야 한다.
:::

## 9. 정리

- 일반적인 IPv4 로컬 discovery에서 `Probe`는 `239.255.255.250:3702/UDP`로 multicast된다.
- 조건에 맞는 장치는 `ProbeMatches`를 클라이언트로 unicast 응답하고 Device Service 주소는 그 안의 `ProbeMatch`에 있는 `XAddrs`에 실린다.
- `ProbeMatches`의 `RelatesTo`가 보낸 `Probe`의 `MessageID`와 같은지 맞춰 봐야 요청과 응답의 짝을 확인할 수 있다.
- ONVIF Core 26.06은 2005년 XMLSOAP WS-Discovery와 2004년 WS-Addressing namespace를 쓴다.
- Discovery 메시지도 SOAP이지만 UDP로 오가고 이후 Device Service SOAP 요청은 HTTP나 HTTPS로 넘어간다.
- 캡처에 `POST /onvif/device_service`만 보인다고 WS-Discovery가 돌았다고 단정할 수는 없다.

다음 글은 `XAddrs`에 담긴 Device Service 주소에서 바로 시작한다. 여기서 `GetServices`로 Media Service를 찾고 `GetProfiles`와 `GetStreamUri`로 스트림 URI를 뽑아 낸다.

## 참고 자료

- [ONVIF Core Specification v26.06](https://www.onvif.org/specs/2606/ONVIF-Core-Spec-v2606.pdf)
- [ONVIF Network Interface Specifications](https://www.onvif.org/profiles-specifications-new/)
- [ONVIF Base Device Test Specification v26.06](https://www.onvif.org/wp-content/uploads/2026/07/ONVIF_Base_Device_Test_Specification_26.06.pdf)
- [ONVIF Device Feature Discovery Specification v26.06](https://www.onvif.org/wp-content/uploads/2026/07/ONVIF_Device_Feature_Discovery_Specification_26.06.pdf)
- [ONVIF Device Test Specifications](https://www.onvif.org/profiles/conformance/device-test-2/)
- [XMLSOAP WS-Discovery, April 2005](https://specs.xmlsoap.org/ws/2005/04/discovery/ws-discovery.pdf)
- [Microsoft Learn - Inspecting Network Traces for UDP WS-Discovery](https://learn.microsoft.com/en-us/windows/win32/wsdapi/inspecting-network-traces-for-udp-ws-discovery)
- [RFC 2365 - Administratively Scoped IP Multicast](https://www.rfc-editor.org/rfc/rfc2365.html)
