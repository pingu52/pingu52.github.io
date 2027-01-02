---
title: "[Secure Boot] 03. Linux에서 OP-TEE로 넘어가는 호출 한 번"
published: 2026-11-21
description: "Arm TrustZone 환경에서 Linux 앱이 TA를 열 때 호출이 어디를 거쳐 넘어가는지 뜯어봤다. SMC를 쓰는 구성에서 libteec, 커널 드라이버, 보안 모니터, tee-supplicant가 각자 맡는 일도 같이 짚어 둔다."
image: "./pingu-03.jpg"
tags: [Secure Boot, Arm, TrustZone, OP-TEE, Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

카메라에서 TLS 개인키 연산을 OP-TEE에 맡기는 작업을 하다 보면 로그를 세 군데서 보게 된다. 부팅 때 UART에 찍힌 OP-TEE 버전, Linux 드라이버 메시지, 웹 서버가 남긴 오류다. 셋 다 똑같이 OP-TEE라는 이름을 달고 나오는데 시간 순으로 놓아 보면 시점이 한참 떨어져 있다.

부팅 로그에서 버전까지는 확인했다. 그다음 궁금한 건 웹 서버가 요청한 연산이 실제로 어디까지 가느냐였다. Linux에서 파일로 배포한 TA(Trusted Application)를 처음 여는 흐름부터 하나씩 뜯어봤다.

## Arm에서 말하는 두 실행 환경

![Arm 공식 사이트의 TrustZone for Cortex-A 소개 화면](./arm-trustzone.png)

[Arm의 Cortex-A용 TrustZone 설명](https://www.arm.com/technologies/trustzone-for-cortex-a)을 보면 프로세서와 메모리, 주변장치 전반에 보안 속성이 적용된다고 나온다. 아래 그림은 AArch64에서 Linux와 OP-TEE를 같이 쓰는 구성이다. Linux 드라이버가 SMC(Secure Monitor Call)를 실행하면 EL3의 모니터가 두 환경 사이를 전환해 준다. FF-A를 쓰는 구성이라면 전달 경로가 달라진다.

![Normal World의 웹 서버가 libteec와 커널을 거쳐 Secure World의 TA를 호출한다. OP-TEE가 파일을 요청하면 Linux의 tee-supplicant가 응답한다.](./trustzone-call.png)

*Arm의 [TrustZone for AArch64 12쪽 그림 3-3](https://documentation-service.arm.com/static/6720fa78d037e313ed5ab346#page=12)과 [Linux OP-TEE 드라이버 문서](https://docs.kernel.org/tee/op-tee.html)를 참고해 호출 경로를 그렸다.*

예를 들어 Normal World에서 도는 앱이 개인키로 서명을 요청한다. Secure World의 TA가 키를 관리한다면 공유 버퍼로 넘길 건 연산에 필요한 입력과 결과다. 이때 앱이 건넨 길이와 객체 식별자, 그 객체를 쓸 권한은 TA 쪽에서 직접 검사해야 한다. 환경을 둘로 갈라 놔도 입력값은 어차피 Linux 앱에서 넘어온다.

## 세션을 여는 동안 Linux로 돌아오는 이유

먼저 앱에서 `TEEC_InitializeContext`로 컨텍스트를 만든 뒤 `TEEC_OpenSession`에 TA의 UUID를 넘긴다. 그러면 `libteec`가 커널의 TEE 인터페이스를 타고 들어가고 드라이버가 OP-TEE에 요청을 보낸다. 앱은 그 상태에서 세션이 열리길 기다린다.

근데 여기서 잠깐 Linux 쪽으로 호출이 되돌아오는 구간이 생긴다. OP-TEE가 요청받은 TA를 Linux 파일시스템에서 읽어 와야 하는 경우다. 이때 OP-TEE가 도중에 Linux로 RPC를 보내면 `tee-supplicant`가 그 파일을 찾아 올려 준다. OP-TEE는 받아 온 TA의 서명을 먼저 검사한 뒤 로드한다. 이 과정까지 마치고 세션이 열려야 앱이 `TEEC_InvokeCommand`로 TA에 작업을 맡길 수 있다.

실제로 앱이 요청을 넣는 쪽이랑 TA 파일을 읽어다 주는 쪽은 쓰는 장치 노드부터 다르다.

| Linux에서 확인할 대상 | 맡은 일 |
| --- | --- |
| `/dev/teeN` | 일반 클라이언트가 쓰는 TEE 인터페이스 |
| `/dev/teeprivN` | supplicant가 요청을 받는 인터페이스 |
| `<UUID>.ta` | REE 파일시스템 방식으로 배포한 사용자 TA |

여기서 `N`은 장치 번호다. 보드에서 `ls -l /dev/tee*`로 노드와 권한을 확인하고 실제 서비스 계정으로 그 노드를 열 수 있는지도 챙겨 본다. 관련 내용은 [Linux TEE 사용자 공간 API](https://docs.kernel.org/userspace-api/tee.html) 문서에 정리돼 있다.

## 로그에 UUID와 실패한 함수를 남긴다

로그에 달랑 `OP-TEE error` 한 줄만 찍혀 있으면 다음 부팅 때도 똑같은 화면을 또 보게 된다. 클라이언트 쪽에서는 API 이름과 반환 코드, 요청한 TA의 UUID, 그리고 `returnOrigin`이 나오는 호출이면 그 값까지 한 묶음으로 남겨 두는 편이 낫다. 물론 개인키나 연산 입력값까지 출력할 필요는 없다.

이렇게 남겨 두면 어디서 막혔는지 단계별로 바로 갈린다. 컨텍스트 생성부터 깨지면 드라이버와 장치 노드 쪽을 먼저 본다. 세션 열기에서 걸렸을 때는 볼 게 좀 더 늘어나는데 UUID와 TA 배포 방식, supplicant의 파일 접근, 서명키를 차례로 확인한다. 세션은 멀쩡히 열렸는데 특정 명령에서만 실패한다면 범위가 확 좁아진다. 그때는 TA가 요구하는 매개변수와 객체 권한 쪽을 따져 본다.

참고로 파일을 찾는 순서 자체도 [TA의 종류](https://optee.readthedocs.io/en/latest/architecture/trusted_applications.html)에 따라 달라진다. Early TA는 아예 OP-TEE 이미지 안에 들어가 있고 Pseudo TA는 코어 내부에서 돈다. 그래서 나도 rootfs부터 뒤져서 UUID를 찾기 전에 빌드 설정을 먼저 열어 본다.

부팅 자체의 인증 여부는 ROM과 부트로더가 남긴 검증 기록을 보면 된다. 웹 서버가 어느 TA까지 닿았는지는 세션과 명령 결과 쪽에서 찾는다. 장애가 났을 때 이 두 시점의 로그를 한곳에 붙여 두면 커널이 올라오기 전 문제인지 서비스가 뜬 뒤 문제인지 가려내기 훨씬 수월하다.

---

[이전 글 · TF-A의 BL2가 FIP에서 읽는 것들](/posts/embedded-system/protocol-security/secure-boot-tf-a-fip-images/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · Yocto에서 만든 TA가 최종 rootfs에 들어가기까지](/posts/embedded-system/protocol-security/secure-boot-yocto-optee-rootfs/)
