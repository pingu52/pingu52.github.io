---
title: "[Secure Boot] 06. 카메라마다 다른 TLS 개인키와 인증서"
published: 2026-11-27
description: "같은 펌웨어를 쓰는 두 장치에 인증서를 발급하는 과정을 따라간다. OP-TEE와 Secure Element에 키를 둘 때 달라지는 호출 경로와 CSR 공개키 대조 방법을 정리한다."
image: "./pingu-06.jpg"
tags: [Secure Boot, OP-TEE, Secure Element, PKCS11, TLS]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

같은 펌웨어를 공장에서 여러 대에 기록하면서 TLS 개인키는 장치마다 다르게 만들고 싶었다. 이때 이미지 조립 단계에서 키 파일을 하나 복사해 두면 그 파일까지 모든 장비가 공유한다. 기기별로 이미지를 만들자니 펌웨어 한 번 교체할 때마다 관리할 파일이 늘어난다.

공통 이미지에는 키를 요청하는 프로그램과 신뢰할 인증기관 정보를 넣고 장치의 개인키는 기기별 등록 단계에서 생성하는 구성을 검토했다. 여기서 까다로웠던 건 인증서를 교체한 뒤에도 웹 서버가 그 인증서와 짝인 키를 고르게 하는 일이었다.

## 부팅에 쓰는 키와 접속할 때 쓰는 키

부트 이미지에 서명하는 개인키는 배포하는 쪽에 있다. 같은 제품군이 하나의 검증키를 공유해도 여러 장비에 같은 이미지를 전달할 수 있다. TLS 서버로 동작하는 장치는 접속 상대에게 자신의 인증서에 대응하는 개인키를 쓸 수 있음을 증명한다. [TLS 1.3의 CertificateVerify](https://www.rfc-editor.org/rfc/rfc8446.html#section-4.4.3)가 그 예다.

두 장비가 같은 CA에서 발급받은 인증서를 사용하면 발급자 이름은 같다. 장비별 키가 각각 만들어졌는지 확인하려면 인증서 안의 공개키를 비교한다. 일련번호가 서로 다른 인증서도 같은 공개키로 발급할 수 있다.

## 개인키를 어디에 두느냐에 따라 달라지는 코드

외부 보안 칩이 있는 보드와 SoC의 TrustZone을 쓰는 보드를 함께 고려했다. 애플리케이션에서 필요한 동작을 적어 보면 공통으로 묶을 부분과 보드에 맡길 부분이 나뉜다.

| 동작 | OP-TEE에 맡긴 예 | 외부 Secure Element에 맡긴 예 |
| --- | --- | --- |
| 키 생성 | TA가 키를 만들고 영속 객체에 보관 | 칩 안에서 키 쌍 생성 |
| 서명 | TA가 호출자와 객체 용도를 검사한 뒤 연산 | 미들웨어를 거쳐 칩에 서명 요청 |
| 재부팅 후 선택 | 대상 TA와 영속 객체 ID로 조회 | 칩의 키 객체를 식별하는 ID로 조회 |

[OP-TEE의 보안 저장소](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html)는 기기에 묶인 저장소 키를 만드는 데 HUK(Hardware Unique Key)를 활용한다. 이때 플랫폼이 어떤 HUK 구현을 제공하는지 확인해야 한다. HUK는 저장소의 키 유도에 쓰고 인증서용 키 쌍은 갱신 주기에 맞춰 생성하는 구성이 관리하기 편하다.

외부 칩을 검토할 때는 [NXP의 공개 Plug & Trust 미들웨어](https://github.com/NXP/plug-and-trust)처럼 호스트에서 호출하는 코드까지 본다. 예를 들어 PKCS#11을 통해 키에 접근한다면 재시작 뒤에 토큰과 객체를 다시 찾아야 한다. 실행 중 받은 객체 핸들 값을 설정 파일에 저장해 두고 다음 프로세스에서 재사용하면 안 된다. 키 이름을 중복 허용하는 환경에서는 후보가 한 개일 때만 선택하고 그 키로 서명한 결과를 인증서의 공개키로 검증한다.

개발 중 보드에서 임시로 설정을 고친 뒤 TLS 1.3 접속을 확인한 적이 있다. 보안 칩에서 읽은 공개키 지문도 이전과 같았다. 수정한 내용이 RAM에만 남아 있어 그날 기록에는 배포 이미지로 재부팅한 뒤 다시 확인할 항목을 남겼다. 연결에 성공한 시점과 보드에 영속적으로 반영한 시점이 달랐다.

## 같은 이름으로 만든 CSR 두 장

OpenSSL로 파일 키를 써서 인증서 서명 요청(CSR) 두 장을 만들었다. 실험의 초점은 요청 안에 든 공개키다. 아래 예제에서 이름은 일부러 똑같이 줬다.

```bash
set -euo pipefail
umask 077
for device in a b; do
    openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 \
        -out "$device.key"
    openssl req -new -key "$device.key" -subj /CN=camera.example \
        -out "$device.csr"
    openssl req -in "$device.csr" -verify -noout
    openssl req -in "$device.csr" -pubkey -noout |
        openssl pkey -pubin -outform DER > "$device.der"
done
if cmp -s a.der b.der; then exit 1; fi
echo 'distinct public keys'
```

두 CSR의 자체 서명 검증은 성공했고 공개키는 서로 달랐다. [PKCS#10](https://www.rfc-editor.org/rfc/rfc2986.html)에서 요청의 서명은 요청 정보에 담긴 공개키로 검증한다. 어느 장치의 요청인지 확인해 발급을 허용하는 일은 등록 서버에 남는다. 위의 공통 CN을 장치 식별에 쓰는 일은 피해야 한다.

인증서를 받아 오면 `openssl x509 -in camera.crt -pubkey -noout`으로 공개키를 꺼내 위와 같은 DER 형식으로 바꾼다. 이 값이 요청 때 남긴 공개키와 맞아야 인증서와 키 참조를 한 쌍으로 활성화한다. 마지막에는 서비스를 재시작하고 실제 TLS 연결에서 내보낸 인증서도 확인한다. 파일 키로 해 본 시험과 별개로, 보안 칩이나 TA를 거친 서명이 이 단계에서 처음 실행될 수 있다.

---

[이전 글 · OP-TEE의 TA 서명키를 바꿀 때 함께 빌드할 파일](/posts/embedded-system/protocol-security/secure-boot-optee-ta-signing/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 펌웨어 한 벌에 서명키와 암호화 키가 함께 쓰이는 이유](/posts/embedded-system/protocol-security/secure-boot-firmware-envelope/)
