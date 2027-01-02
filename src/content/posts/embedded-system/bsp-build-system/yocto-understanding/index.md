---
title: "[Yocto] Yocto 프로젝트 이해하기"
published: 2026-01-02
description: "Yocto의 구성요소(Poky/OE-Core/BitBake)와 레이어·레시피·빌드 흐름을 STM32MP2(OpenSTLinux) 환경과 엮어 정리했다."
image: './images/yoctoproject_logo.jpg'
tags: [Yocto, Embedded, BitBake, OpenSTLinux, STM32MP25]
category: "BSP & Build"
draft: false
---

Yocto를 그냥 "리눅스 배포판 만드는 빌드 도구" 정도로만 알고 들어가면 막상 손댈 때 막막하다. 어디서 뭘 정하고(메타데이터) 실제로 뭘 돌리는지(BitBake)가 머릿속에서 잘 안 이어진다. 레이어·레시피·태스크 단위로 구조를 풀어서 정리하고 STM32MP2(OpenSTLinux) 환경에서 실제로 어떻게 맞물리는지도 같이 엮어 봤다.

## Yocto가 하는 일: 소스 → 이미지 산출까지의 “규칙(메타데이터)” 집합

Yocto(정확히는 Yocto Project)는 단일 프로그램이라기보다 툴·메타데이터·가이드가 한데 묶인 체계다. 크게 아래 네 가지를 정하고 굴리는 데 쓴다.

- 어떤 패키지를 어떤 옵션으로 빌드할지
- 어떤 루트 파일시스템 구성을 만들지
- 부트로더/커널/디바이스 트리까지 묶어 어떤 이미지를 뽑아낼지
- 캐시·재현성·QA를 걸어 반복 가능한 빌드로 어떻게 관리할지

직접 짜는 코드보다 빌드 규칙과 의존 관계를 적어 둔 메타데이터가 전체 빌드를 좌우한다.

## 구성요소 빠르게 구분하기: Poky / OE-Core / BitBake

- **BitBake**: 메타데이터(.bb/.bbappend/.conf 등)를 읽고 태스크(task)를 돌려 주는 빌드 엔진이다.
- **OE-Core(OpenEmbedded-Core)**: 기본 클래스(bbclass), 기본 레시피, QA 규칙처럼 뼈대가 되는 핵심 메타데이터다.
- **Poky**: BitBake에 OE-Core와 레퍼런스 레이어를 한데 묶어 둔 참조 배포판 성격의 저장소다.

결국 "Yocto를 쓴다"는 말은 보통 BitBake로 OE 메타데이터를 돌려 이미지를 뽑아낸다는 뜻에 가깝다.

## 레이어(Layer)란: 메타데이터를 관리하는 단위

Yocto는 여러 벤더와 프로젝트가 같이 얹히는 구조라서 변경 사항을 한 덩어리씩 나눠 관리할 수 있어야 한다. 그 단위가 레이어(layer)다.

- 레이어에는 보통 `conf/layer.conf` 파일이 들어 있다.
- 그 아래에 레시피(.bb), 레시피 수정(.bbappend), 설정(.conf) 같은 파일들을 모은다.
- `bblayers.conf`에 레이어를 추가해 두면 BitBake가 해당 레이어의 메타데이터를 같이 훑는다.

### 레시피(.bb) / 레시피 수정(.bbappend)

- `.bb`: 패키지나 컴포넌트를 어디서 가져오고(fetch) 어떻게 컴파일(compile)·설치(install)·패키징(package)할지 정의한다.
- `.bbappend`: 기존 레시피를 직접 고치지 않고 패치·변수·태스크만 덧붙여 오버레이(overlay)한다.

ST의 OpenSTLinux 레이어 같은 벤더 레이어는 그대로 두고 내가 따로 만든 레이어에서 `.bbappend`로 고치는 쪽이 유지보수할 때 훨씬 안전하다.

## 빌드의 축: MACHINE / DISTRO / IMAGE(레시피)

Yocto 빌드에서 뭘 만들지는 크게 세 축으로 갈린다.

- **MACHINE**: 타깃 보드/SoC 설정 (커널 구성, DT, 부트로더, 툴체인 튜닝 등)
- **DISTRO**: 배포판 정책과 기본 패키지·설정 (systemd 여부, 보안 정책 등)
- **IMAGE 레시피**: 최종 이미지에 어떤 패키지를 담을지 정의 (`core-image-minimal`, `st-image-weston` 등)

실제 작업할 때는 `local.conf`에서 MACHINE과 DISTRO를 고른 뒤 `bitbake <image>`로 이미지를 돌리는 흐름이 보통이다.

![OpenSTLinux envsetup + bitbake 실행 예시](./images/bitbake-envsetup.png)
*환경 설정 스크립트를 적용한 뒤 `bitbake`로 이미지 레시피를 빌드하는 흐름.*

## BitBake 태스크 흐름: Fetch → Configure → Compile → Install → Package → Image

BitBake는 레시피에 적힌 태스크들을 의존 관계 그래프로 먼저 짜고 순서대로 돌린다. 기본 흐름은 대략 이 순서로 간다.

- `do_fetch`: 소스 가져오기
- `do_unpack`: 압축 해제/체크아웃
- `do_configure`: configure/CMake 설정
- `do_compile`: 컴파일
- `do_install`: `${D}`(destdir)에 설치
- `do_package`: 패키지로 분리
- `do_rootfs`: 루트FS 생성
- `do_image`: 이미지 산출

빌드 중에 실제 파일이 쌓이는 곳은 `tmp-glibc/work/...` 같은 작업 디렉터리이고 최종 결과물이 모이는 곳은 `tmp-glibc/deploy/...`다.

## 캐시 관점에서 이해하기: sstate(Shared State)

Yocto는 처음부터 다 돌리면 빌드 시간이 꽤 길다. 그래서 입력이 같으면 예전에 뽑아 둔 태스크 결과를 그대로 다시 쓰려고 sstate 캐시를 둔다.

- `sstate`가 히트하면 그 태스크를 다시 돌리지 않고 저장해 둔 결과를 바로 가져다 쓴다.
- CI나 여러 PC에서 빌드 속도를 끌어올릴 때 제일 크게 체감되는 최적화 포인트다.

## 실전 팁: 원인 찾을 때 유용한 명령들

- 레이어 확인: `bitbake-layers show-layers`
- 레시피 오버레이 확인: `bitbake-layers show-appends | grep -i <recipe>`
- 변수 확인: `bitbake -e <recipe> | less`
- 특정 태스크만: `bitbake -c <task> <recipe>`
- 캐시 제거: `bitbake -c cleansstate <recipe>` (필요할 때만)

## 참고 자료

- [Yocto Project Documentation](https://docs.yoctoproject.org/)
- [Yocto Project Reference Manual](https://docs.yoctoproject.org/ref-manual/)
- [BitBake User Manual](https://docs.yoctoproject.org/bitbake/)
- [OpenEmbedded-Core(OE-Core) 소스 트리](https://git.openembedded.org/openembedded-core/)
- [OpenEmbedded Wiki](https://www.openembedded.org/wiki/Main_Page)
- [ST STM32MPU Wiki(메인)](https://wiki.st.com/stm32mpu/wiki/Main_Page)
- [(ST) OpenSTLinux 배포/SDK 관련 문서(위 Wiki 내)](https://wiki.st.com/stm32mpu/wiki/Category:OpenSTLinux_distribution)
