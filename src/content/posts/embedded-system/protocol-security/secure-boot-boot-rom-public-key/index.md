---
title: "[Secure Boot] 01. Boot ROM이 처음 믿는 공개키"
published: 2026-11-17
description: "펌웨어에 실린 공개키를 어디까지 신뢰할 수 있는지 Ambarella의 공개 사양과 TF-A 문서로 짚고, 두 키로 같은 파일에 서명해 공개키 지문과 서명 검증 결과를 비교한다."
image: "./pingu-01.jpg"
tags: [Secure Boot, Boot ROM, OTP, Ambarella, OpenSSL]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

부트 이미지를 만드는 쪽에서 공개키를 넣고 보드에서는 그 키로 서명을 검사한다. 빌드 스크립트를 여기까지 읽고 나니 한 군데가 걸렸다. 다음 빌드에서 키 쌍을 새로 만들고 이미지에 넣을 공개키까지 바꾸면 서명은 또 맞는다. 출하한 보드가 두 번째 키를 거절하려면 빌드에 쓰는 파일 바깥에도 기준이 있어야 한다.

그 기준을 찾으려고 커널에서 부트로더를 거쳐 전원을 켰을 때 칩이 실행하는 첫 코드까지 거슬러 올라갔다.

## CV22S 사양표의 보안 항목

카메라 SoC를 검토할 때 본 항목이다. [Ambarella의 보안 카메라 제품 페이지](https://www.ambarella.com/products/security/)에서 CV22S의 세부 사양을 펼쳤다.

![Ambarella CV22S의 공개 사양 중 Secure Boot, TrustZone, OTP가 적힌 항목](./cv22s-features.png)

*출처는 Ambarella의 Security 제품 페이지, CV22S의 Key features 항목이다.*

같은 항목에 Secure Boot와 TrustZone, OTP가 나온다. Secure Boot는 다음에 실행할 코드의 출처와 무결성을 확인하는 부팅 절차다. TrustZone은 실행 중에 자원 접근을 나누는 하드웨어 기반을 제공한다. OTP(One-Time Programmable memory)는 한 번 기록한 값을 유지하는 데 쓴다.

어느 값을 OTP에 넣는지는 칩 설계에 따라 다르다. CV22S의 공개 사양에서 확인할 수 있는 범위는 지원 기능까지다. 키를 검증하는 과정을 설명할 때는 구현이 공개된 Arm Trusted Firmware-A(TF-A)의 예를 쓰겠다.

## 부팅할 때 이미 정해져 있는 값

TF-A의 [Trusted Board Boot 설계](https://tf-a.docs.trustedfirmware.org/en/latest/design/trusted-board-boot.html)는 BL1이 변경할 수 없는 ROM에 있다고 가정한다. 또 루트 공개키(ROTPK)나 그 해시를 신뢰할 수 있는 곳에서 읽는다. 이 둘이 검증의 출발점이다.

가령 보드에 루트 공개키의 해시가 들어 있다. 인증서에서 공개키를 꺼내 같은 규칙으로 해시한 값이 보드의 값과 일치해야 한다. 이어 인증서의 서명과 다음 이미지의 해시를 검사한다. 개발자가 개인키를 사용하는 시점은 인증서에 서명할 때다. 부팅 중인 칩에는 그 서명을 검사할 공개키가 필요하다.

실무에서 틀리기 쉬운 부분이 공개키의 **바이트 표현**이다. PEM 파일에는 머리말과 줄바꿈도 있다. 같은 키를 DER로 인코딩하거나 좌표만 꺼내면 입력 길이부터 달라진다. 칩 문서가 요구하는 키 형식과 해시 입력 구간을 확인한 뒤에야 프로비저닝 도구의 출력과 비교할 수 있다.

## 같은 파일에 서명 두 개 붙여 보기

빈 디렉터리에서 OpenSSL로 시험용 키 두 쌍을 만들었다. 여기서는 공개키의 SubjectPublicKeyInfo를 DER로 인코딩해 SHA-256 지문을 계산한다. 예제의 `board.id` 파일이 보드에 저장할 값을 대신한다.

```bash
set -euo pipefail
umask 077
printf 'boot-stage-1' > stage.bin
for k in a b; do
    openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$k.key"
    openssl pkey -in "$k.key" -pubout -out "$k.pub"
    openssl pkey -pubin -in "$k.pub" -outform DER -out "$k.der"
    openssl dgst -sha256 -binary "$k.der" > "$k.id"
    openssl dgst -sha256 -sign "$k.key" -out "$k.sig" stage.bin
done
cp a.id board.id

for k in a b; do
    openssl dgst -sha256 -verify "$k.pub" -signature "$k.sig" stage.bin
    if cmp -s board.id "$k.id"; then
        echo "$k accepted"
    else
        echo "$k rejected"
    fi
done
```

```text
Verified OK
a accepted
Verified OK
b rejected
```

두 줄의 `Verified OK`는 각 서명이 짝이 맞는 공개키로 검증됐다는 뜻이다. 보드에 A의 지문을 남겼다고 가정한 `cmp`에서는 B가 걸렸다. 이 차이를 보려고 두 검사 결과를 한 화면에 찍었다.

예제에서는 누구나 `board.id`를 덮어쓸 수 있다. 실제 장치에서는 이 값과 비교 코드를 함께 보호해야 한다. 검증에 실패한 뒤 어떤 부팅 경로가 남는지도 칩의 수명 주기 설정에 달려 있다. [ST의 STM32MP25 보안 지침 12쪽](https://www.st.com/resource/en/user_manual/um3370-stm32mp25xx-security-guidance-for-sesip-3-certification-stmicroelectronics.pdf#page=12)은 인증을 강제하는 상태와 개발 중 검사해 볼 수 있는 상태를 구분한다.

내가 보드 확인표에 남길 항목도 세 가지로 좁혀졌다. 서명에 사용한 키의 지문, 장치에서 읽은 신뢰 기준, 인증에 실패했을 때의 동작이다. 정상 이미지가 한 번 부팅됐다는 기록으로는 마지막 칸이 비어 있다.

## 연재 목록

- **01. Boot ROM이 처음 믿는 공개키** (현재 글)
- [02. TF-A의 BL2가 FIP에서 읽는 것들](/posts/embedded-system/protocol-security/secure-boot-tf-a-fip-images/)
- [03. Linux에서 OP-TEE로 넘어가는 호출 한 번](/posts/embedded-system/protocol-security/secure-boot-trustzone-optee-call/)
- [04. Yocto에서 만든 TA가 최종 rootfs에 들어가기까지](/posts/embedded-system/protocol-security/secure-boot-yocto-optee-rootfs/)
- [05. OP-TEE의 TA 서명키를 바꿀 때 함께 빌드할 파일](/posts/embedded-system/protocol-security/secure-boot-optee-ta-signing/)
- [06. 카메라마다 다른 TLS 개인키와 인증서](/posts/embedded-system/protocol-security/secure-boot-device-tls-keys/)
- [07. 펌웨어 한 벌에 서명키와 암호화 키가 함께 쓰이는 이유](/posts/embedded-system/protocol-security/secure-boot-firmware-envelope/)
- [08. U-Boot FIT에 커널과 DTB를 한 쌍으로 서명하기](/posts/embedded-system/protocol-security/secure-boot-u-boot-fit-configuration/)
- [09. SquashFS의 한 블록을 바꿔 본 dm-verity 실험](/posts/embedded-system/protocol-security/secure-boot-dm-verity-squashfs/)
- [10. 개발 보드에서 통과한 펌웨어를 출하 보드에 올릴 때](/posts/embedded-system/protocol-security/secure-boot-dev-production-keys/)
- [11. 출하 펌웨어를 빌드하는 사람에게 필요한 권한](/posts/embedded-system/protocol-security/secure-boot-release-signing/)
- [12. 첫 부팅 도중 전원이 끊긴 장치의 키 등록](/posts/embedded-system/protocol-security/secure-boot-first-boot-enrollment/)
- [13. OTP 잠금 전후의 출하 검사표](/posts/embedded-system/protocol-security/secure-boot-otp-production-checks/)
- [14. 서명키를 폐기하기 전에 남겨 둘 부팅 경로](/posts/embedded-system/protocol-security/secure-boot-signing-key-revocation/)
- [15. eMMC 복구 시험에서 발견한 예전 접속 기록](/posts/embedded-system/protocol-security/secure-boot-rma-recovery/)
