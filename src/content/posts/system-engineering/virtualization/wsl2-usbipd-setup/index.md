---
title: "[WSL2] WSL2로 USB 디바이스 연결하기 (usbipd-win 가이드)"
published: 2025-12-29
description: "WSL2에서 USB 장치가 안 보일 때 usbipd-win(USB/IP)으로 USB-UART나 디버그 프로브(ST-Link 등)를 WSL2(Ubuntu)에 연결하는 방법이다."
image: './image/usbipd-win.png'
tags: [WSL2, Windows11, USB, Ubuntu, usbipd-win]
category: "Virtualization"
draft: false
---

[지난 글: WSL2 세팅](/posts/system-engineering/virtualization/wsl2-install)에서 Windows 11에 WSL2(Ubuntu) 빌드 환경을 세팅해 뒀다. 근데 막상 USB 장치를 꽂아 보면 바로 문제가 생긴다. Windows에서는 정상 인식되는데 WSL2 쪽에서는 아예 안 잡힌다.

이럴 때 쓰는 도구가 usbipd-win(USB/IP)이다.

:::note
Windows에 꽂힌 USB를 WSL2로 패스스루해서 Linux에서 네이티브처럼 쓰는 흐름에 초점을 둔다.
:::

---

## usbipd-win이란?

Windows 쪽 USB 장치를 USB/IP 방식으로 공유해 두고 WSL2가 그 장치를 네트워크로 붙여서 쓰게 해 주는 도구다.

::github{repo="dorssel/usbipd-win"}

WSL 자체 저장소도 같이 참고하면 좋다.

::github{repo="microsoft/WSL"}

---

## 목표

- Windows 11 + WSL2 환경에서 USB 디바이스를 WSL2로 패스스루
- `usbipd list → (관리자) bind → attach → (WSL에서 확인) → detach` 흐름으로 끝내기

---

## 준비

### 0. Windows / WSL 요구사항

:::important
Microsoft 공식 가이드 기준으로 **Windows 11 Build 22000 이상**과 WSL 커널 버전 조건이 있다.  
버전 조건을 일일이 따지기보다 그냥 `wsl --update`로 WSL을 최신으로 올려 두는 편이 제일 안전하다.
:::

우선 Windows에서 WSL을 최신 상태로 맞춰 둔다.

```powershell
# (선택) WSL이 꼬였을 때는 먼저 완전 종료
wsl --shutdown

# 커널/WSL 업데이트
wsl --update
wsl --version
```

WSL(Ubuntu) 안에서 커널 버전을 확인한다.

```bash
uname -r
```

PowerShell에서 바로 확인해도 된다.

```powershell
wsl uname -r
```

---

## 1. usbipd-win 설치 (Windows)

두 가지 중 편한 쪽으로 설치하면 된다(1번 권장).

### 1.1 `.msi` 설치

[usbipd-win Github Release Page](https://github.com/dorssel/usbipd-win/releases)에서 최신 버전을 받아 설치한다.

### 1.2 `winget` 설치

```powershell
winget install --interactive --exact dorssel.usbipd-win
```

설치가 끝나면 터미널을 새로 열어 PATH가 제대로 반영됐는지 확인한다.

```powershell
usbipd --version
```

---

## 2. 연결할 USB 디바이스 확인 (Windows)

PowerShell에서 지금 꽂혀 있는 USB 장치 목록부터 뽑아 본다.

```powershell
usbipd list
```

대략 이런 식으로 나온다.

```text
BUSID  VID:PID    DEVICE                                    STATE
2-1    0483:3748  ST-LINK/V2-1                              Not shared
2-2    10c4:ea60  Silicon Labs CP210x USB to UART Bridge    Not shared
```

여기서 쓸 장치의 BUSID(예: `2-2`)를 챙겨 둔다.

:::tip
예전 글이나 구버전에서는 `usbipd wsl list` 같은 하위 명령이 보일 수 있는데 최근 가이드 기준으로는 `usbipd list`를 기본으로 쓴다.
:::

---

## 3. (중요) 디바이스 공유하기: bind (Windows 관리자)

WSL에 붙이기 전에 먼저 장치를 공유(share)해 둬야 한다. 이 단계는 **관리자 권한**이 필요하다.

```powershell
usbipd bind --busid 2-2
```

목록을 다시 확인해 본다.

```powershell
usbipd list
```

`STATE`가 `Shared`로 바뀌었으면 정상이다.

:::tip
`bind`는 영구(persistent) 설정이다. 재부팅해도 그대로 유지되니까 보통 장치당 한 번만 해 두면 된다.
:::

---

## 4. WSL2로 붙이기: attach

:::important
attach 전에 **WSL 터미널을 미리 열어 둬야 한다.**  
WSL2가 살아 있어야 attach가 안정적으로 된다.
:::

이제 WSL2로 붙인다.

```powershell
usbipd attach --wsl --busid 2-2
```

제대로 붙었는지 다시 확인한다.

```powershell
usbipd list
```

`STATE`가 `Attached`로 바뀌어 있으면 성공이다.

:::warning
장치가 WSL에 붙어 있는 동안에는 **Windows에서 해당 USB를 쓸 수 없다.**  
Windows 쪽 앱이나 드라이버가 잡고 있으면 attach가 실패할 수 있다.
:::

---

## 5. WSL(Ubuntu)에서 인식 확인

이제 WSL 터미널로 돌아가서 제대로 잡혔는지 본다.

### 5.1 `lsusb` 확인

`lsusb`가 아직 없다면 `usbutils`부터 설치한다.

```bash
sudo apt update
sudo apt install -y usbutils
```

이제 연결된 장치 목록을 찍어 본다.

```bash
lsusb
```

붙여 둔 장치(예: CP210x, ST-Link)가 목록에 뜨면 1차로 성공이다.

### 5.2 시리얼(UART)이라면 `/dev/tty*` 확인

```bash
ls -l /dev/ttyUSB* /dev/ttyACM* 2>/dev/null
```

:::caution
CH340이나 CP210x 같은 USB-UART는 장치에 따라 커널 모듈이나 권한 문제로 `/dev/ttyUSB0`가 바로 안 생길 수 있다.  
그럴 때는 우선 `dmesg -w`로 연결 이벤트부터 보고 드라이버 문제인지 권한 문제인지 나눠서 보면 된다.
:::

---

## 6. 연결 해제: detach (Windows)

작업을 마쳤으면 detach로 장치를 다시 Windows 쪽으로 돌려놓는다.

```powershell
usbipd detach --busid 2-2
```

:::note
`attach`는 비영구(non-persistent) 설정이다.  
재부팅이나 WSL 재시작, USB 재연결, 보드 리셋 뒤에는 다시 attach해야 할 수 있다.
:::

---

## 7. (선택) 공유 해제: unbind (Windows 관리자)

`bind`는 공유 상태가 계속 남는다. 공유 자체를 아예 끄고 싶으면 unbind를 쓰면 된다.  
이 단계도 **관리자 권한**이 필요하다.

```powershell
usbipd unbind --busid 2-2
```

---

## 8. 자주 겪는 문제 (Troubleshooting)

### 8.1 `Device is not shared` / `Not shared` 상태에서 attach 시도

`bind`부터 먼저 해 둬야 한다.

```powershell
# 관리자 PowerShell
usbipd bind --busid <BUSID>
```

### 8.2 `The device appears to be used by Windows`

Windows 쪽에서 그 장치를 잡고 있는 프로그램(시리얼 모니터, IDE, 드라이버 유틸 등)을 먼저 닫아야 한다.

### 8.3 보드 리셋/부트로더 진입으로 BUSID가 바뀌는 경우

펌웨어를 올리거나 부트로더로 들어갈 때 장치가 다시 잡히면서 BUSID가 바뀌어 attach가 끊길 수 있다.  
이럴 때는 `--auto-attach`와 `--hardware-id (VID:PID)` 조합을 쓰면 도움이 된다.

```powershell
# 예시: VID:PID 기반 자동 재-attach (실행 중인 동안 루프로 동작)
usbipd attach --wsl --auto-attach --hardware-id 10c4:ea60
```

:::note
`--auto-attach`는 **명령이 돌고 있는 동안** 재연결을 시도한다. 터미널에서 명령을 종료하면 재연결 시도도 같이 끝난다.
:::

---

## 요약

- Windows에서: `usbipd list → (관리자) usbipd bind → usbipd attach`
- WSL에서: `lsusb` / `/dev/ttyUSB*` 확인 후 사용
- 끝나면: `usbipd detach`
- 공유까지 끄고 싶으면: `(관리자) usbipd unbind`

---

## 참고 자료

- Microsoft 공식 가이드: Connect USB devices (WSL)  
  <https://learn.microsoft.com/windows/wsl/connect-usb>
- usbipd-win WSL 지원 위키  
  <https://github.com/dorssel/usbipd-win/wiki/WSL-support>
- usbipd-win GitHub 저장소  
  <https://github.com/dorssel/usbipd-win>
