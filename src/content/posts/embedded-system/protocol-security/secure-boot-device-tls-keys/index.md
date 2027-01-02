---
title: "[Secure Boot] 06. 카메라마다 다른 TLS 개인키와 인증서"
published: 2026-11-27
description: "같은 펌웨어를 쓰는 두 장치에 각자 다른 인증서를 발급하는 흐름을 따라가 봤다. OP-TEE와 Secure Element에 키를 둘 때 달라지는 호출 경로랑 CSR 공개키 대조 방법도 함께 정리했다."
image: "./pingu-06.jpg"
tags: [Secure Boot, OP-TEE, Secure Element, PKCS11, TLS]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

공장에서 여러 대에 같은 펌웨어를 올리면서도 TLS 개인키는 장치마다 다르게 만들고 싶었다. 근데 이미지 만들 때 키 파일을 하나 복사해 넣어 두면 모든 장비가 그 파일까지 같이 쓰게 된다. 그렇다고 기기별로 이미지를 따로 만들자니 펌웨어 한 번 교체할 때마다 관리할 파일만 늘어난다.

그래서 공통 이미지에는 키를 요청하는 프로그램과 신뢰할 인증기관 정보만 넣되 장치 개인키는 기기별 등록 단계에서 새로 만드는 구성을 살펴봤다. 막상 뜯어보니 여기서 까다로웠던 건 인증서를 교체한 뒤에도 웹 서버가 그 인증서와 짝이 맞는 키를 제대로 고르게 만드는 일이었다.

## 부팅에 쓰는 키와 접속할 때 쓰는 키

부트 이미지에 서명하는 개인키는 배포하는 쪽이 쥐고 있다. 같은 제품군이면 검증키 하나를 공유해도 여러 장비에 똑같은 이미지를 내려 보낼 수 있다. 반면 TLS 서버로 도는 장치는 접속해 온 상대에게 자기 인증서와 짝인 개인키를 쓸 수 있다는 걸 직접 증명한다. [TLS 1.3의 CertificateVerify](https://www.rfc-editor.org/rfc/rfc8446.html#section-4.4.3)가 딱 그 예다.

두 장비가 같은 CA에서 인증서를 받으면 발급자 이름은 똑같이 찍힌다. 심지어 일련번호가 서로 다른 인증서라도 같은 공개키로 발급할 수 있다. 결국 장비마다 키가 따로 만들어졌는지 보려면 인증서 안의 공개키 자체를 비교해야 한다.

## 개인키를 어디에 두느냐에 따라 달라지는 코드

외부 보안 칩이 달린 보드랑 SoC의 TrustZone을 쓰는 보드를 같이 놓고 따져 봤다. 애플리케이션에서 필요한 동작을 쭉 적어 보면 공통으로 묶을 부분과 보드 쪽에 맡길 부분이 자연스럽게 갈린다.

| 동작 | OP-TEE에 맡긴 예 | 외부 Secure Element에 맡긴 예 |
| --- | --- | --- |
| 키 생성 | TA가 키를 만들고 영속 객체에 보관 | 칩 안에서 키 쌍 생성 |
| 서명 | TA가 호출자와 객체 용도를 검사한 뒤 연산 | 미들웨어를 거쳐 칩에 서명 요청 |
| 재부팅 후 선택 | 대상 TA와 영속 객체 ID로 조회 | 칩의 키 객체를 식별하는 ID로 조회 |

[OP-TEE의 보안 저장소](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html)는 기기에 묶인 저장소 키를 만들 때 HUK(Hardware Unique Key)를 쓴다. 이때 플랫폼에 실제로 어떤 HUK 구현이 들어가 있는지 확인해야 한다. HUK는 저장소 키 유도에만 쓰고 인증서용 키 쌍은 갱신 주기에 맞춰 따로 만드는 구성이 관리하기 편하다.

외부 칩을 들여다볼 때는 [NXP의 공개 Plug & Trust 미들웨어](https://github.com/NXP/plug-and-trust)처럼 호스트에서 호출하는 코드까지 같이 본다. 예를 들어 PKCS#11로 키에 접근한다면 재시작 뒤에 토큰과 객체를 다시 찾아야 한다. 실행 중에 받은 객체 핸들 값을 설정 파일에 적어 두고 다음 프로세스에서 그대로 재사용하면 안 된다. 또 키 이름 중복을 허용하는 환경이라면 후보가 딱 하나일 때만 고르고 그 키로 서명한 결과를 인증서 공개키로 검증한다.

개발 중에 보드에서 설정을 임시로 고친 뒤 TLS 1.3 접속을 확인한 적이 있다. 보안 칩에서 읽어 온 공개키 지문도 이전과 똑같았다. 다만 고친 내용이 RAM에만 남아 있어서 그날 기록에는 배포 이미지로 재부팅한 뒤 다시 확인할 항목을 따로 남겨 뒀다. 연결이 된 시점이랑 보드에 영구 반영한 시점이 달랐던 거다.

## 같은 이름으로 만든 CSR 두 장

파일 키를 써서 OpenSSL로 인증서 서명 요청(CSR) 두 장을 만들어 봤다. 여기서 보려는 건 요청 안에 들어 있는 공개키다. 아래 예제에서는 이름도 일부러 똑같이 줬다.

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

돌려 보면 두 CSR 모두 자체 서명 검증을 통과하고 공개키는 서로 다르게 나온다. [PKCS#10](https://www.rfc-editor.org/rfc/rfc2986.html) 구조상 요청의 서명은 그 요청 정보 안에 담긴 공개키로 검증한다. 어느 장치에서 온 요청인지 가려내 발급을 허용할지는 등록 서버 몫으로 남는다. 위 예제처럼 공통 CN을 그대로 장치 식별에 쓰는 건 피해야 한다.

인증서를 받아 온 뒤에는 `openssl x509 -in camera.crt -pubkey -noout`으로 공개키를 꺼내 앞과 같은 DER 형식으로 바꾼다. 이 값이 요청할 때 남겨 둔 공개키와 맞아야 인증서랑 키 참조를 한 쌍으로 활성화한다. 마지막으로 서비스를 재시작하고 실제 TLS 연결에서 내보내는 인증서까지 확인한다. 파일 키로 먼저 해 본 시험과는 별개로 보안 칩이나 TA를 거친 서명이 이 단계에서 처음 실행될 수 있다.

---

[이전 글 · OP-TEE의 TA 서명키를 바꿀 때 함께 빌드할 파일](/posts/embedded-system/protocol-security/secure-boot-optee-ta-signing/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 펌웨어 한 벌에 서명키와 암호화 키가 함께 쓰이는 이유](/posts/embedded-system/protocol-security/secure-boot-firmware-envelope/)
