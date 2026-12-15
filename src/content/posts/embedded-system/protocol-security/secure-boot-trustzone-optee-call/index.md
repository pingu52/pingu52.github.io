---
title: "[Secure Boot] 03. Linux에서 OP-TEE로 넘어가는 호출 한 번"
published: 2026-11-21
description: "Arm TrustZone 환경에서 Linux 앱이 TA를 여는 과정을 따라간다. SMC를 쓰는 구성에서 libteec, 커널 드라이버, 보안 모니터와 tee-supplicant가 맡는 일을 살펴본다."
image: "./pingu-03.jpg"
tags: [Secure Boot, Arm, TrustZone, OP-TEE, Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

카메라에서 TLS 개인키 연산을 OP-TEE에 맡기는 작업을 하다 보면 로그를 세 군데서 보게 된다. 부팅 때 UART에 찍힌 OP-TEE 버전, Linux의 드라이버 메시지, 웹 서버가 남긴 오류다. 셋 다 OP-TEE라는 이름을 쓰지만 시간 순으로 놓으면 한참 떨어져 있다.

부팅 로그에서 버전은 확인했다. 그다음에는 웹 서버가 요청한 연산이 어디까지 갔는지 궁금했다. Linux에서 파일로 배포한 TA(Trusted Application)를 처음 여는 경우를 따라가 보자.

## Arm에서 말하는 두 실행 환경

![Arm 공식 사이트의 TrustZone for Cortex-A 소개 화면](./arm-trustzone.png)

[Arm의 Cortex-A용 TrustZone 설명](https://www.arm.com/technologies/trustzone-for-cortex-a)은 프로세서와 메모리, 주변장치에 보안 속성이 적용된다고 설명한다. 아래 그림은 AArch64에서 Linux와 OP-TEE를 함께 쓰는 예다. Linux의 드라이버가 SMC(Secure Monitor Call)를 실행하면 EL3의 모니터가 두 환경 사이의 전환을 맡는다. FF-A를 쓰는 구성은 전달 경로가 달라진다.

![Normal World의 웹 서버가 libteec와 커널을 거쳐 Secure World의 TA를 호출한다. OP-TEE가 파일을 요청하면 Linux의 tee-supplicant가 응답한다.](./trustzone-call.png)

*Arm의 [TrustZone for AArch64 12쪽 그림 3-3](https://documentation-service.arm.com/static/6720fa78d037e313ed5ab346#page=12)과 [Linux OP-TEE 드라이버 문서](https://docs.kernel.org/tee/op-tee.html)를 참고해 호출 경로를 그렸다.*

예를 들어 Normal World에서 실행 중인 앱이 개인키로 서명을 요청한다. Secure World의 TA가 키를 관리한다면 두 환경이 공유하는 버퍼로 넘길 것은 연산에 필요한 입력과 결과다. 앱이 전달한 길이와 객체 식별자, 그 객체를 사용할 권한은 TA에서 검사해야 한다. 두 환경을 나눠도 입력값의 출처는 Linux 앱에 남아 있다.

## 세션을 여는 동안 Linux로 돌아오는 이유

앱에서 `TEEC_InitializeContext`로 컨텍스트를 만들고 `TEEC_OpenSession`에 TA의 UUID를 건넨다. `libteec`가 커널의 TEE 인터페이스를 사용하고 드라이버가 OP-TEE에 요청을 보낸다. 여기서 앱은 세션이 열리기를 기다린다.

OP-TEE가 요청받은 TA를 Linux 파일시스템에서 읽어야 한다면 도중에 Linux 쪽으로 RPC를 보낸다. `tee-supplicant`가 해당 파일을 찾아 전달한다. OP-TEE는 전달받은 TA의 서명을 검사한 뒤 로드한다. 세션 열기가 끝나야 앱이 `TEEC_InvokeCommand`로 TA에 작업을 맡길 수 있다.

앱이 요청을 보낸 쪽과 TA 파일을 읽어 주는 쪽은 사용하는 장치 노드부터 다르다.

| Linux에서 확인할 대상 | 맡은 일 |
| --- | --- |
| `/dev/teeN` | 일반 클라이언트가 쓰는 TEE 인터페이스 |
| `/dev/teeprivN` | supplicant가 요청을 받는 인터페이스 |
| `<UUID>.ta` | REE 파일시스템 방식으로 배포한 사용자 TA |

`N`은 장치 번호다. 보드에서 `ls -l /dev/tee*`로 노드와 권한을 보고 서비스 계정에서 해당 노드를 열 수 있는지도 확인한다. [Linux TEE 사용자 공간 API](https://docs.kernel.org/userspace-api/tee.html)

## 로그에 UUID와 실패한 함수를 남긴다

한 줄에 `OP-TEE error`만 찍히면 다음 부팅에서도 같은 화면을 보게 된다. 클라이언트에서는 API 이름과 반환 코드, 제공되는 경우 `returnOrigin`, 요청한 TA의 UUID를 한 묶음으로 남기는 편이 좋다. 개인키나 연산 입력을 출력할 필요는 없다.

컨텍스트 생성에서 실패했다면 드라이버와 장치 노드부터 본다. 세션 열기에서 막혔다면 UUID와 TA의 배포 방식, supplicant의 파일 접근, 서명키를 확인한다. 세션을 열고 특정 명령에서만 실패했다면 TA가 요구하는 매개변수와 객체 권한까지 범위가 좁아진다.

여기서 파일을 찾는 순서는 [TA의 종류](https://optee.readthedocs.io/en/latest/architecture/trusted_applications.html)에 따라 바뀐다. Early TA는 OP-TEE 이미지에 포함되고 Pseudo TA는 코어 안에서 실행된다. 내가 rootfs에서 UUID를 찾기 전에 빌드 설정을 여는 이유다.

부팅 인증 여부는 ROM과 부트로더가 남긴 검증 기록에서 확인한다. 웹 서버가 어느 TA까지 도달했는지는 세션과 명령의 결과에서 찾는다. 장애가 생겼을 때 두 시간을 한 로그에 붙여 놓으면 커널이 올라오기 전과 서비스가 시작한 뒤를 구별하기 쉽다.

---

[이전 글 · TF-A의 BL2가 FIP에서 읽는 것들](/posts/embedded-system/protocol-security/secure-boot-tf-a-fip-images/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · Yocto에서 만든 TA가 최종 rootfs에 들어가기까지](/posts/embedded-system/protocol-security/secure-boot-yocto-optee-rootfs/)
