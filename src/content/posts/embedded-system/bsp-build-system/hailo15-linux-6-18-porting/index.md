---
title: "[Hailo15] 01. Linux 6.18 커널 포팅: 링크 성공 뒤에 남은 작업"
published: 2026-10-11
description: "Hailo15의 Linux 6.18 커널 포팅에서 vmlinux 링크가 통과한 뒤에야 드러난 드라이버 누락을 짚어 봤다. Kconfig와 SCMI·PWM 수정부터 Yocto의 Image·DTB·rootfs 빌드, 부팅 전 검증까지 실제 작업 흐름대로 따라간다."
image: ""
tags: [Hailo15, Linux, Kernel, Driver, Yocto, Kconfig]
category: "BSP & Build"
draft: false
---

Hailo15의 기존 SDK 드라이버를 Linux 6.18 커널로 옮기는 작업을 했다. 초반엔 그냥 컴파일 에러를 하나씩 잡는 싸움이었다. 디바이스 트리부터 PWM, DMA, I2C, DRM, SCMI 순서로 새 커널 API에 맞추고 나니 드디어 `vmlinux` 링크가 통과했다.

근데 막상 빌드에 들어간 설정과 바이너리를 다시 확인해 보니 빠진 드라이버가 있었다. Hailo15 플랫폼 설정과 SCMI가 아예 꺼져 있었고 미리 챙겨 둔 설정 fragment와 최종 `.config`도 안 맞았다. 링크 에러가 사라졌다고 끝이 아니었던 거다. 그때부터 실제로 어떤 코드가 빌드됐는지 하나씩 뜯어보는 작업이 이어졌다.

2026년 9월 21일부터 23일까지 Linux 6.18.52를 대상으로 커널 포팅과 부팅 준비를 진행한 기록이다. 장치별 패치나 세부 레지스터 설정은 빼고 공개 커널 API 수정, 설정 점검, 빌드 산출물 검증을 거친 순서를 담았다.

## 1. 드라이버 API를 고쳐 vmlinux 링크까지 갔다

기존 드라이버를 새 커널 트리에 옮겨 보면 헤더가 그대로 있어도 예전처럼 못 쓰는 곳이 꽤 나온다. 함수 인자가 달라지거나 구조체 멤버가 사라지기도 하고 아예 자원 할당 방식 자체가 바뀐 곳도 있다.

실제로는 이 순서대로 손봤다.

| 순서 | 수정한 부분 |
| --- | --- |
| 디바이스 트리 | dt-bindings 심볼을 맞추고 overlay 소스의 `.dtso` 확장자를 정리했다. |
| PWM·pinctrl | PWM 칩 할당을 `devm_pwmchip_alloc()`으로 옮기고 pinctrl에 필요한 헤더를 추가했다. |
| DMA·SoC | DMA 드라이버와 SoC 코드의 달라진 API를 맞췄다. |
| I2C·overlay | I2C 콜백과 `of_overlay_fdt_apply()` 호출을 새 시그니처로 바꿨다. |
| DRM | GEM CMA helper를 DMA helper로 옮기고 fbdev 연결과 드라이버 해제 콜백을 고쳤다. |
| EDAC·GPIO·SCMI | 콜백과 선언을 정리한 뒤 SCMI Makefile 연결과 DRM Kconfig를 손봤다. |

함수 이름 하나만 갈아 끼우면 끝나는 곳도 있었지만 PWM처럼 할당 구조 자체를 건드려야 하는 곳도 있었다. 원래 코드는 드라이버 구조체 안에 `pwm_chip`을 그대로 넣어 둔 식이었다. 이걸 새 할당 API와 private data 접근 구조에 맞춰 손봤다. [Linux 6.18 PWM API 선언](https://github.com/torvalds/linux/blob/v6.18/include/linux/pwm.h)

콜백 시그니처도 대충 뭉뚱그려 고치면 안 됐다. Linux 6.18의 `platform_driver`를 보면 `probe`는 여전히 `int`를 돌려주고 `remove`만 `void`다. "콜백이 바뀌었다"는 말만 듣고 둘 다 똑같이 손대면 초기화 실패를 돌려주던 경로까지 망가진다. 그래서 대상 커널 헤더를 직접 열어 각 콜백 타입부터 확인했다. [Linux 6.18 platform_driver 정의](https://github.com/torvalds/linux/blob/v6.18/include/linux/platform_device.h)

SCMI 쪽은 선언을 추가한 뒤에도 링크 단계 연결을 따로 챙겨야 했다. 구현 파일이 소스 트리에 멀쩡히 있어도 Makefile에서 필요한 오브젝트를 안 묶어 주면 링크할 때 함수 정의를 못 찾는다. DRM도 새 helper에 맞춰 Kconfig를 고쳤다.

여기까지 밀어붙이니 일단 `vmlinux`는 만들어졌다. 문제는 그다음이었다. 설정해 둔 드라이버가 진짜로 다 들어갔을까?

## 2. 빌드가 성공했는데 필요한 드라이버가 빠져 있었다

처음 링크가 통과한 바이너리를 훑어보니 DRM과 DMA 관련 심볼은 잡혔다. 근데 SCMI, PWM, pinctrl 등은 들어갔다고 확인할 수 없었다.

이상해서 최종 `.config`를 열어 보니 딱 이 두 항목이 꺼져 있었다. 당시 설정에서 해당 줄만 추린 거다.

```text
# CONFIG_ARCH_HAILO15 is not set
# CONFIG_ARM_SCMI_PROTOCOL is not set
```

`CONFIG_ARCH_HAILO15`는 Hailo15 플랫폼 코드가 빌드되는 조건에 물려 있다. 공개 SDK에도 같은 플랫폼 설정이 들어 있다. `CONFIG_ARM_SCMI_PROTOCOL`은 SCMI 코어를 켜는 설정이다. 이 조건들이 꺼져 있으면 해당 경로의 코드가 아예 빌드 대상에서 빠져 버릴 수 있다. [Hailo SDK의 플랫폼 Kconfig](https://github.com/hailo-ai/linux-yocto-hailo/blob/1.12.1/arch/arm64/Kconfig.platforms)

빌드 성공 여부는 어디까지나 현재 선택된 설정만 기준으로 판정한다. **필요한 드라이버가 설정에서 빠져 있으면 그 코드의 컴파일 오류도 겉으론 안 드러난다.**

준비해 둔 fragment와 실제 `.config`를 대조해 보니 16개 항목이 어긋나 있었다. fragment 파일에 `=y`를 적어 뒀다고 확인을 끝낼 일이 아니었다. 설정이 실제로 합쳐진 뒤에 최종값이 어떻게 떨어졌는지까지 확인해야 했다.

Kconfig 옵션엔 `depends on` 같은 의존 조건이 걸려 있고 상위 메뉴 조건도 하위 옵션으로 그대로 내려온다. 요청한 옵션이 최종 `.config`에 안 남았다면 옵션 이름과 의존 조건을 같이 뜯어봐야 한다. 그렇다고 `select`를 추가해 강제로 켜는 방식도 조심해야 한다. `select`는 대상 옵션의 의존 조건을 안 따지고 그냥 값을 올려 버릴 수 있다. [Linux Kconfig 의존 관계 설명](https://docs.kernel.org/6.18/kbuild/kconfig-language.html)

이때부터 설정 확인을 아예 빌드 순서에 박아 넣었다. 기준 설정을 먹여서 `.config`를 뽑은 뒤 차이부터 확인하고 거기서 이상이 없을 때만 커널과 모듈을 빌드했다.

두 개의 전체 설정 파일을 비교할 땐 아래 명령을 쓸 수 있다. 커널 소스 루트에서 돌리는 설명용 예시다. `config.expected`가 기준 설정이고 `build/.config`는 출력 디렉터리의 최종 설정을 뜻한다.

```bash
scripts/diffconfig config.expected build/.config
```

`scripts/diffconfig`로 바뀐 항목을 훑어볼 수는 있다. 다만 fragment에 지정한 항목만 콕 집어 대조하려면 따로 비교해야 한다. 이번엔 `y`와 `m`, 비활성화 상태는 물론 숫자·문자열 값까지 같이 맞춰 보게 검사를 붙여 뒀다. [Linux 설정 비교 방법](https://docs.kernel.org/6.18/kbuild/kconfig.html)

## 3. 최종 설정을 맞추고 모듈을 빌드했다

Hailo15 플랫폼과 SCMI 등 필요한 옵션을 다 맞춘 뒤 커널을 다시 빌드했다. 그러고 나서 모듈로 빼 둔 코드들도 마저 빌드를 돌렸다.

그랬더니 모듈 쪽에서 수정할 게 또 튀어나왔다. PHY 드라이버의 `remove` 콜백, USB gadget에서 쓰는 타이머 API와 파일 속성 변경 호출을 맞추고 빠진 공통 헤더도 정리했다. 타이머 코드는 `from_timer()`와 `del_timer_sync()`를 대상 커널의 `timer_container_of()`와 `timer_delete_sync()`로 갈아 끼웠다. `vmlinux` 링크 뒤에도 모듈로 골라 둔 코드 빌드가 한 단계 더 남아 있었다. [Linux 6.18 타이머 API](https://github.com/torvalds/linux/blob/v6.18/include/linux/timer.h)

## 4. Yocto에서 Image·DTB·모듈과 rootfs를 만들었다

드라이버와 설정을 맞춘 뒤엔 바로 Yocto 빌드에 붙였다. 커널 레시피가 개발 중인 소스 트리를 `externalsrc`로 가리키게 하고 검증용 설정은 레이어 쪽에 넣어 뒀다. configure 단계에서 이 설정을 적용하게 잡아 둬서 개발 트리에 남아 있던 `.config`가 빌드 입력을 멋대로 결정하지 못하게 막았다.

이 레시피는 `kernel`과 `externalsrc` 클래스를 쓰는 구성이다. 그래서 보통 쓰는 `linux-yocto` 레시피와 태스크가 똑같을 거라 가정하지 않고 생성된 `.config`를 따로 대조했다. `kernel_configcheck` 태스크가 들어 있는 구성이라면 요청한 옵션이 최종 설정에서 빠졌는지 자동으로 걸러 주는 기능도 쓸 수 있다. [Yocto 커널 설정 검증](https://docs.yoctoproject.org/5.2.4/kernel-dev/common.html#validating-configuration)

빌드 산출물은 용도별로 체크 포인트를 나눴다.

- **`vmlinux`**: ELF 안에 필요한 드라이버 심볼이 들어갔는지 본다.
- **`Image`**: ARM64 부팅 이미지 형식이 맞는지 확인한다.
- **DTB**: 타깃 보드의 장치 연결 정보와 드라이버 매칭 정보를 점검한다.
- **모듈**: 모듈 아카이브에 필요한 `.ko` 파일이 들어갔는지 훑는다.
- **rootfs**: init과 UART 로그인 서비스, 해당 커널의 모듈이 제대로 실렸는지 확인한다.

알고 보니 처음 링크만 통과했을 땐 `arch/arm64/boot/Image`가 아예 안 만들어져 있었다. ARM64 부팅 인터페이스는 `Image` 헤더와 디바이스 트리 전달 조건 등을 따로 정해 두고 있다. 그래서 ELF가 나온 것과 보드에 올릴 부팅 이미지가 준비된 걸 별개로 나눠 확인했다. [Linux 6.18 ARM64 부팅 조건](https://docs.kernel.org/6.18/arch/arm64/booting.html)

산출물 확인에 쓰는 설명용 명령은 대략 이렇다. 크로스 빌드와 binutils가 잡힌 환경을 기준으로 했고 `build/`는 문서용 경로라 실제 Yocto 커널 빌드 디렉터리로 바꿔 넣어야 한다.

```bash
file build/vmlinux build/arch/arm64/boot/Image
aarch64-linux-gnu-nm --defined-only build/vmlinux > kernel-symbols.txt
```

심볼이 대충 몇 개 찍히는지만 세어 봐서는 드라이버가 제대로 들어갔는지 알기 어려웠다. 확인할 드라이버마다 대표 심볼을 정해 검사했고 모듈은 아카이브 목록에서 따로 확인했다. 바이너리에 심볼이 들어 있다는 결과와 실제 하드웨어에서 드라이버가 초기화됐다는 결과도 따로 떼어 봤다.

rootfs는 `core-image-minimal` 기준으로 ext4 이미지, 압축 아카이브, 패키지 manifest를 뽑았다. 커널 모듈은 아카이브만 보지 않고 rootfs 안과 manifest까지 같이 대조했다. 부팅 뒤에 모듈을 불러 쓰려면 커널 버전이 딱 맞는 파일이 파일시스템 안에 들어 있어야 한다.

빌드 트리의 `Image`·DTB와 배포 디렉터리 파일이 같은지도 대조했다. 확인을 끝낸 배포 파일에는 해시를 따로 남겨 뒀다. 나중에 보드에 올린 파일이 어느 빌드 산출물인지 바로 확인할 수 있게 하려는 용도다.

## 5. SCMI·PWM을 다시 검토하고 부팅 경로를 채웠다

커널과 rootfs까지 뽑아 놓고 나서 드라이버 연결 상태와 오류 처리를 한 번 더 훑었다.

### SCMI 식별자와 PWM 등록 실패 처리

설정이 맞더라도 드라이버와 장치가 제대로 물리는지는 따로 확인해야 했다. SCMI 쪽을 보니 드라이버가 등록하는 프로토콜 식별자가 디바이스 트리와 펌웨어가 쓰는 값과 어긋난 곳이 있었다. 포팅하다가 식별자 선언이 예전 값과 달라진 부분을 고쳤다.

SCMI는 시스템 펌웨어와 통신해서 클록이나 reset 같은 기능을 다루는 인터페이스다. 이 단계에선 코어 설정, 벤더 프로토콜 등록, 디바이스 트리 연결 정보를 한꺼번에 대조하고 바이너리에 등록 함수까지 들어갔는지 확인했다. 실제 펌웨어와 주고받는 통신 자체는 나중에 보드에서 확인할 항목으로 남겼다.

PWM에서는 오류 처리가 하나 빠져 있는 걸 잡았다. 칩 할당을 새 API로 갈아 끼우다가 등록 실패 경로에서 클록을 정리하는 코드가 누락돼 있었다.

흐름만 떼어 놓고 보면 이렇다.

```text
클록 획득
  → 클록 활성화
  → PWM 칩 등록
      성공: 드라이버 초기화 계속
      실패: 활성화한 클록 정리 후 오류 반환
```

`devm_pwmchip_alloc()`은 PWM 칩을 할당하면서 장치 자원 관리 쪽에 해제 동작을 걸어 둔다. 근데 따로 켜 둔 클록까지 알아서 꺼 주지는 않는다. `clk_prepare_enable()` 다음에 `pwmchip_add()`가 실패하면 켜 놨던 클록도 직접 정리해야 한다. 빠졌던 실패 경로에 `clk_disable_unprepare()`를 다시 넣어 뒀다. [Linux 6.18 devm_pwmchip_alloc 구현](https://github.com/torvalds/linux/blob/v6.18/drivers/pwm/core.c)

컴파일러나 링커는 이런 실패 경로 누락을 알려 주지 않는다. 그래서 할당 API를 손본 곳은 초기화 성공 경로와 실패 경로를 처음부터 끝까지 다시 따라가 봤다.

### Mailbox와 SD/eMMC 드라이버

이미지와 rootfs를 만든 뒤에도 실제 부팅에 꼭 필요한 드라이버가 더 없는지 확인했다. 이 단계에서 PL320 mailbox 연결과 Hailo SD/eMMC 드라이버를 추가로 옮겼다.

SCMI는 Kconfig에서 고른 transport와 디바이스 트리의 통신 경로가 딱 맞아야 돌아간다. 이번 보드의 mailbox 전송 구성을 확인하면서 mailbox 드라이버, SCMI 연결, 클록과 reset 경로를 같이 맞췄다.

SD/eMMC는 당장 rootfs를 읽어 와야 하는 경로라 먼저 챙겼다. UART 콘솔, 타이머, 저장매체 드라이버, 클록·reset, ext4처럼 부팅 중에 바로 쓰는 기능은 최종 설정에 built-in으로 들어갔는지 검사했다.

바로 여기서 `y`와 `m`의 차이가 갈린다. 별도 initramfs가 먼저 필요한 모듈을 올려 주는 구성이 아니면 rootfs 안의 모듈에 기대서 그 rootfs를 읽을 수는 없다. 그래서 초기 부팅 경로에 걸린 기능만 골라 built-in으로 준비했다. 그렇다고 드라이버를 죄다 `y`로 밀어 넣진 않았다.

디바이스 트리에서는 SD/eMMC 노드의 상태, 클록 입력, PHY 설정, DMA 메모리 풀을 확인했다. 보드 변형용 overlay까지 적용해 본 뒤 저장매체 노드가 실제로 활성화되는지 검사했다. DTB 파일이 하나 나왔다는 것만으론 부팅에 쓸 구성을 확인할 수 없었다.

검증 스크립트에는 최종 설정 대조, 개별 심볼, 드라이버 매칭 정보, DT 속성, 모듈·rootfs 포함 여부를 한꺼번에 넣었다. ext4 이미지는 읽기 전용 파일시스템 검사로 확인했고 압축 파일 무결성도 같이 챙겼다.

## 6. 이 단계에서 확인한 결과

2026년 9월 23일 기준으로 커널과 rootfs 재빌드가 통과했고 산출물 대상 정적 검사 85개도 전부 통과했다. 처음 링크만 통과했을 때 빠져 있던 설정과 드라이버를 다 채워 넣고 ARM64 `Image`, DTB, 모듈, rootfs까지 확인을 마친 상태였다.

물론 이 시점엔 새 커널의 실제 보드 부팅이나 SCMI 통신, SD/eMMC 실매체 I/O는 아직 확인하지 않았다. ISP·DSP 전체 API 이식과 영상 동작도 이 단계 범위엔 들어가지 않는다. U-Boot가 쓰는 FIT 구성과 서명 조건 역시 보드 부팅 단계에서 따로 챙겨야 할 몫이었다.

그 뒤 작업에선 실제 보드에 Linux 6.18.52를 올려 부팅과 영상 스트림까지 확인했다. 이 얘기는 UART로 부팅 상태를 확인한 순서부터 다른 글로 이어 쓸 예정이다.

이번 작업을 거치면서 빌드 성공을 보는 기준 자체가 달라졌다. `vmlinux`가 나왔다고 끝내지 않고 최종 설정을 먼저 대조해 필요한 드라이버가 진짜 들어갔는지 확인했다. 그다음 배포할 이미지와 rootfs까지 챙겼다. 확인 범위를 부팅 준비 단계까지 넓혀 놓으니 링크 오류만 잡을 땐 안 보이던 누락들이 그제야 눈에 들어왔다.

### 함께 읽기

- [Yocto 프로젝트 이해하기](/posts/embedded-system/bsp-build-system/yocto-understanding/)
- [크로스 컴파일러만 설치하면 끝일까? SDK와 sysroot 이해하기](/posts/embedded-system/bsp-build-system/cross-compilation-sdk-sysroot/)
