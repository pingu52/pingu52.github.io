---
title: "[Secure Boot] 05. OP-TEE의 TA 서명키를 바꿀 때 함께 빌드할 파일"
published: 2026-11-25
description: "OP-TEE OS의 검증키와 REE 파일시스템에 배포하는 TA 서명을 맞춘다. 공개 sign_encrypt.py로 서명한 예제를 두 공개키로 검사하고 구버전 TA까지 점검한다."
image: "./pingu-05.jpg"
tags: [Secure Boot, OP-TEE, Trusted Application, RSA, OpenSSL]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

TA 서명키를 교체할 때 처음 적은 빌드 대상은 `.ta` 파일이었다. 새 개인키로 서명할 파일을 찾다 보니 검증에 쓸 공개키가 들어가는 곳은 따로 있었다. OP-TEE OS 코어다. 이 코어를 FIP에 넣는 보드라면 부트 이미지도 배포 목록에 올라간다.

이번에는 Linux 파일시스템에서 읽는 TA 하나를 기준으로 봤다. OP-TEE 코어에 넣는 Early TA와 Pseudo TA는 배포 방식이 다르다.

## 개발 키트가 서명하는 파일

TA를 빌드하면 링크 결과에서 배포에 필요한 ELF를 준비한다. OP-TEE의 서명 도구가 헤더와 서명 등을 붙여 `<UUID>.ta`를 만든다. 로딩할 때 OP-TEE는 코어가 신뢰하는 공개키를 기준으로 서명을 검증한다. 단일 루트 키로 TA를 직접 서명하는 경우라면 빌드 결과의 관계는 다음과 같다.

| 파일 | 어디에 들어가나 |
| --- | --- |
| TA 서명용 개인키 | 서명 환경에 보관 |
| TA 검증용 공개키 | OP-TEE OS 빌드 때 `TA_PUBLIC_KEY`로 지정 |
| 서명된 `<UUID>.ta` | supplicant가 검색하는 rootfs 디렉터리 |

OP-TEE는 개발용 기본키를 소스와 함께 제공한다. 출하 빌드에서는 검증용 공개키를 교체하고 코어와 함께 빌드되는 TA까지 출하 서명 대상에 포함한다. [공식 문서의 오프라인 서명 절차](https://optee.readthedocs.io/en/latest/building/trusted_applications.html#signing-of-tas)는 PKCS#11 TA를 예로 든다.

## 공개키만 바꿔서 검증해 본 결과

[OP-TEE OS 소스의 sign_encrypt.py](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/scripts/sign_encrypt.py)를 빈 디렉터리에 복사했다. Python의 `cryptography` 패키지와 OpenSSL을 사용했다. 도구가 읽는 본문은 짧은 시험 데이터다. 여기서는 서명 형식과 검증 결과까지 확인한다.

```bash
set -euo pipefail
umask 077
uuid=80808080-1111-4222-8333-123456789abc
printf 'TA sample' > payload.bin
for k in old new; do
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 \
        -out "$k.key" 2>"$k.log"
    openssl pkey -in "$k.key" -pubout -out "$k.pub"
done
python3 sign_encrypt.py sign-enc --uuid "$uuid" --ta-version 2 \
    --key new.key --in payload.bin --out "$uuid.ta"
for k in new old; do
    if python3 sign_encrypt.py verify --uuid "$uuid" \
        --key "$k.pub" --in "$uuid.ta" >"$k.verify" 2>&1; then
        echo "$k accepted"
    else
        echo "$k rejected"
    fi
done
```

```text
new accepted
old rejected
```

파일명과 UUID, 본문, 서명은 그대로 두고 검증에 쓰는 공개키만 바꿨다. 실패 원인은 `old.verify`에 남는다. 이 시험에서 사용한 본문은 실행 가능한 TA의 ELF 형식을 갖추지 않았으므로 로딩과 세션 열기는 보드에서 실제 TA로 시험해야 한다.

## 구버전이 남아 있는 자리

신규 TA만 먼저 올리면 이전 코어가 서명을 거절한다. 새 코어만 먼저 올리면 rootfs에 남은 기존 TA가 문제가 된다. 서비스가 부팅 직후에 모든 TA를 열어 보리라는 보장도 없다. 카메라에서 웹 접속까지 잘 되다가 인증서를 갱신하는 날에야 처음 쓰는 기능도 있다.

출하 전에는 UUID를 기준으로 **현재 슬롯, 다음 슬롯, 복구 이미지**에 들어가는 TA와 코어의 조합을 적는다. 코어가 두 슬롯에서 공통이라면 이전 rootfs로 돌아간 뒤에도 필요한 TA가 열려야 한다. 코어와 TA를 함께 되돌리는 구성에서는 부트로더의 버전 정책까지 살핀다.

`--ta-version 2`는 이 이미지의 버전이다. 과거 버전을 거절하는 동작은 [OP-TEE의 TA 롤백 보호 설정과 저장소](https://optee.readthedocs.io/en/latest/architecture/trusted_applications.html)에 달려 있다. 서명 도구가 출력한 성공 메시지는 새 키와 파일의 조합에 관한 결과로 남겨 둔다.

---

[이전 글 · Yocto에서 만든 TA가 최종 rootfs에 들어가기까지](/posts/embedded-system/protocol-security/secure-boot-yocto-optee-rootfs/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 카메라마다 다른 TLS 개인키와 인증서](/posts/embedded-system/protocol-security/secure-boot-device-tls-keys/)
