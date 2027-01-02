---
title: "[Yocto] 커널 교체 시 확인할 빌드·배포 구성"
published: 2026-10-20
description: "Yocto에서 커널을 바꿀 때는 레시피 버전만 보고 넘어가면 안 된다. provider·소스 리비전·최종 설정·DTB·외부 모듈·rootfs에 배포 파일 해시와 부트로더가 읽는 이미지까지 같이 짚어 보고 빌드 성공과 보드 검증 범위도 나눠 정리했다."
image: "./yocto-kernel-build-deploy-cover.png"
tags: [Yocto, BitBake, Linux, Kernel, BSP]
category: "BSP & Build"
categoryPath:
  - "Embedded System"
  - "BSP & Build"
draft: false
lang: "ko"
---

Yocto에서 커널 레시피를 바꾸고 빌드까지 깔끔하게 끝냈는데 막상 보드를 켜 보면 예전 커널로 올라오는 경우가 있다. 운 좋게 새 커널이 떴더라도 rootfs 안에는 예전 커널 모듈만 남아 있기도 한다. 왜 그럴까? 빌드해 둔 파일과 부트로더가 실제로 집어 가는 파일이 서로 어긋나 있으면 그대로 터지는 일이다.

커널을 갈아 끼울 때는 내가 고른 소스와 설정이 커널·DTB·모듈에 제대로 들어갔는지, 그 결과물이 배포랑 부팅까지 끊기지 않고 이어지는지 끝까지 따라가 봐야 한다. 버전 숫자 하나 바뀌었다고 다 끝난 게 아니다.

여기서는 Yocto 6.0 공식 문서를 기준으로 빌드와 배포 경계에서 뭘 봐야 하는지 순서대로 짚어 본다. 나오는 명령들은 빌드 환경을 잡아 둔 셸에서 돌리는 기준이고 `example-board`나 예제 파일명은 각자 쓰는 BSP에 맞춰 바꾸면 된다. 드라이버 API를 새 커널로 옮기는 쪽은 [기존 커널 포팅 글](/posts/embedded-system/bsp-build-system/hailo15-linux-6-18-porting/)에 따로 정리해 뒀다.

## 커널과 함께 바뀌는 파일을 정한다

일단 이번 업데이트에 어떤 파일이 같이 묶여 바뀌는지부터 적어 두고 시작해야 한다. 커널을 별도 파티션에서 읽는 보드와 커널·DTB를 FIT 이미지 하나로 묶어 쓰는 보드는 손대야 할 파일부터 다르다. 아예 rootfs 안의 `/boot`를 쓰는 구성도 있다.

| 대상 | 확인할 내용 |
| --- | --- |
| 커널 이미지 | 새 소스와 최종 설정으로 빌드됐는지 |
| DTB·overlay | 보드와 새 드라이버가 요구하는 구성을 담았는지 |
| 외부 모듈 | 새 커널 기준으로 다시 빌드했는지 |
| rootfs | 필요한 모듈 패키지와 펌웨어가 들어갔는지 |
| 부팅 설정 | 교체한 파일이나 이미지 구성을 실제로 집어 가는지 |

물론 rootfs는 그대로 두고 커널이랑 모듈만 별도 패키지로 올릴 수도 있다. 그래도 커널과 깔린 모듈 짝은 맞춰야 하니 업데이트 순서와 되돌릴 방법까지 같이 잡아 둔다.

## 실제로 선택된 레시피와 소스를 확인한다

레이어에 커널 레시피가 여러 개 들어 있으면 `PREFERRED_PROVIDER_virtual/kernel`로 어느 provider를 쓸지 고른다. 같은 레시피 안에서 버전이 여러 개라면 `PREFERRED_VERSION_<레시피 이름>`으로 버전을 짚어 준다. provider랑 레시피 버전을 따로따로 정하는 구조다. [Yocto provider·버전 선택](https://docs.yoctoproject.org/6.0/ref-manual/variables.html#term-PREFERRED_PROVIDER)

`linux-example` 레시피가 이미 있다고 치고 적은 설정 예시다. 물론 이 두 줄만 넣는다고 없던 커널 소스나 보드 지원이 저절로 생기진 않는다.

```text title="머신 설정의 커널 선택 예제"
PREFERRED_PROVIDER_virtual/kernel = "linux-example"
PREFERRED_VERSION_linux-example = "6.12%"
```

설정을 고쳤으면 BitBake가 내 의도대로 레시피를 집었는지 바로 찍어 봐야 한다.

```bash
bitbake-layers show-layers
bitbake-layers show-recipes 'linux-*'
bitbake-layers show-appends

bitbake -e virtual/kernel > kernel.env
grep -E '^(MACHINE|PN|PV|SRCREV|S|B|KERNEL_DEVICETREE|KERNEL_IMAGETYPE|DEPLOY_DIR_IMAGE)=' kernel.env
```

여기서 `PN`이 선택된 레시피 이름이고 `PV`가 레시피 버전이다. `SRCREV`는 Git 같은 SCM에서 끌어올 소스 리비전을 가리킨다. Git 저장소를 여러 개 이름으로 나눠 받는 레시피라면 `SRCREV_<이름>`과 `SRCREV_FORMAT`까지 같이 봐야 한다. 반대로 tarball이나 미리 빌드된 커널을 쓰는 레시피라면 `SRCREV` 대신 소스 파일 자체와 체크섬을 따라가면 된다. [Yocto SRCREV](https://docs.yoctoproject.org/6.0/ref-manual/variables.html#term-SRCREV)

근데 여기서 자주 헷갈리는 게 하나 있다. **레시피의 `PV`와 보드에서 찍히는 `uname -r`은 다른 값이다.** 실제 커널 release에는 local version 같은 게 붙기도 한다. 소스에서 직접 빌드한 커널이라면 빌드 후 `B` 디렉터리의 `include/config/kernel.release`랑 보드에서 찍히는 값을 맞춰 보면 확실하다. [Linux 커널 release 생성 규칙](https://github.com/torvalds/linux/blob/v6.12/Makefile)

참고로 `kernel.env`는 눈으로 뜯어보는 출력 파일이지 셸 환경 파일처럼 `source`하는 용도가 아니다. `.bbappend`가 안 보이면 레이어 등록이랑 파일명 매칭부터 의심해 보고 최종값이 생각과 다르면 `bitbake -e` 출력에 남는 변수 변경 이력을 쭉 따라가 보면 된다. [Yocto 레시피 확장](https://docs.yoctoproject.org/6.0/dev-manual/layers.html#appending-other-layers-metadata-with-your-layer)

## 최종 설정과 DTB를 함께 확인한다

커널 버전이 올라가면 예전 fragment에 적어 둔 옵션이 최종 `.config`에 그대로 안 남을 때가 꽤 있다. 옵션 이름 자체가 바뀌었거나 의존 조건이 깨져서 조용히 빠져 버리는 식이다. 레이어에 둔 fragment만 믿지 말고 configure가 끝난 결과물을 직접 대조해 봐야 한다.

`kernel_configcheck` 태스크가 있는 레시피라면 이렇게 태스크 목록과 설정을 차례로 확인해 볼 수 있다. 벤더 커널이 이 태스크를 지원하는지부터 태스크 목록에서 먼저 본다.

```bash
bitbake -c listtasks virtual/kernel
bitbake -c configure virtual/kernel

# 태스크가 제공되는 레시피에서 실행한다.
bitbake -c kernel_configcheck virtual/kernel
```

검사 경고에는 넣으라고 적었는데 최종 `.config`에 안 들어간 옵션들이 뜬다. 태스크가 아예 없는 레시피라면 만들어진 `.config`를 직접 비교하는 수밖에 없다. 초기 rootfs를 읽을 저장장치랑 파일시스템 드라이버도 이 타이밍에 꼭 챙겨야 한다. initramfs에서 필요한 모듈을 먼저 올려 주는 구조가 아니면 rootfs 안에 들어 있는 모듈을 써서 그 rootfs를 마운트할 수는 없으니 당연한 얘기다. [Yocto 커널 설정 검증](https://docs.yoctoproject.org/6.0/kernel-dev/common.html#validating-configuration), [Linux initramfs 설명](https://docs.kernel.org/filesystems/ramfs-rootfs-initramfs.html)

DTB도 파일이 떨어졌는지 여부만 보고 넘어가면 안 된다. 보드 모델, 루트 저장장치 연결, 드라이버의 `compatible`과 필수 속성, 같이 쓰는 overlay까지 훑어봐야 한다. `KERNEL_DEVICETREE`는 커널 레시피가 뽑아낼 DTB를 지정하는 변수인데 BSP가 별도 devicetree 레시피나 미리 빌드된 파일을 쓴다면 그쪽 경로도 따로 챙겨야 한다. [Yocto KERNEL_DEVICETREE](https://docs.yoctoproject.org/6.0/ref-manual/variables.html#term-KERNEL_DEVICETREE)

물론 기존 DTB를 새 커널에 그대로 물려 쓸 수 있는 경우도 있다. 다만 벤더 드라이버랑 세트로 받아 온 DTB라면 새 커널 소스의 binding과 맞는지 따져 봐야 한다. 호환되는지 보려면 커널 드라이버가 찾는 속성을 DTB가 제대로 갖고 있는지 확인하면 된다.

## 외부 모듈을 다시 빌드하고 이미지에 포함한다

예전 `.ko` 파일을 새 커널 모듈 디렉터리에 그냥 복사해 넣는 걸로 끝내면 안 된다. 외부 모듈은 새 커널의 설정과 빌드 산출물을 기준으로 다시 빌드해야 한다. Yocto에서는 `module` 클래스를 상속한 레시피로 이 흐름을 묶어 줄 수 있다. [Yocto module 클래스](https://docs.yoctoproject.org/6.0/ref-manual/classes.html#module)

`CONFIG_MODVERSIONS`가 켜진 커널은 모듈이 가져다 쓰는 exported symbol의 CRC까지 맞춰 본다. 이 구성을 쓴다면 커널을 먼저 빌드해서 `Module.symvers`를 뽑아 둬야 하고 외부 모듈 빌드에 필요한 커널 산출물도 미리 준비돼 있어야 한다. [Linux 외부 모듈 빌드](https://docs.kernel.org/kbuild/modules.html)

빌드가 끝났으면 이제 그 모듈이 rootfs에 진짜 깔리는지 봐야 한다. **모듈 빌드가 통과한 거랑 이미지에 패키지가 들어간 건 아예 다른 단계다.** 필요한 `kernel-module-*` 패키지가 잡혔는지 이미지 manifest랑 만들어진 rootfs 양쪽에서 대조해 보고 모듈이 같이 쓰는 펌웨어 파일도 빠지지 않았는지 챙긴다.

```bash
bitbake virtual/kernel

# 사용하는 외부 모듈 레시피가 있다면 함께 빌드한다.
# 아래 이미지는 예시이며 실제 배포 이미지 레시피로 바꾼다.
bitbake core-image-minimal
```

이미지 패키지 의존성에 모듈 레시피가 제대로 걸려 있으면 이미지 빌드할 때 알아서 딸려 들어온다. 반대로 모듈만 따로 수동 빌드해 두고 이미지 레시피에 안 엮어 두면 정작 보드 올릴 때 모듈이 통째로 빠질 수 있다. 패키지가 이미지에 들어가는 경로는 [rootfs를 레시피로 관리하는 글](/posts/embedded-system/bsp-build-system/yocto-rootfs-recipes/)에서 정리한 설치·패키징 흐름과 같다.

## 배포 파일을 복사한 뒤 해시를 남긴다

`tmp/deploy/images/<MACHINE>` 안의 파일을 볼 때는 심볼릭 링크가 실제로 뭘 가리키는지도 꼭 따라가 봐야 한다. 링크 이름은 그대로인데 빌드 돌릴 때마다 뒤에 붙은 파일이 바뀌기 마련이다. 커널 링크는 새 파일로 넘어갔는데 정작 배포할 rootfs나 FIT 이미지는 예전 빌드 산출물 그대로 남아 있는 일이 심심찮게 생긴다.

그래서 배포 후보는 아예 새 디렉터리에 한 번 모아 두는 편이 낫다. ARM64 `Image`, DTB 하나, ext4 rootfs를 따로따로 배포할 때 참고할 예제 스크립트다. 경로와 파일명은 실제 `DEPLOY_DIR_IMAGE` 안에 나온 이름에 맞춰 바꾸면 된다.

```bash title="stage-release.sh"
#!/usr/bin/env bash
set -euo pipefail

deploy_dir="$PWD/tmp/deploy/images/example-board"
release_dir=$(mktemp -d "$PWD/kernel-release.XXXXXX")

cp -L -- "$deploy_dir/Image" "$release_dir/Image"
cp -L -- "$deploy_dir/example-board.dtb" "$release_dir/board.dtb"
cp -L -- "$deploy_dir/core-image-minimal-example-board.rootfs.ext4" \
    "$release_dir/rootfs.ext4"

(
    cd "$release_dir"
    sha256sum Image board.dtb rootfs.ext4 > SHA256SUMS
    sha256sum -c SHA256SUMS
)

printf '배포 후보: %s\n' "$release_dir"
```

`cp -L`을 쓰면 심볼릭 링크 자체 대신 링크가 가리키는 실제 파일이 복사된다. 나중에 원래 deploy 디렉터리의 링크가 다른 빌드로 넘어가더라도 모아 둔 복사본은 그대로 남는다. 단, **빌드가 돌면서 파일을 덮어쓰고 있는 와중에는 복사하면 안 된다.** 관련 빌드가 다 끝난 뒤에 한꺼번에 모아서 그 복사본으로 배포해야 한다. [GNU cp의 링크 처리 구현](https://github.com/coreutils/coreutils/blob/master/src/cp.c)

`SHA256SUMS`로 잡을 수 있는 건 복사 이후 파일이 깨지거나 바뀌었는지 여부다. 커널·DTB·rootfs 세 개가 애초에 한 세트인지는 앞 단계에서 따로 확인해 둬야 한다. BSP 레이어 커밋, 고른 소스 리비전, 최종 커널 release, 핵심 설정까지 같이 적어 둬야 나중에 이 파일이 어느 빌드에서 나왔는지 추적할 수 있다.

물론 해시 파일을 같은 폴더에 묶어 두는 이 방식은 서명이나 파일 진위까지 보장해 주진 않는다. 제품에 서명 검증이 걸려 있다면 원래 쓰던 이미지 생성·서명 절차를 그대로 태워야 한다.

## 부트로더가 선택하는 이미지까지 추적한다

내가 파일을 갈아 끼운 자리랑 부트로더가 실제로 읽어 가는 자리가 같은지도 꼭 맞춰 봐야 한다. SD 카드 `/boot`에 열심히 복사해 뒀는데 막상 부트로더는 eMMC의 다른 파티션을 물고 올라오는 경우가 의외로 많다. A/B 슬롯 구조라면 지금 어느 슬롯이 잡혀 있는지도 같이 본다.

FIT 이미지를 쓴다면 커널이랑 DTB를 따로따로 챙기는 걸로 끝나지 않는다. FIT 안에 실제로 뭐가 들어갔는지, 어떤 configuration을 고르게 돼 있는지, 서명 검증 조건까지 한 번에 봐야 한다. U-Boot는 configuration 항목으로 쓸 kernel과 FDT 등을 묶어 둔다. [U-Boot FIT 이미지 구성](https://docs.u-boot.org/en/latest/usage/fit/howto.html)

부팅 이미지가 FIT라면 호스트에서 이렇게 안의 구성을 뜯어볼 수 있다. 다만 이 명령은 이미지에 뭐가 들어 있는지만 보여 줄 뿐 실제 부트로더의 선택이나 서명 검증을 대신해 주지는 않는다.

```bash
dumpimage -l firmware.itb
```

rootfs를 지정하는 커널 커맨드라인도 빼먹으면 안 된다. 커널 이미지만 새 걸로 올라갔는데 `root=`가 예전 rootfs를 가리키고 있으면 사용자 공간이랑 모듈은 전부 옛날 걸로 남을 수 있다. 배포 후보에 모아 둔 파일, 부트로더 설정, 최종 업데이트 패키지 내용을 한 번에 맞춰 보고 넘어가야 한다.

## 부팅 뒤에는 release와 필요한 기능을 대조한다

모듈을 쓰는 Linux 보드라면 부팅 직후에 이 명령들부터 돌려 본다. `example_driver` 자리는 실제로 올려야 할 모듈 이름으로 바꾸면 된다.

```bash
uname -r
cat /proc/cmdline
ls -ld "/lib/modules/$(uname -r)"
modinfo -F filename example_driver
modinfo -F vermagic example_driver
```

`uname -r`이 지금 돌아가는 커널의 release다. 빌드할 때 남겨 둔 값과 같은지 확인하고 필요한 모듈이 이 커널에 맞는 경로에서 잡히는지도 본다. `vermagic`이 같아도 symbol CRC나 모듈 서명, 실제 로딩 성공까지는 보장되지 않는다. 서명을 강제하는 구성이라면 새 커널이 신뢰하는 키로 모듈에도 서명이 들어가 있어야 한다. [Linux 모듈 서명](https://docs.kernel.org/admin-guide/module-signing.html)

마지막은 실제 기능 점검이다. UART 로그인까지 됐으면 저장장치 접근, 네트워크, 필요한 주변장치랑 펌웨어 로드, 재부팅 뒤에도 같은 구성으로 다시 올라오는지 차례대로 짚어 본다. 부팅만 됐다고 외부 모듈이나 장치 전체가 다 된다고 적어 두면 나중에 꼭 탈이 난다.

| 단계 | 확인할 결과 |
| --- | --- |
| 입력 선택 | 의도한 레시피·소스·설정이 선택된다 |
| 산출물 생성 | 커널·DTB·모듈과 필요한 rootfs가 만들어진다 |
| 배포 구성 | 전달한 파일과 부팅 설정이 서로 맞는다 |
| 보드 실행 | 예상 release로 부팅되고 필요한 기능이 동작한다 |

참고로 여기서 직접 실행해 본 건 배포 후보를 복사하고 해시를 확인하는 독립 예제 파일까지다. 링크 대상이 바뀌는 경우와 복사본이 변조되는 경우도 각각 나눠서 확인했다. BitBake 전체 빌드나 실제 보드 플래시·부팅·모듈 로딩은 이번 예제에서는 실행하지 않았다.

커널 교체 기록을 남길 때는 버전 숫자만 적지 말고 **뭘 빌드했는지, 어떤 파일을 배포했는지, 보드에서 어디까지 확인했는지** 같이 적어 두면 된다. 다음에 또 커널을 바꿀 때 문제가 터지면 이 기록으로 예전 구성과 뭐가 달라졌는지 바로 비교할 수 있다.

## 함께 읽기

- [커널 포팅에서 링크 성공 뒤에 남은 작업](/posts/embedded-system/bsp-build-system/hailo15-linux-6-18-porting/)
- [Yocto rootfs 수정사항을 레시피로 관리하기](/posts/embedded-system/bsp-build-system/yocto-rootfs-recipes/)
- [SDK와 sysroot 이해하기](/posts/embedded-system/bsp-build-system/cross-compilation-sdk-sysroot/)
