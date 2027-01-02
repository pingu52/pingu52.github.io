---
title: "Windows 11 WSL2·Ubuntu 설치와 Yocto 빌드 환경 설정"
published: 2025-12-27
description: "Windows 11에 WSL2와 Ubuntu를 설치하고 Yocto 빌드 환경을 잡는 과정을 정리했다. 기본 개발 도구와 의존성 패키지 설치, Linux 파일시스템 경로 선택, VS Code 연동까지 다룬다."
draft: false
tags: ["WSL", "Windows11", "Linux", "Ubuntu"]
category: "Virtualization"

---

Windows 11에서 WSL2(Windows Subsystem for Linux)로 임베디드·Yocto·크로스 컴파일용 Linux 빌드 환경을 세팅하는 방법이다. 설치 자체는 금방 끝나지만 빌드 경로랑 필수 패키지를 초반에 제대로 잡아 둬야 나중에 덜 꼬인다.

---

## 목표

- Windows 11에 WSL2와 Ubuntu 설치
- 컴파일러·디버깅·네트워크 같은 기본 개발 툴 세팅
- 임베디드 빌드(특히 Yocto)에서 성능·경로·디스크 문제 피하기

---

## 준비

- Windows 11 최신 업데이트 적용 권장
- 디스크 여유 공간(중요):
  - 일반 임베디드 빌드: 수십 GB
  - Yocto: 프로젝트에 따라 100GB~300GB 이상 쓰는 경우도 흔하다
- Windows Terminal(있으면 편하다)
- 관리자 권한 PowerShell 또는 터미널

---

## 1. WSL2 설치

관리자 권한으로 PowerShell을 열고 아래 명령을 실행한다.

```powershell
wsl --install
```

기본 배포판(보통 Ubuntu)이 같이 깔린다. 이미 설치돼 있다면 WSL 자체 업데이트만 돌려도 충분하다.

WSL 버전과 커널을 최신으로 올린다.

```powershell
wsl --update
wsl --version
```

설치와 업데이트 상태는 아래 명령으로 확인한다.

```powershell
wsl -v
```

설치할 수 있는 리눅스 배포판 목록을 미리 보고 싶다면 선택적으로 확인해 볼 수 있다.

```powershell
wsl --list --online
```

---

## 2. Ubuntu 실행 및 초기 설정

설치가 끝나고 Ubuntu를 처음 띄우면 사용자 계정을 만들라고 뜬다.

Ubuntu에 들어오면 패키지 목록부터 최신으로 맞춰 둔다.

```bash
sudo apt update
sudo apt upgrade -y
```

---

## 3. (중요) 빌드 작업은 /mnt/c에서 하지 말기

WSL에서는 Windows 드라이브가 `/mnt/c`, `/mnt/d` 같은 경로로 마운트된다.

근데 대규모 빌드(특히 Yocto)는 파일 I/O가 엄청나게 많고 작은 파일을 수만에서 수십만 개씩 건드린다. `/mnt/c` 같은 Windows 파일시스템 위에서 돌리면 속도도 확 떨어지고 권한·대소문자·링크 문제로 터질 확률이 올라간다.

### 권장 구조

- 소스랑 빌드 디렉터리는 **WSL의 Linux 파일시스템**(예: `~/repo`)에 둔다.
- Windows 쪽에서 공유가 필요하면 나중에 `\\wsl$`로 접근한다.

예를 들어 이런 식으로 잡는다.

```bash
mkdir -p ~/repo
cd ~/repo
```

Windows 탐색기에서 열어 보려면 주소창에 아래 경로를 입력하면 된다.

- `\\wsl$\Ubuntu\home\<username>\repo`

---

## 4. 기본 개발 툴 설치

임베디드나 빌드 환경이라면 아래 패키지는 거의 고정으로 깔아 둔다.

```bash
sudo apt install -y \
  build-essential \
  gcc g++ make cmake ninja-build \
  git curl wget unzip zip tar \
  pkg-config \
  python3 python3-pip python3-venv \
  ca-certificates gnupg lsb-release \
  openssh-client \
  net-tools iputils-ping dnsutils \
  vim nano
```

같이 깔아 두면 편한 유틸리티도 챙겨 둔다.

```bash
sudo apt install -y htop tree jq ripgrep fd-find
```

---

## 5. VS Code 연동 (Remote - WSL)

Windows에 VS Code를 설치한 뒤 **Remote - WSL** 확장을 추가한다.

그다음 Ubuntu에서 프로젝트 폴더로 들어가 아래 명령을 친다.

```bash
code .
```

처음 실행할 때 WSL 서버가 자동으로 깔리면서 바로 연결된다.

---

## 6. Yocto 빌드 준비

Yocto는 요구하는 의존성 패키지가 많아서 최소 패키지 세트를 같이 챙겨 둔다. 배포판이나 Yocto 버전에 따라 조금 다를 수 있다.

```bash
sudo apt install -y \
  gawk wget git diffstat unzip texinfo gcc build-essential chrpath socat \
  cpio python3 python3-pip python3-pexpect xz-utils debianutils iputils-ping \
  python3-git python3-jinja2 libegl1-mesa libsdl1.2-dev pylint3 xterm \
  python3-subunit mesa-common-dev zstd lz4
```

Yocto는 디스크와 CPU, 메모리를 정말 많이 먹는다.

- 가능하면 WSL용 디스크 여유를 넉넉하게 확보해 둔다.
- 빌드 폴더는 Linux 파일시스템 안에 둔다(중요).

---

## 요약

- 설치는 `wsl --install`로 끝내고 Ubuntu에 들어오면 `apt update/upgrade`부터 돌린다.
- 대규모 빌드(특히 Yocto)는 **절대 `/mnt/c`에서 돌리지 말고** WSL의 Linux 파일시스템(`~/work`)에 둔다.
