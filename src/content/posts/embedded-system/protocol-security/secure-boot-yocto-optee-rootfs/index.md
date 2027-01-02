---
title: "[Secure Boot] 04. Yocto에서 만든 TA가 최종 rootfs에 들어가기까지"
published: 2026-11-23
description: "Yocto에서 만든 OP-TEE TA가 패키지와 펌웨어 조립 디렉터리를 거쳐 최종 rootfs에 들어가기까지 어떤 경로를 타는지 짚어 봤다. 패키지 목록과 SquashFS에서 같은 UUID 파일을 찾아 해시까지 비교해 본다."
image: "./pingu-04.jpg"
tags: [Secure Boot, Yocto, OP-TEE, BitBake, SquashFS]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

Yocto에서 뽑은 rootfs를 펌웨어 조립용 디렉터리로 옮긴 뒤 그 위에 카메라 앱을 얹는 구조를 다뤘다. 이런 구조에서는 `bitbake`가 끝난 시점과 보드에 올릴 SquashFS가 만들어지는 시점 사이에 파일을 한 번 더 고른다. 근데 새 TA를 빌드했는데 조립 디렉터리에 지난주 파일이 그대로 남아 있으면? 어느 쪽이 보드에 들어갈지가 순전히 복사 순서에 달려 버린다.

Linux 파일시스템에 `<UUID>.ta`로 배포하는 경우를 기준으로 웹 서버가 TA를 열 때 필요한 파일 하나를 잡아 경로를 거꾸로 따라가 봤다.

## 패키지를 만든 쪽에서 찾기

먼저 Yocto 빌드 환경을 초기화한 셸에서 확인한다. 아래 UUID는 예제 값이라 실제로 돌려 볼 때는 보드에서 쓰는 TA의 UUID와 그 BSP의 `tee-supplicant`가 찾는 디렉터리에 맞게 바꿔 쓰면 된다.

```bash
uuid=80808080-1111-4222-8333-123456789abc
oe-pkgdata-util find-path "*/$uuid.ta"
oe-pkgdata-util find-path '*/tee-supplicant'
oe-pkgdata-util find-path '*/libteec.so.*'
```

[oe-pkgdata-util](https://docs.yoctoproject.org/dev-manual/debugging.html#viewing-package-information-with-oe-pkgdata-util)은 빌드된 패키지 정보를 찾아 주는 도구다. 여기서 나온 런타임 패키지 이름을 배포 디렉터리의 `*.manifest` 첫 열에서 찾는다. 레시피 하나가 패키지를 여러 개 뽑아내기도 해서 레시피 이름이랑 실제 파일을 들고 있는 패키지 이름이 다를 수 있다.

검색 결과가 아예 비어 나오면 그 레시피의 `do_install` 결과물과 `packages-split`부터 열어 본다. 반대로 패키지 안에는 들어 있는데 이미지 manifest에서만 빠졌다면 이미지 레시피와 패키지 의존성을 확인한다. 이때 [rootfs 변경을 레시피로 관리한 과정](/posts/embedded-system/bsp-build-system/yocto-rootfs-recipes/) 글도 같이 참고할 만하다.

## 파일명이 같은 두 TA

TA 코드를 고쳐도 같은 앱으로 취급한다면 UUID는 그대로 유지한다. 파일 이름이 똑같으니 디렉터리 두 곳에서 `ls`만 찍어 봐서는 구별하기 어렵다. 조립 단계에서 마지막 복사 한 번으로 파일 내용이 바뀌는 상황을 간단히 재현해 봤다. 실험은 `squashfs-tools`가 깔린 Linux의 빈 디렉터리에서 돌렸다.

```bash
set -euo pipefail
export LC_ALL=C
ta=lib/optee_armtz/80808080-1111-4222-8333-123456789abc.ta
mkdir -p build/lib/optee_armtz stage/lib/optee_armtz
printf 'revision-2' > "build/$ta"
cp "build/$ta" "stage/$ta"
printf 'revision-1' > "stage/$ta"

mksquashfs stage final.sqfs -noappend -no-progress -quiet
unsquashfs -cat final.sqfs "$ta" > extracted.ta
wc -c "build/$ta" extracted.ta
sha256sum "build/$ta" extracted.ta | cut -c 1-12
cmp "build/$ta" extracted.ta || echo 'different payload'
```

```text
10 build/lib/optee_armtz/80808080-1111-4222-8333-123456789abc.ta
10 extracted.ta
20 total
454d377459df
9e0692846ce2
build/lib/optee_armtz/80808080-1111-4222-8333-123456789abc.ta extracted.ta differ: char 10, line 1
different payload
```

두 파일 다 크기는 똑같이 10바이트다. 근데 SHA-256은 출력한 앞 12자리부터 달랐고 마지막 글자 하나 차이로 `cmp`도 정확히 10번째 바이트를 짚어 냈다. 여기서 쓴 `.ta`는 복사 순서만 재현하려고 만든 짧은 문자열이고 실제 TA의 서명 검사는 다음 글에서 다룬다.

이 예제에서는 차이를 바로 보려고 `cmp`가 실패하면 메시지만 출력하게 뒀다. 배포 작업에서는 그 줄의 `|| echo ...`를 빼 버리고 실패 코드가 빌드에 그대로 넘어가게 만든다. 서명이나 압축 과정에서 바이트가 달라지는 제품에서는 서명을 마치고 조립에 넘긴 파일을 비교 기준으로 쓴다.

## 최종 이미지에서 한 번 더 볼 것

`tee-supplicant` 실행 파일을 넣은 뒤에는 init 스크립트나 systemd 유닛도 같이 확인한다. 부팅 직후 웹 서버가 첫 키 연산을 요청할 때 supplicant가 이미 준비돼 있어야 한다. 서비스 순서만 맞춰 놓고 실제 요청을 받을 준비가 끝나기 전에 앱이 먼저 뜨면 재시작했을 때만 성공하는 장애가 생길 수 있다.

그래서 배포 기록에는 Yocto 이미지의 manifest와 완성된 SquashFS에서 꺼낸 TA의 SHA-256을 나란히 남겨 둔다. manifest를 보면 어느 패키지를 골랐는지 알 수 있고 SquashFS 쪽 해시를 보면 복사 작업을 다 끝낸 뒤 실제로 어느 파일이 남았는지 바로 확인된다.

---

[이전 글 · Linux에서 OP-TEE로 넘어가는 호출 한 번](/posts/embedded-system/protocol-security/secure-boot-trustzone-optee-call/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · OP-TEE의 TA 서명키를 바꿀 때 함께 빌드할 파일](/posts/embedded-system/protocol-security/secure-boot-optee-ta-signing/)
