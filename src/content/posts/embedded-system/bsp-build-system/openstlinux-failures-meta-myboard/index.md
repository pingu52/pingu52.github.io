---
title: "[Yocto] OpenSTLinux 빌드 실패 해결: custom layer로 관리 (numactl/avahi 등)"
published: 2026-01-04
description: "벤더 레이어는 건드리지 않고 커스텀 레이어(meta-myboard)의 bbappend로 OpenSTLinux 빌드 실패를 안정적으로 관리하는 패턴을 정리했다."
tags: [Yocto, BitBake, OpenEmbedded, OpenSTLinux, STM32MP25]
category: "BSP & Build"
draft: false
---

Yocto/OpenEmbedded 빌드는 패키지 수가 워낙 많고 호스트 환경·네트워크·병렬성·QA 규칙 같은 변수가 얽혀 있어서 레시피 단위로 간헐적이거나 고질적인 빌드 실패가 종종 터진다. ST OpenSTLinux에서 실제로 겪은 실패 사례 몇 가지를 가져와서 벤더 레이어는 그대로 두고 `meta-myboard` 같은 커스텀 레이어의 `.bbappend`로 관리하는 패턴을 정리했다.

---

## 1. 문제 상황

### 1.1 numactl: pkg-config QA(sanity) 실패

![numactl do_populate_sysroot QA 실패 예시](./images/numactl-qa-error.png)

`.pc` 파일 안에 TMPDIR이나 WORKDIR 같은 빌드 경로가 그대로 남아 있어서 QA 검사에 걸린 상황이다.

### 1.2 avahi: gobject-introspection(g-ir-scanner) 관련 do_install 실패

![avahi do_install 실패 예시](./images/avahi-do-install-error.png)

`g-ir-scanner`가 임시 바이너리를 띄울 때 런타임 로더가 빌드 트리 안의 `libavahi*.so`를 못 찾아서 깨진다.

### 1.3 네트워크 sanity check 실패(Connectivity check)

![connectivity check 실패 예시](./images/connectivity-check-error.png)

정작 빌드에 들어가기도 전에 환경 점검 단계에서 외부 접속이 막혀 멈춰 선 경우다.

---

## 2. 해결: 커스텀 레이어(meta-myboard)에서 bbappend로 오버레이

`meta-st-*`나 `openembedded-core` 같은 벤더 레이어를 직접 뜯어고치면 나중에 업스트림을 업데이트하거나 리베이스할 때 충돌이 줄줄이 난다. 유지보수하기엔 아래 흐름이 제일 깔끔하다.

1. 내 레이어(`meta-myboard`)를 하나 만든다.
2. `bitbake-layers add-layer`로 빌드에 붙인다.
3. `.bbappend`로 손봐야 할 부분만 살짝 덮어쓴다.

### 2.1 meta-myboard 구성(layers.conf/layer.conf)

![meta-myboard layer.conf 작성 예시](./images/layer-conf.png)

레이어를 등록하고 나면 아래 명령으로 정상 인식됐는지부터 확인한다.

```bash
bitbake-layers show-layers | grep -E "myboard|meta-myboard"
```

### 2.2 오버레이(appends) 적용 여부 확인

어느 레시피에 `.bbappend`가 붙었는지는 이 명령으로 바로 볼 수 있다.

```bash
bitbake-layers show-appends | grep -i <recipe>
```

![show-appends 확인 예시](./images/add-layer-and-avahi-bbappend.png)

---

## 3. sanity(Connectivity check) 우회/수정: CONNECTIVITY_CHECK_URIS

네트워크 sanity check가 걸릴 땐 `local.conf`에서 접속 확인용 URI를 믿을 만한 엔드포인트로 바꿔 주는 편이 현실적이다.

### 3.1 local.conf 튜닝 예시

![local.conf 튜닝 예시](./images/local-conf-tuning.png)

```ini
# conf/local.conf
CONNECTIVITY_CHECK_URIS = "https://www.google.com/ https://www.st.com/"
```

---

## 4. 병렬 설치/경쟁 조건(race) 완화: PARALLEL_MAKEINST(필요 시)

빌드하다가 가끔 "있어야 할 파일이 없다"는 식으로 간헐적 실패가 터질 때가 있다. Makefile 의존성이 완벽하지 않아서 병렬 설치 도중 순서가 꼬이는 경우다. 이럴 땐 문제가 나는 패키지에 한해서만 설치 단계 병렬성을 꺼 두는 게 우회책이 될 수 있다.

Yocto 문서에서도 병렬 빌드 실패(parallel build failures)가 간헐적으로 나올 수 있다고 짚으면서 워크어라운드로 `PARALLEL_MAKE`를 비우는 방법 등을 안내하고 있다.

### 4.1 문서 예시

![Yocto 문서의 parallel build failures 설명](./images/yocto-parallel-failures.png)

### 4.2 특정 패키지에 한정해 병렬성 조정 예시

```ini
# conf/local.conf
PARALLEL_MAKEINST:pn-binutils-cross-aarch64 = ""
```

> 패키지별 override는 실제 실패한 패키지 이름(`pn-...`)에 맞춰 적는다.

---

## 5. avahi do_install 실패 해결: GIR_EXTRA_LIBS_PATH 보강

`g-ir-scanner`는 임시 바이너리를 직접 실행하면서 심볼을 분석한다. 이때 동적 로더가 빌드 트리 `.libs` 안에 있는 `libavahi*.so`를 못 찾으면 바로 실패로 떨어진다. `avahi_0.8.bbappend`에서 gobject-introspection이 참고하는 라이브러리 경로를 보태 주면 풀린다.

### 5.1 bbappend 예시

```bash
# meta-myboard/recipes-connectivity/avahi/avahi_0.8.bbappend
# g-ir-scanner executes a temporary binary that must find libavahi-*.so from build tree (.libs)

GIR_EXTRA_LIBS_PATH += ":${B}/avahi-common/.libs:${B}/avahi-client/.libs:${B}/avahi-glib/.libs:${B}/avahi-gobject/.libs"
```

![avahi bbappend 추가 예시](./images/add-layer-and-avahi-bbappend.png)

### 5.2 적용 후 재빌드

```bash
bitbake -c cleansstate avahi
bitbake avahi
```

---

## 6. numactl pkg-config QA 실패 해결: numa.pc의 prefix 정리

`numa.pc`에 빌드나 스테이징 경로가 그대로 남아 있으면 QA 단계에서 "tmpdir sanity test"에 걸린다. Yocto에선 `pkg-config` 래퍼가 sysroot 처리를 알아서 해 주니까 `.pc` 파일의 `prefix`는 보통 `/usr`로 맞춰 두는 편이 안전하다.

### 6.1 bbappend 예시

```bash
# meta-myboard/recipes-support/numactl/numactl_%.bbappend

do_install:append() {
    pc="${D}${libdir}/pkgconfig/numa.pc"
    if [ -f "$pc" ]; then
        # Fix pkg-config file: must not contain TMPDIR/WORKDIR paths
        # Expected: prefix=/usr (sysrooting is handled by pkg-config wrapper)
        sed -i -e 's|^prefix=.*|prefix=/usr|' "$pc"
    fi
}
```

![numactl bbappend 작성 예시](./images/numactl-bbappend.png)

### 6.2 적용 후 재빌드

```bash
bitbake -c cleansstate numactl
bitbake numactl
```

---

## 7. 빌드 산출물/상태 확인

이미지 빌드가 끝나면 `tmp-glibc/deploy/images/<machine>/` 아래에 결과물이 쌓인다. 만약 "생성된 파일이 없다"는 경고가 뜨면 실제 deploy 디렉터리에 파일이 나왔는지 `find`나 `ls`로 바로 훑어보는 게 제일 빠르다.

### 7.1 deploy 산출물 확인 예시

![deploy 산출물 확인 예시](./images/deploy-artifacts.png)

---

## 참고 자료

- Yocto Project Documentation: <https://docs.yoctoproject.org/>
- Yocto Project Reference Manual (Variables 포함): <https://docs.yoctoproject.org/ref-manual/>
- BitBake User Manual: <https://docs.yoctoproject.org/bitbake/>
- OpenEmbedded-Core(OE-Core) 소스 트리: <https://git.openembedded.org/openembedded-core/>
- sanity.bbclass (CONNECTIVITY_CHECK_URIS 등 확인용): <https://git.openembedded.org/openembedded-core/tree/meta/classes-global/sanity.bbclass>
- gobject-introspection.bbclass (GIR_* 변수 확인용): <https://git.openembedded.org/openembedded-core/tree/meta/classes-recipe/gobject-introspection.bbclass>
