---
title: "[Yocto] STM32MP2 OpenSTLinux 빌드 가이드"
published: 2026-01-03
image: "./images/openst.png"
description: "WSL2 환경에서 ST OpenSTLinux Distribution Package를 repo sync로 내려받아 stm32mp25-disco 타깃 이미지(st-image-weston)를 빌드한다."
tags: [Yocto, BitBake, OpenSTLinux, STM32MP25]
category: "BSP & Build"
draft: false
---

STM32MP25(STM32MP2 시리즈) OpenSTLinux 이미지를 직접 빌드할 때 밟는 전체 흐름을 적어 둔다. DP(Distribution Package)를 내려받는 단계부터 환경 초기화, `st-image-weston` 이미지 빌드, 산출물 위치 확인까지 순서대로 따라가면 된다.

> 전제: 보드는 `stm32mp25-disco(stm32mp257f-dk)`, DISTRO는 `openstlinux-weston` 기준이다.  
> 다른 보드여도 전체 흐름은 같고 `MACHINE/DISTRO` 값만 바꿔 주면 된다.

---

## 0. 먼저 짚고 가기: DP vs Starter Package

- **Starter Package**: 보드가 바로 부팅되는 기준 이미지가 들어 있는 패키지다. 처음 보드를 점검하거나 플래시 파티션 구성을 확인할 때 요긴하다.
- **Distribution Package(DP)**: 레이어·레시피·빌드 스크립트가 담긴 Yocto/OpenEmbedded 소스 트리다. 여기서 직접 빌드해서 이미지를 뽑는다.

ST 문서에서도 일단 Starter Package로 보드가 정상 부팅되는지부터 확인한 뒤 DP로 넘어가길 권한다.

---

## 1. 작업 디렉토리/디스크/WSL2 주의사항

### 1.1 경로 길이

Yocto는 절대 경로가 길어지면 파일명 한계에 걸려 빌드가 깨질 수 있다. DP는 `/home/<user>/very/long/...`처럼 깊은 곳에 두지 말고 처음부터 짧게 잡는 편이 낫다.

예: `~/work/stm32mp25/Distribution-Package`

### 1.2 디스크 여유

DP 소스 자체는 크지 않은데 빌드 산출물까지 쌓이면 수십 GB가 금방 찬다. 여유 공간을 최소 30GB 이상 잡아 두는 게 안전하다.

### 1.3 WSL2 사용 시

- DP와 빌드 디렉토리는 웬만하면 WSL 리눅스 파일시스템(/home) 쪽에 두는 게 좋다. `/mnt/c` 같은 Windows 파일시스템에서 돌리면 체감 성능이 크게 떨어질 수 있다.

---

## 2. 호스트(WSL2/Ubuntu) 패키지 설치

OpenEmbedded/Yocto 빌드에 필요한 호스트 패키지부터 깔아 둔다. ST가 필수·권장 패키지로 제시하는 Ubuntu 목록이다.

> Ubuntu 24.04 기준

```bash
sudo apt-get update

# Yocto/OpenEmbedded 빌드 기본 패키지
sudo apt-get install gawk wget git git-lfs diffstat unzip texinfo gcc-multilib chrpath socat cpio python3 python3-pip python3-pexpect xz-utils debianutils iputils-ping python3-git python3-jinja2 libsdl1.2-dev pylint xterm bsdmainutils libusb-1.0-0 bison flex

# 추가로 자주 필요한 패키지들
sudo apt-get install libssl-dev libgmp-dev libmpc-dev lz4 zstd

# (Ubuntu 22.04 only) ST 문서에 언급된 추가 패키지
sudo apt-get install libegl1-mesa
```

`repo`를 쓰려면 기본 Python을 `python3`로 연결해 둬야 하는 경우가 있다. ST 문서에서도 이 패키지를 같이 깔아 두라고 안내한다.

```bash
sudo apt-get install python-is-python3
```

![호스트 패키지 누락 경고 예시](./images/host-deps-warning.png)
*필수나 권장 패키지가 빠진 상태면 ST 스크립트가 이런 경고를 띄운다.*

---

## 3. repo(Repo tool) 설치/검증

ST의 DP는 manifest와 repo 도구를 써서 내려받는 게 기본이다. Ubuntu라면 우선 apt로 깔아 보고 안 될 때만 GPG 검증을 거쳐 수동으로 설치하면 된다.

### 3.1 apt로 설치
```bash
sudo apt-get update
sudo apt-get install repo
repo version
```

### 3.2 수동 설치(apt가 안 될 때)
```bash
export REPO=$(mktemp /tmp/repo.XXXXXXXXX)
curl -o ${REPO} https://storage.googleapis.com/git-repo-downloads/repo
gpg --recv-keys 8BB9AD793E8E6153AF0F9A4416530D5E920F5C65
curl -s https://storage.googleapis.com/git-repo-downloads/repo.asc | gpg --verify - ${REPO} && install -m 755 ${REPO} ~/bin/repo

# PATH에 ~/bin이 없다면 추가
echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc

repo version
```

---

## 4. DP(Distribution Package) 받기: repo init + repo sync

이제 실제로 Distribution-Package 소스 트리를 내려받을 차례다.

### 4.1 작업 디렉토리 만들기
```bash
mkdir -p ~/work/stm32mp25/Distribution-Package
cd ~/work/stm32mp25/Distribution-Package
```

### 4.2 repo init (ST manifest / tag)
ST 문서 기준으로 OpenSTLinux는 manifest 저장소와 릴리스 태그(revision) 조합으로 배포된다. 여기서는 ST 위키에 안내된 release revision(tag)을 그대로 쓴다.

```bash
repo init -u https://github.com/STMicroelectronics/oe-manifest.git \
  -b refs/tags/openstlinux-6.6-yocto-scarthgap-mpu-v25.08.27
```

> 참고
> - `repo init` 중간에 “ERROR 404”가 뜰 수 있는데 ST 문서에서는 프로세스에 영향이 없을 수 있다고 적혀 있다.
> - 이 태그가 항상 최신 버전은 아닐 수 있으니 ST 위키의 minor release 안내를 우선 확인하는 편이 좋다.

### 4.3 repo sync
```bash
repo sync
```

네트워크나 디스크, CPU 사양에 따라 시간이 꽤 걸린다. 동기화가 끝나면 `layers/meta-st/scripts/envsetup.sh`를 포함해 이런 구조로 트리가 잡힌다.

```
Distribution-Package/
├─ layers/
│  ├─ meta-openembedded/
│  ├─ meta-st/
│  │  ├─ meta-st-openstlinux/
│  │  ├─ meta-st-stm32mp/
│  │  └─ scripts/envsetup.sh
│  └─ openembedded-core/
└─ ...
```

---

## 5. 빌드 환경 초기화: envsetup

DP 루트 디렉토리에서 envsetup 스크립트를 불러와 빌드 환경을 잡는다.

```bash
DISTRO=openstlinux-weston MACHINE=stm32mp25-disco source layers/meta-st/scripts/envsetup.sh
```

![envsetup 적용 + 첫 빌드 명령 예시](./images/envsetup-bitbake.png)
*보통 envsetup을 돌린 뒤 같은 셸에서 바로 `bitbake <image>`를 이어 실행한다.*

envsetup 스크립트가 돌면 보통 두 가지가 자동으로 처리된다.

- `build-<distro>-<machine>` 형식의 빌드 디렉토리를 만들고 그쪽으로 이동한다.
- `conf/local.conf`, `conf/bblayers.conf`의 기본 구성을 만들어 둔다.

예: `build-openstlinux-weston-stm32mp25-disco/`

> - 반드시 **bash**에서 실행해야 한다.

---

## 6. local.conf에서 MACHINE/DISTRO 확인

envsetup이 끝나면 현재 위치가 빌드 디렉토리로 바뀌어 있다. 설정 파일은 `conf/` 아래에 들어 있으니 값이 맞는지 확인해 본다.

```bash
pwd
ls conf
grep -nE '^(MACHINE|DISTRO)\s*=' conf/local.conf
```

예상:
- `MACHINE = "stm32mp25-disco"`
- `DISTRO = "openstlinux-weston"`

---

## 7. 이미지 빌드: st-image-weston

이제 실제 이미지를 빌드한다.

```bash
bitbake st-image-weston
```

첫 빌드는 툴체인과 기본 패키지까지 통째로 컴파일해야 해서 시간이 꽤 오래 걸린다. 중간에 터지면 어떤 레시피의 어느 태스크에서 깨졌는지부터 잡는 게 정석이다.

### 7.1 실패 로그 확인
에러 로그를 보면 보통 이런 줄이 찍힌다.

- `ERROR: <recipe> ... do_fetch/do_compile/do_install/do_rootfs ...`

상세 로그는 대개 이 경로에 남는다.

- `tmp-glibc/work/<...>/temp/log.do_<task>.*`

![bitbake 실패 예시(레시피/태스크/로그 경로)](./images/bitbake-task-failed-example.png)
*에러 맨 아래쪽에 실패한 레시피·태스크와 `log.do_<task>` 경로가 같이 찍힌다.*

---

## 8. 산출물 확인 위치

빌드가 끝나면 산출물은 보통 이 디렉토리에 모인다.

- 이미지/커널/DT/부트로더 등:  
  `tmp-glibc/deploy/images/stm32mp25-disco/`

안쪽을 보면 `.wic`, `.ext4`, `FlashLayout_*.tsv`처럼 보드에 올릴 때 필요한 파일도 같이 나와 있는 경우가 많다.

---

## 9. 참고 자료

- ST Wiki: STM32MPU Distribution Package (OpenSTLinux 설치/빌드 개요): <https://wiki.st.com/stm32mpu/wiki/Main_Page>
- ST Wiki: PC prerequisites (호스트 패키지/WSL2/AppArmor/Locale 등): <https://wiki.st.com/stm32mpu/wiki/Main_Page>
- Yocto Project Documentation: <https://docs.yoctoproject.org/>
