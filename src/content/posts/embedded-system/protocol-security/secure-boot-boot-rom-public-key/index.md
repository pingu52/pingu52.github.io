---
title: "[Secure Boot] 01. Boot ROM이 처음 믿는 공개키"
published: 2026-11-17
description: "펌웨어에 실린 공개키를 어디까지 믿어도 되는지 Ambarella 공개 사양과 TF-A 문서로 뜯어본다. 키 두 쌍으로 같은 파일에 서명해 공개키 지문과 서명 검증 결과도 직접 비교해 봤다."
image: "./pingu-01.jpg"
tags: [Secure Boot, Boot ROM, OTP, Ambarella, OpenSSL]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

빌드 스크립트를 쭉 읽다 보니까 한 군데가 걸렸다. 이미지 만들 때 공개키를 같이 넣고 보드에선 그 키로 서명을 검사한다. 근데 가만 생각해 보면 좀 이상하다. 다음 빌드에서 키 쌍을 아예 새로 뽑고 이미지 안의 공개키까지 바꿔 끼우면? 서명 검사는 또 통과한다. 출하된 보드가 그 새 키를 막으려면 이미지 바깥에 기준이 하나 더 있어야 하는 거다.

그 기준이 어디 있는지 찾으려고 커널에서 부트로더로, 다시 전원을 켰을 때 칩이 제일 먼저 실행하는 코드까지 거슬러 올라갔다.

## CV22S 사양표의 보안 항목

카메라 SoC 스펙을 찾아볼 때 눈에 들어온 항목이다. [Ambarella의 보안 카메라 제품 페이지](https://www.ambarella.com/products/security/)에서 CV22S 세부 사양을 펼쳐 봤다.

![Ambarella CV22S의 공개 사양 중 Secure Boot, TrustZone, OTP가 적힌 항목](./cv22s-features.png)

*출처: Ambarella Security 제품 페이지, CV22S Key features 항목*

한 항목 안에 Secure Boot와 TrustZone, OTP가 나란히 적혀 있다. 우선 Secure Boot는 다음에 올릴 코드의 출처와 무결성을 확인하는 부팅 절차다. TrustZone은 실행 중에 자원 접근을 하드웨어 단에서 갈라놓는다. OTP(One-Time Programmable memory)는 한 번 써 둔 값을 그대로 유지하는 데 쓴다.

물론 OTP에 정확히 뭘 넣는지는 칩 설계마다 다르다. CV22S 공개 사양에서 알 수 있는 것도 이 기능들을 지원한다는 정도까지다. 그래서 실제 키 검증 흐름은 구현이 공개돼 있는 Arm Trusted Firmware-A(TF-A)를 기준으로 뜯어보기로 했다.

## 부팅할 때 이미 정해져 있는 값

TF-A의 [Trusted Board Boot 설계](https://tf-a.docs.trustedfirmware.org/en/latest/design/trusted-board-boot.html)를 보면 전제가 딱 두 개다. BL1은 바꿀 수 없는 ROM에 들어 있다는 점, 그리고 루트 공개키(ROTPK)나 그 해시를 믿을 수 있는 곳에서 읽어 온다는 점이다. 검증은 여기서 출발한다.

보드에 루트 공개키 해시가 들어 있다면 흐름은 단순하다. 먼저 인증서에서 공개키를 꺼내 같은 규칙으로 해시를 구한 뒤 보드의 값과 맞는지 대조한다. 여기서 맞아야 그다음으로 인증서 서명과 다음 이미지 해시 검사로 넘어간다. 개발자가 개인키를 꺼내 쓰는 건 인증서에 서명할 때뿐이다. 막상 부팅 중인 칩에 필요한 건 서명을 검증할 공개키 쪽이다.

근데 실무에서 틀리기 쉬운 건 공개키의 바이트 표현이다. PEM 파일에는 헤더 문자열이랑 줄바꿈도 같이 들어간다. 똑같은 키라도 DER로 인코딩하거나 좌표만 뽑으면 해시에 들어가는 입력 길이부터 달라진다. 칩 문서가 어떤 키 형식과 해시 입력 구간을 요구하는지 먼저 확인해야 프로비저닝 도구 출력과 제대로 비교해 볼 수 있다.

## 같은 파일에 서명 두 개 붙여 보기

직접 눈으로 확인해 보려고 빈 디렉터리에서 OpenSSL로 시험용 키 두 쌍을 뽑았다. 여기서는 공개키의 SubjectPublicKeyInfo를 DER로 인코딩해서 SHA-256 지문을 계산한다. 보드에 저장할 신뢰 기준 값은 `board.id` 파일로 대신했다.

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

결과를 보면 `Verified OK`가 두 번 다 뜬다. 각 서명이 자기 짝 공개키로는 둘 다 정상 검증됐다는 얘기다. 근데 보드에 A 지문을 심어 뒀다고 가정한 `cmp` 단계에서는 바로 B가 걸러진다. 이 차이를 한눈에 보려고 두 검사 결과를 일부러 한 화면에 같이 찍었다.

이 예제야 누구나 `board.id`를 덮어쓸 수 있다. 근데 실제 장비라면 이 기준 값이랑 비교 코드까지 같이 보호해야 한다. 게다가 검증에 실패한 뒤 어떤 부팅 경로가 남아 있는지도 칩 수명 주기 설정에 달려 있다. [ST의 STM32MP25 보안 지침 12쪽](https://www.st.com/resource/en/user_manual/um3370-stm32mp25xx-security-guidance-for-sesip-3-certification-stmicroelectronics.pdf#page=12)을 봐도 인증을 강제하는 상태와 개발 중에 검사해 볼 수 있는 상태를 따로 나눠 둔다.

여기까지 확인하고 나니 보드 확인표에 적어 둘 항목도 세 가지로 좁혀졌다. 서명에 쓴 키의 지문, 장치에서 읽어 온 신뢰 기준, 그리고 인증에 실패했을 때의 동작이다. 정상 이미지가 한 번 부팅됐다는 기록만 남겨 두면 정작 마지막 칸이 비게 된다.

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
