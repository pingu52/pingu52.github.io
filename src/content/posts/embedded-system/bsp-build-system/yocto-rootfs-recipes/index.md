---
title: "[Yocto] rootfs 수정사항을 레시피로 관리하기"
published: 2026-10-14
description: "Yocto 보드에서 고친 설정과 서비스를 다음 rootfs 이미지에도 넣으려면 뭘 남겨야 할까? do_install, systemd, packagegroup, IMAGE_INSTALL을 연결한 예제로 설치와 패키징 단계를 가르고 설정 보존 범위까지 정리했다."
image: "./yocto-rootfs-cover.png"
tags: [Yocto, BitBake, Embedded Linux, RootFS, systemd]
category: "BSP & Build"
categoryPath:
  - "Embedded System"
  - "BSP & Build"
draft: false
lang: "ko"
---

Yocto 보드에서 설정 파일을 고치고 서비스를 등록하면 당장은 원하는 대로 돌아간다. 근데 다음 rootfs 이미지를 새로 만들면 보드에서 바꾼 내용은 싹 빠져 있다. 빌드 입력 쪽에 변경을 안 남겨 뒀으니 당연하다.

다음 이미지에도 같은 구성을 넣으려면 수정한 파일과 설치 규칙을 레이어에 남겨 둬야 한다. 파일을 복사하는 선에서 끝내지 않고 패키징과 이미지 포함까지 쭉 이어야 한다.

메시지를 한 번 출력하는 작은 서비스 예제로 그 경로를 처음부터 끝까지 정리했다. 기준은 Yocto 6.0(Wrynose) 공식 문서다. 예제는 systemd를 쓰는 별도 실습 환경을 전제로 한다.

## 보드의 rootfs와 빌드 입력은 다르다

rootfs는 보드에서 `/`로 보이는 루트 파일시스템이다. Yocto 빌드는 이미지에 넣을 패키지를 골라 `do_rootfs` 단계에서 루트 파일시스템을 짜 맞춘다. 보드에서 직접 손댄 파일을 새 이미지에도 넣으려면 그 변경을 빌드 입력 쪽에 반영해야 한다. [Yocto 이미지 생성 과정](https://docs.yoctoproject.org/6.0/overview-manual/concepts.html#image-generation)

우선 어디를 고쳤는지부터 따져 봐야 한다. 똑같이 파일을 건드렸어도 위치에 따라 남기는 방식이 달라진다.

| 고친 위치 | 지금 달라지는 것 | 다음 빌드에 남길 방법 |
| --- | --- | --- |
| 실행 중인 보드의 `/etc` | 그 보드의 설정 | 기본 설정 파일과 설치 규칙을 레시피에 반영 |
| 레시피 작업 디렉터리의 파일 | 현재 작업 중인 파일 | 원본 소스나 레이어의 패치로 반영 |
| 생성된 rootfs 디렉터리 | 현재 생성물 | 해당 파일을 설치하는 레시피 수정 |
| 레이어에 등록한 소스와 설정 | 빌드 입력 | Git에 기록하고 이미지 포함 여부 확인 |

재부팅이랑 이미지 교체도 헷갈리기 쉽다. 쓰기 가능한 파일시스템이라면 보드에서 바꾼 설정이 재부팅 뒤에도 남을 수 있다. 근데 rootfs 자체를 새 이미지로 교체할 때 그 변경이 살아남을지는 업데이트 방식과 저장 공간 구성에 달려 있다.

여기서 먼저 잡을 목표는 하나다. 같은 레이어로 다시 빌드하면 기본 파일과 서비스 구성이 그대로 다시 들어오게 만드는 거다. 사용자가 바꾼 설정을 펌웨어 업데이트 뒤에도 살려 두는 문제는 뒤에서 따로 다룬다.

## 작은 실습 레이어 준비하기

Yocto 빌드 환경은 이미 초기화했고 현재 디렉터리도 빌드 디렉터리인 상태로 시작한다. 빌드 환경 잡는 법은 [STM32MP2 OpenSTLinux 빌드 가이드](/posts/embedded-system/bsp-build-system/openstlinux-stm32mp25-build/)에 따로 적어 뒀다.

일단 새 레이어 하나를 만들고 빌드에 붙인다.

```bash
bitbake-layers create-layer ../meta-rootfs-demo
bitbake-layers add-layer ../meta-rootfs-demo
bitbake-layers show-layers
```

Poky의 별도 실습 빌드라면 `conf/local.conf`에 아래 두 줄을 맞춘다. 이미 `MACHINE` 항목이 들어 있다면 중복으로 추가하지 말고 값만 바꾼다.

```text
MACHINE = "qemux86-64"
INIT_MANAGER = "systemd"
```

실제 BSP를 쓰고 있다면 그 BSP의 `MACHINE`과 배포판 설정을 따르면 된다. `INIT_MANAGER = "systemd"`는 빌드 전체의 init 시스템을 고르는 설정이라서 기존 제품이라면 원래 쓰던 설정을 그대로 가져간다. [Yocto init 시스템 선택](https://docs.yoctoproject.org/6.0/dev-manual/init-manager.html#using-systemd)

이번 레이어에 채워 넣을 파일 구조는 이렇다. `create-layer`가 만든 `conf/layer.conf`는 손대지 않고 그대로 쓴다.

```text
meta-rootfs-demo/
├── conf/
│   └── layer.conf
├── recipes-demo/
│   └── demo-runtime/
│       ├── demo-runtime_1.0.bb
│       └── files/
│           ├── demo-runtime
│           ├── demo-runtime.conf
│           └── demo-runtime.service
└── recipes-core/
    ├── packagegroups/
    │   └── packagegroup-demo.bb
    └── images/
        └── demo-image.bb
```

## 파일과 서비스를 레시피로 설치하기

우선 `files/demo-runtime`에 셸 스크립트부터 만든다. 외부 프로그램 없이 환경 변수에 담긴 메시지만 찍어 주는 단순한 스크립트다.

```sh title="files/demo-runtime"
#!/bin/sh
# SPDX-License-Identifier: MIT
set -eu

: "${DEMO_MESSAGE:?DEMO_MESSAGE must be set}"
printf '%s\n' "$DEMO_MESSAGE"
```

`files/demo-runtime.conf`는 systemd가 읽어 들일 환경 설정 파일이다.

```ini title="files/demo-runtime.conf"
DEMO_MESSAGE="hello from recipe"
```

서비스 파일은 표준 `/etc`와 `/usr/bin` 경로에 맞춰 적는다.

```ini title="files/demo-runtime.service"
[Unit]
Description=Rootfs recipe demonstration

[Service]
Type=oneshot
EnvironmentFile=/etc/demo-runtime.conf
ExecStart=/usr/bin/demo-runtime
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
```

`Type=oneshot`이라서 메시지를 출력하고 나면 프로세스는 바로 끝난다. 거기에 `RemainAfterExit=yes`를 넣어 둬야 정상 종료 뒤에도 unit이 active 상태로 남는다. [systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Type=)

이제 세 파일을 패키지로 묶을 레시피를 만든다.

```text title="demo-runtime_1.0.bb"
SUMMARY = "Configuration and service for the rootfs demo"
LICENSE = "MIT"
LIC_FILES_CHKSUM = "file://${COMMON_LICENSE_DIR}/MIT;md5=0835ade698e0bcf8506ecda2f7b4f302"

SRC_URI = "file://demo-runtime \
           file://demo-runtime.conf \
           file://demo-runtime.service"

S = "${UNPACKDIR}"

inherit allarch systemd features_check

REQUIRED_DISTRO_FEATURES = "systemd"

do_configure[noexec] = "1"
do_compile[noexec] = "1"

do_install() {
    install -d "${D}${bindir}"
    install -d "${D}${sysconfdir}"
    install -d "${D}${systemd_system_unitdir}"

    install -m 0755 "${S}/demo-runtime" "${D}${bindir}/demo-runtime"
    install -m 0644 "${S}/demo-runtime.conf" "${D}${sysconfdir}/demo-runtime.conf"
    install -m 0644 "${S}/demo-runtime.service" "${D}${systemd_system_unitdir}/demo-runtime.service"
}

FILES:${PN} += "${systemd_system_unitdir}/demo-runtime.service"
CONFFILES:${PN} += "${sysconfdir}/demo-runtime.conf"

SYSTEMD_SERVICE:${PN} = "demo-runtime.service"
SYSTEMD_AUTO_ENABLE:${PN} = "enable"
```

`SRC_URI`에 적어 둔 로컬 파일은 unpack 단계에서 빌드 작업 영역으로 들어온다. 여기서는 Yocto 6.0 방식대로 `${UNPACKDIR}`를 소스 디렉터리 `${S}`로 잡았다. 옛날 예제에 나오는 `${WORKDIR}` 경로를 그대로 섞어 쓰면 버전에 따라 파일을 못 찾을 수 있다. [UNPACKDIR와 S](https://docs.yoctoproject.org/6.0/ref-manual/variables.html#term-UNPACKDIR)

`do_install`이 파일을 까는 위치는 `${D}` 아래다. 근데 `${D}`는 아직 패키징을 준비하는 빌드 호스트 쪽 임시 디렉터리일 뿐이다. 그 뒤에 `do_package`가 돌면서 이 파일들을 패키지로 나눈다. `${D}`에 파일이 들어 있다고 최종 이미지에도 들어갔겠거니 판단하면 한 단계를 건너뛴 셈이 된다. [Yocto do_install](https://docs.yoctoproject.org/6.0/ref-manual/tasks.html#do-install)

이번 레시피는 스크립트와 설정 파일만 넣으니까 `allarch`를 상속하고 컴파일 단계는 뺐다. 보드 전용 바이너리를 설치하는 레시피에 이 설정을 그대로 가져다 쓰면 안 된다.

`systemd` 클래스는 서비스 패키지 등록과 부팅 시 활성화를 알아서 처리한다. unit 파일만 복사하고 끝내면 안 되고 `SYSTEMD_SERVICE`에 서비스 이름까지 등록해야 한다. 같이 상속한 `features_check`는 systemd 기능이 없는 배포판에서 이 레시피가 쓰이는 일을 막아 준다. [Yocto systemd 클래스](https://docs.yoctoproject.org/6.0/ref-manual/classes.html#systemd), [features_check 클래스](https://docs.yoctoproject.org/6.0/ref-manual/classes.html#features-check)

## 패키지를 이미지에 포함하기

레시피를 빌드하는 거랑 이미지에 실제로 넣는 건 별개다.

```bash
bitbake demo-runtime
```

이 명령은 `demo-runtime`만 빌드하고 끝난다. 이미지 쪽에서 이 패키지를 넣도록 지정해 두지 않았다면 그 이미지의 rootfs는 하나도 안 바뀐다.

패키지가 달랑 하나뿐이라면 이미지 레시피의 `IMAGE_INSTALL`에 바로 넣어도 된다. 근데 실행환경에 필요한 패키지가 늘어나기 시작하면 packagegroup으로 묶어 두는 편이 관리하기 좋다. 여기서는 그 연결을 보여 주려고 일부러 packagegroup을 하나 뒀다.

```text title="packagegroup-demo.bb"
SUMMARY = "Packages for the demo runtime environment"
LICENSE = "MIT"

inherit packagegroup

RDEPENDS:${PN} = "demo-runtime"
```

packagegroup은 같이 깔릴 패키지 묶음을 정의해 두는 레시피다. 빌드할 때 필요한 레시피는 `DEPENDS`, 패키지를 설치할 때 필요한 패키지는 `RDEPENDS`로 갈라 적는다. [Yocto DEPENDS와 RDEPENDS](https://docs.yoctoproject.org/6.0/ref-manual/variables.html#term-DEPENDS)

실습용 이미지 레시피는 `core-image-minimal`을 가져다 확장했다.

```text title="demo-image.bb"
require recipes-core/images/core-image-minimal.bb

SUMMARY = "Minimal image with the demo runtime environment"

IMAGE_INSTALL:append = " packagegroup-demo"
```

`:append`는 앞에 공백을 자동으로 끼워 주지 않아서 문자열 맨 앞에 빈칸을 하나 넣었다. 이제 이미지 레시피를 돌리면 packagegroup을 타고 `demo-runtime`까지 같이 들어온다. [Yocto 이미지와 packagegroup 구성](https://docs.yoctoproject.org/6.0/dev-manual/customizing-images.html#customizing-images-using-custom-package-groups)

```bash
bitbake demo-image
```

파일 하나가 최종 이미지까지 흘러가는 경로를 쭉 이어 보면 이런 모양이 된다.

```text
레이어의 파일과 레시피
    → do_install: ${D}에 설치
    → do_package: demo-runtime 패키지
    → packagegroup-demo의 RDEPENDS
    → demo-image의 IMAGE_INSTALL
    → do_rootfs: 이미지용 rootfs 구성
```

## 설치, 패키징, rootfs를 차례로 확인하기

막상 빌드했는데 파일이 안 보이면 어느 단계에서 빠졌는지부터 끊어서 봐야 한다. 이미지에 넣지도 않은 패키지가 캐시 지운다고 갑자기 생기진 않는다.

우선 레시피가 빌드에 제대로 등록됐는지부터 본다.

```bash
bitbake-layers show-recipes demo-runtime
bitbake-getvar -r demo-runtime S
bitbake-getvar -r demo-runtime D
```

그다음 패키지를 빌드하고 안에 어떤 파일이 담겼는지 뽑아 본다.

```bash
bitbake demo-runtime
oe-pkgdata-util list-pkg-files demo-runtime
```

여기서 스크립트, 설정 파일, unit 파일 세 개가 다 잡혀야 한다. 빠진 파일이 있으면 `do_install`이랑 `FILES`부터 확인해 보면 된다. `FILES`는 패키지에 담을 경로만 정할 뿐 직접 파일을 복사해 주진 않는다. [Yocto 패키지 파일 목록 확인](https://docs.yoctoproject.org/6.0/dev-manual/debugging.html#viewing-package-information-with-oe-pkgdata-util)

이미지 빌드까지 끝났으면 실제 rootfs 디렉터리를 들여다본다. 경로를 어림짐작하지 말고 레시피 변수에서 바로 꺼내 쓰는 편이 정확하다.

```bash
demo_rootfs_dir="$(bitbake-getvar -r demo-image --value IMAGE_ROOTFS)"
demo_unit_dir="$(bitbake-getvar -r demo-runtime --value systemd_system_unitdir)"

ls -l "$demo_rootfs_dir/usr/bin/demo-runtime"
cat "$demo_rootfs_dir/etc/demo-runtime.conf"
ls -l "$demo_rootfs_dir$demo_unit_dir/demo-runtime.service"
```

다만 `rm_work`처럼 작업 디렉터리를 비우는 설정을 켜 뒀으면 빌드 뒤에 이 디렉터리가 안 남아 있을 수 있다. 그럴 땐 결과물로 나온 rootfs 아카이브랑 이미지 패키지 manifest를 같이 열어 봐야 한다.

이미지에 파일이 들어갔다고 부팅 뒤에 서비스까지 말짱하게 뜬다는 보장도 없다. 이미지를 부팅한 타깃 보드에서는 아래 세 명령으로 상태를 확인한다.

```bash
systemctl is-enabled demo-runtime.service
systemctl status --no-pager demo-runtime.service
journalctl -b -u demo-runtime.service --no-pager
```

정상이라면 상태가 `enabled`와 `active (exited)`로 찍히고 로그에 `hello from recipe`가 남아야 한다. 실패했다면 환경 설정 파일을 제대로 읽었는지, `ExecStart` 경로와 스크립트 실행 권한이 맞는지부터 뜯어보면 된다.

## 기본 설정을 넣는 일과 사용자 설정을 보존하는 일

레시피에 적는 `CONFFILES`는 패키지 관리자가 업데이트할 때 수정된 설정 파일을 따로 다룰 수 있게 표시해 두는 변수다. 근데 새 rootfs 이미지로 파일시스템을 통째로 교체하는 방식이라면 `CONFFILES`만으로 안 된다. 설정을 살려 둘 방법을 따로 마련해야 한다. [Yocto CONFFILES](https://docs.yoctoproject.org/6.0/ref-manual/variables.html#term-CONFFILES)

예제의 `/etc/demo-runtime.conf`는 어디까지나 이미지에 실려 나가는 기본값이다. 장비에서 사용자가 바꾼 값을 펌웨어 업데이트 뒤에도 그대로 남겨야 한다면 저장 위치와 업데이트 절차 자체를 따로 정해야 한다.

가령 설정 전용 파티션이나 업데이트 때 유지되는 볼륨에 사용자 값을 두고 앱 쪽에서 이미지 기본값과 사용자 값을 나눠 읽게 만들 수 있다. `/var` 아래 파일도 업데이트 뒤에 남으려면 결국 저장 위치가 유지돼야 한다. 그 경로가 어느 파일시스템에 물려 있고 업데이트 때 어떻게 처리되는지 먼저 확인해야 한다.

첫 부팅 때 기본 설정을 만드는 방식이라면 기존 파일이 없을 때만 생성하도록 막아 둬야 한다. 매번 기본값으로 덮어써 버리면 저장 공간을 분리해 놔도 사용자 설정은 사라진다. 업데이트 과정에서 설정 형식이 바뀐다면 기존 값을 어떻게 옮길지도 같이 정해 둬야 한다.

## 변경을 마칠 때 남길 것

보드에서 동작 확인까지 끝났으면 수정한 원본 파일과 레시피를 같이 Git에 남겨 둬야 한다. 작업 디렉터리나 deploy 디렉터리 쪽 파일만 고쳐 놓으면 다른 빌드 환경에서 똑같이 재현할 수 없다.

레이어에 변경을 남긴 뒤 패키지와 이미지에 제대로 들어갔는지 확인하고 부팅 뒤 서비스 상태까지 챙겨야 한 사이클이 끝난다. 스크립트가 한 번 실행됐다는 사실만으로 다음 이미지에도 같은 구성이 들어간다고 판단할 수는 없다.

예제의 셸 스크립트 실행과 `do_install`의 파일 설치 경로는 로컬 임시 디렉터리에서 확인했다. BitBake 전체 이미지 빌드와 QEMU 부팅 결과는 이 글에 포함하지 않았다.

### 함께 읽기

- [Yocto 프로젝트의 구성요소와 빌드 흐름](/posts/embedded-system/bsp-build-system/yocto-understanding/)
- [커스텀 레이어와 bbappend로 빌드 실패 관리하기](/posts/embedded-system/bsp-build-system/openstlinux-failures-meta-myboard/)
- [SDK와 sysroot 이해하기](/posts/embedded-system/bsp-build-system/cross-compilation-sdk-sysroot/)
- [Yocto와 systemd로 BSP I/O 데모 패키징하기](/posts/embedded-system/bsp-build-system/stm32-bsp-io-demo/)
