---
title: "[Palworld] WSL2에서 데디케이트 서버 구축하기"
description: "Windows 11의 WSL2 Ubuntu에 SteamCMD로 Palworld Dedicated Server를 올리고 UDP 8211 네트워크를 여는 과정을 정리했다."
published: 2026-07-23
updated: 2026-07-23
draft: false
image: "./palworld.jpg"
tags:
  - Palworld
  - WSL2
  - SteamCMD
  - Dedicated Server
  - Windows11
  - Ubuntu
category: "게임"
---

팰월드 일반 멀티플레이는 방장이 게임을 켜 두고 있어야 친구들이 같은 월드에 들어올 수 있다.

그래서 기존 Windows 11 PC는 그대로 쓰되 WSL2 Ubuntu 안에서 Linux용 Palworld Dedicated Server를 돌리는 방식으로 바꿨다. 게임 클라이언트와 서버 프로세스를 떼어 놓을 수 있고 서버 관리를 Linux 명령으로 처리할 수 있다는 점이 마음에 들었다.

Palworld 1.0 공식 가이드는 Linux 64비트와 SteamCMD 구성을 지원한다. 공식 가이드가 명시한 지원 환경은 Linux인데 여기서는 Windows 위의 WSL2에서 그 공식 Linux 서버를 그대로 띄운다.

## 구성

전체 배치는 이렇게 잡았다.

```text
Windows 11
├─ Palworld 게임 클라이언트
└─ WSL2 Ubuntu
   └─ ~/work/palserver
      ├─ PalServer.sh
      └─ Pal/Saved
```

외부 플레이어 트래픽이 WSL2 안의 서버까지 닿는 경로도 미리 그려 뒀다.

```text
외부 플레이어
  ↓ 공인 IP:8211/UDP
공유기 포트포워딩
  ↓ Windows PC의 내부 IP:8211/UDP
Windows 방화벽
  ↓
Hyper-V 방화벽
  ↓ mirrored networking
WSL2 PalServer:8211/UDP
```

네트워크 쪽은 딱 세 가지 원칙으로 잡았다.

- WSL2는 `mirrored` 네트워크 모드로 쓴다.
- 공유기 포트포워딩 대상에는 Windows PC의 내부 IP를 넣는다.
- 게임 접속에 필요한 `UDP 8211`만 연다.

## 준비 사항

Palworld 1.0 공식 요구사항은 이 정도다.

- CPU: 4코어 이상 권장
- 메모리: 16GB, 대규모 서버는 32GB 이상 권장
- 저장장치: 빠른 SSD 권장
- 네트워크: 기본 `UDP 8211` 포트포워딩
- 운영체제: Windows 64비트 또는 Linux 64비트

아직 WSL2를 안 깔았다면 지난 글부터 보고 오는 편이 낫다.

[지난 글: WSL2 세팅](/posts/system-engineering/virtualization/wsl2-install)

여기부터는 Windows 11에 WSL2 Ubuntu가 이미 깔려 있다는 전제로 진행한다.

:::note
Palworld 공식 문서는 저장장치 I/O 문제로 Docker Desktop 배포를 권장하지 않는다. 그래서 Docker Desktop을 거치지 않고 WSL2 안에 SteamCMD와 서버를 바로 깔았다.
:::

## 1. WSL2 상태 확인

우선 관리자 PowerShell을 열어 WSL을 최신으로 올리고 배포판 상태부터 확인한다.

```powershell
wsl --update
wsl --version
wsl -l -v
```

여기서 Ubuntu의 `VERSION`이 `2`로 찍혀 있어야 한다.

```text
NAME      STATE    VERSION
Ubuntu    Running  2
```

혹시 WSL1로 잡혀 있다면 배포판 이름을 확인한 뒤 WSL2로 올려 준다.

```powershell
wsl --set-version Ubuntu 2
```

## 2. mirrored networking 설정

Palworld는 기본 포트로 `UDP 8211`을 쓴다. WSL2 기본 NAT 모드에서도 서버를 못 띄우는 건 아니지만 외부 UDP 트래픽을 WSL 안쪽까지 끌어다 붙이려면 구성이 꽤 번거로워진다.

Windows 11 22H2 이상이라면 `mirrored` 네트워크 모드를 쓸 수 있다. 이걸 켜면 Windows 네트워크 인터페이스가 WSL에 그대로 미러링된다. Windows와 WSL 사이에서 `localhost`가 바로 통하고 LAN에서도 WSL 서비스로 직접 붙을 수 있다.

PowerShell에서 WSL 설정 파일부터 연다.

```powershell
notepad $env:USERPROFILE\.wslconfig
```

여기에 네트워크 모드와 방화벽 옵션을 추가한다.

```ini
[wsl2]
networkingMode=mirrored
firewall=true
```

이미 메모리나 CPU 제한을 걸어 뒀다면 기존 설정은 그대로 두고 밑에 붙이면 된다.

```ini
[wsl2]
memory=24GB
processors=12
networkingMode=mirrored
firewall=true
```

바꾼 설정을 먹이려면 WSL을 한 번 완전히 내려야 한다.

```powershell
wsl --shutdown
```

그러고 나서 Ubuntu를 다시 켠다.

:::important
`wsl --shutdown`을 쳐도 설치된 파일이 날아가지는 않는다. 다만 돌아가고 있는 모든 WSL 배포판과 프로세스가 한꺼번에 내려가니 다른 빌드나 개발 서버가 켜져 있다면 작업부터 저장해 둬야 한다.
:::

## 3. SteamCMD 설치

이제부터는 WSL Ubuntu 터미널에서 작업한다. SteamCMD 실행에 필요한 패키지와 운영 도구부터 깐다.

```bash
sudo apt update
sudo apt install -y \
  lib32gcc-s1 \
  lib32stdc++6 \
  curl \
  tar \
  tmux
```

다음으로 SteamCMD와 Palworld 서버를 둘 디렉터리를 만들어 둔다.

```bash
mkdir -p ~/steamcmd ~/work/palserver
cd ~/steamcmd
```

SteamCMD 압축 파일을 받아서 바로 푼다.

```bash
curl -fsSL \
  https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz \
  | tar -xz
```

제대로 풀렸는지 목록을 확인해 본다.

```bash
ls -al ~/steamcmd
```

이 두 항목이 보이면 설치는 끝이다.

```text
steamcmd.sh
linux32/
```

## 4. Palworld Dedicated Server 설치

이제 SteamCMD로 Palworld Dedicated Server를 받는다.

```bash
cd ~/steamcmd

./steamcmd.sh \
  +force_install_dir "$HOME/work/palserver" \
  +login anonymous \
  +app_update 2394010 validate \
  +quit
```

여기서 `2394010`이 Palworld Dedicated Server의 Steam App ID다. 다운로드가 끝나면 서버 디렉터리 안쪽을 확인해 본다.

```bash
ls -al ~/work/palserver
```

대충 이런 구조로 파일이 채워진다.

```text
palserver
├─ DefaultPalWorldSettings.ini
├─ Engine/
├─ Pal/
└─ PalServer.sh
```

서버 파일은 WSL의 Linux 파일시스템인 `~/work/palserver`에 뒀다. Linux 명령으로 다루는 파일은 WSL 파일시스템 안에 두는 편이 성능도 더 낫고 저장 데이터도 Windows 마운트 경로와 따로 떼어 관리할 수 있다.

## 5. 서버 최초 실행

설정 디렉터리는 서버를 딱 한 번 띄워야 자동으로 만들어진다. 실행 권한을 주고 바로 돌려 본다.

```bash
cd ~/work/palserver
chmod +x PalServer.sh

./PalServer.sh \
  -port=8211 \
  -players=8
```

로그 끝부분에 이 줄이 뜨는지 본다.

```text
Running Palworld dedicated server on :8211
```

설정과 저장 디렉터리가 생길 때까지 잠깐 기다렸다가 `Ctrl+C`로 서버를 내린다. 디렉터리가 잘 만들어졌는지도 바로 확인한다.

```bash
ls -al Pal/Saved/Config/LinuxServer
ls -al Pal/Saved/SaveGames/0
```

참고로 예전 글들에서 자주 보이던 멀티스레드 옵션들은 Palworld 1.0부터 무조건 붙이지 않는 게 낫다.

```text
-useperfthreads
-NoAsyncLoadingThread
-UseMultithreadForDS
```

공식 문서에서도 1.0 이상에서는 이 옵션을 빼 두는 편이 성능에 유리할 수 있다고 안내한다. 처음에는 `-port`와 `-players`만 깔끔하게 넘기고 시작하는 쪽이 좋다.

## 6. 서버 설정 파일 만들기

우선 기본 설정 파일을 Linux 서버 설정 디렉터리로 복사해 온다.

```bash
cd ~/work/palserver

cp \
  DefaultPalWorldSettings.ini \
  Pal/Saved/Config/LinuxServer/PalWorldSettings.ini
```

실제로 고쳐야 하는 건 방금 복사한 파일이다.

```bash
nano Pal/Saved/Config/LinuxServer/PalWorldSettings.ini
```

`DefaultPalWorldSettings.ini`는 어디까지나 새 설정을 뽑아 쓸 때 참고하는 원본이라 그 파일만 고쳐 봐야 서버에는 전혀 반영되지 않는다.

열어 보면 헤더 밑에 `OptionSettings`가 한 줄로 길게 붙어 있다.

```ini
[/Script/Pal.PalGameWorldSettings]
OptionSettings=(...)
```

:::warning
`OptionSettings=(...)` 안의 쉼표·따옴표·마지막 괄호를 하나라도 날리면 전체 설정이 통째로 안 먹을 수 있다. 항목 이름으로 검색해서 값만 조심스럽게 바꾸는 편이 안전하다.
:::

### 개인 서버에서 먼저 바꿀 값

| 설정 | 용도 | 예시 |
|---|---|---|
| `ServerName` | 서버 이름 | `"Pingu Palworld"` |
| `ServerDescription` | 서버 설명 | `"Private server"` |
| `ServerPassword` | 접속 비밀번호 | 별도의 접속용 비밀번호 |
| `AdminPassword` | 관리자 권한 비밀번호 | 접속 비밀번호와 다른 긴 값 |
| `ServerPlayerMaxNum` | 최대 접속 인원 | `8` |
| `bIsUseBackupSaveData` | 서버 자체 백업 활성화 | `True` |
| `bAllowClientMod` | 모드 클라이언트 접속 허용 | 모드를 쓰지 않으면 `False` |
| `RCONEnabled` | RCON 활성화 | `False` |
| `RESTAPIEnabled` | REST API 활성화 | `False` |

친구 몇 명만 들어오는 개인 서버라면 RCON이나 REST API는 굳이 켤 필요 없다. 접속 비밀번호와 관리자 비밀번호도 서로 다르게 잡는 게 맞다.

### 게임 배율 설정

내 서버는 좀 쾌적하게 돌리려고 배율 몇 가지를 손봤다.

| 설정 | 값 | 체감 |
|---|---:|---|
| `ExpRate` | `5.0` | 경험치 획득량 5배 |
| `PalSpawnNumRate` | `1.5` | 팰 출현량 증가 |
| `CollectionDropRate` | `3.0` | 채집 자원 획득량 3배 |
| `PlayerStomachDecreaceRate` | `0.5` | 플레이어 허기 소모 감소 |
| `PlayerStaminaDecreaceRate` | `0.3` | 플레이어 스태미나 소모 감소 |
| `PalStomachDecreaceRate` | `0.7` | 팰 허기 소모 감소 |
| `PalStaminaDecreaceRate` | `0.7` | 팰 스태미나 소모 감소 |
| `PalEggDefaultHatchingTime` | `1.0` | 거대 알 기준 부화 시간 1시간 |

근데 `Rate` 숫자를 키웠을 때 어느 방향으로 작용하는지는 항목마다 다르다.

- 획득량이나 공격력 계열은 값이 클수록 올라간다.
- `DecreaceRate`는 반대로 값이 작을수록 허기나 스태미나가 천천히 닳는다.
- `PalSpawnNumRate`를 키우면 팰이 많아지는 만큼 서버 부하도 같이 올라갈 수 있다.
- 공식 문서만 봐서는 동작이 애매한 값은 그냥 기본값으로 두는 편이 안전하다.

나머지 전체 설정 항목은 글 끝에 걸어 둔 Palworld 공식 Configuration 문서를 보면 된다.

## 7. Windows 방화벽 설정

이제 외부에서 들어오는 `UDP 8211` 트래픽을 Windows 방화벽에서 열어 줄 차례다. 먼저 집 네트워크 프로필이 `Private`인지 확인한다.

```powershell
Get-NetConnectionProfile
```

확인됐으면 관리자 PowerShell에서 인바운드 규칙을 추가한다.

```powershell
New-NetFirewallRule `
  -DisplayName "Palworld Dedicated UDP 8211" `
  -Direction Inbound `
  -Protocol UDP `
  -LocalPort 8211 `
  -Action Allow `
  -Profile Private
```

규칙이 제대로 들어갔는지 바로 뽑아 본다.

```powershell
Get-NetFirewallRule `
  -DisplayName "Palworld Dedicated UDP 8211" |
Format-Table DisplayName, Enabled, Direction, Action, Profile
```

## 8. Hyper-V 방화벽 설정

Windows 방화벽만 열었다고 끝이 아니다. Windows 11의 WSL2 트래픽에는 Hyper-V 방화벽도 같이 걸린다.

먼저 WSL의 `VMCreatorId`부터 조회한다.

```powershell
$wslId = (
  Get-NetFirewallHyperVVMCreator |
  Where-Object FriendlyName -eq "WSL"
).VMCreatorId

$wslId
```

받아 온 ID를 넘겨서 `UDP 8211` 인바운드 규칙을 만든다.

```powershell
New-NetFirewallHyperVRule `
  -Name "Palworld-WSL-UDP-8211" `
  -DisplayName "Palworld WSL UDP 8211" `
  -Direction Inbound `
  -VMCreatorId $wslId `
  -Protocol UDP `
  -LocalPorts 8211 `
  -Action Allow
```

잘 등록됐는지 확인한다.

```powershell
Get-NetFirewallHyperVRule `
  -Name "Palworld-WSL-UDP-8211" |
Format-List Name, Enabled, Direction, Protocol, LocalPorts, Action, VMCreatorId
```

WSL 인바운드를 통째로 열어 둘 필요는 없다. Palworld에 필요한 `UDP 8211`만 딱 개별 규칙으로 풀어 주면 충분하다.

## 9. 공유기 포트포워딩

마지막 네트워크 단계는 공유기다. 일단 Windows PC의 내부 IPv4 주소부터 확인한다.

```powershell
ipconfig
```

가령 내부 IP가 `192.168.0.50`이라면 공유기 설정에 이 규칙을 넣으면 된다.

```text
이름:      Palworld
프로토콜:  UDP
외부 포트: 8211
내부 IP:   192.168.0.50
내부 포트: 8211
```

여기서 포워딩 대상은 **Windows PC의 LAN 주소**로 잡아야 한다. WSL의 `172.x.x.x` 주소는 가상 네트워크 안쪽에서만 쓰인다.

mirrored networking을 켜 뒀으니 Windows에서 WSL IP로 다시 포트포워딩을 걸어 줄 필요는 없다. 공유기·Windows 방화벽·Hyper-V 방화벽 세 군데만 똑같이 `UDP 8211`을 통과시키면 끝이다.

:::caution
개인 서버에서 IP 직접 접속만 쓸 생각이라 이 포트들은 추가로 열지 않았다.

```text
TCP 8211
TCP 8212
TCP 25575
UDP 27016
```

REST API나 RCON, 커뮤니티 서버 공개 같은 부가 기능을 켤 때만 공식 문서를 보고 필요한 포트를 따로 여는 편이 낫다. DMZ나 전체 포트 개방은 쓰지 않는다.
:::

## 10. 서버 실행

이제 WSL에서 서버를 띄워 본다.

```bash
cd ~/work/palserver

./PalServer.sh \
  -port=8211 \
  -players=8
```

다른 WSL 터미널을 하나 더 열어서 포트가 제대로 열렸는지 확인한다.

```bash
sudo ss -lunp | grep ':8211'
```

정상적으로 떴다면 대략 이런 식으로 찍힌다.

```text
UNCONN 0 0 0.0.0.0:8211 0.0.0.0:* users:(("PalServer-Linux",...))
```

## 11. 서버 접속

데디케이트 서버는 일반 멀티플레이처럼 초대 코드가 안 나온다. Palworld 서버 목록 아래에 있는 직접 접속 입력란에 `IP:포트`를 바로 치고 들어가야 한다.

```text
같은 Windows PC: 127.0.0.1:8211
같은 공유기 내부: Windows PC의 내부IP:8211
외부 친구: 집의 공인IPv4:8211
```

같은 공유기에 물려 있고 Windows PC IP가 `192.168.0.50`이라면 이렇게 치면 된다.

```text
192.168.0.50:8211
```

바깥에서 들어오는 친구한테는 집 공인 IPv4와 포트를 넘겨주면 된다.

```text
<공인IPv4>:8211
```

## 12. tmux로 서버 유지

일반 터미널에 그냥 띄워 두면 창을 닫는 순간 서버도 같이 내려갈 수 있다. 가볍게 굴리는 개인 서버라면 `tmux` 세션으로 떼어 두는 게 편하다.

```bash
cd ~/work/palserver
tmux new -s palworld
```

세션 안으로 들어왔으면 평소처럼 서버를 올린다.

```bash
./PalServer.sh \
  -port=8211 \
  -players=8
```

서버는 켜 둔 채로 세션에서만 빠져나온다.

```text
Ctrl+B
D
```

나중에 서버 콘솔을 다시 보고 싶으면 이렇게 붙으면 된다.

```bash
tmux attach -t palworld
```

:::note
tmux는 어디까지나 터미널 세션만 떼어 놓는 도구다. Windows를 끄거나 절전 모드로 들어가거나 `wsl --shutdown`을 치면 서버도 같이 멈춘다. 진짜 24시간 상시 운영이 필요하다면 별도 Linux 서버나 VPS를 쓰는 편이 맞다.
:::

## 13. 설정 변경과 안전한 종료

`PalWorldSettings.ini`는 서버가 돌아가는 도중에 고쳐 봐야 바로 먹히지 않는다. 설정을 바꾸려면 월드부터 저장하고 서버를 정상 종료한 뒤에 파일을 만져야 한다.

우선 게임 채팅창에서 관리자 권한부터 얻는다.

```text
/AdminPassword <관리자비밀번호>
```

월드를 저장하고 30초 뒤에 서버가 내려가도록 명령을 친다.

```text
/Save
/Shutdown 30 서버 설정을 변경합니다.
```

서버가 완전히 내려간 걸 보고 설정 파일 백업부터 떠 둔다.

```bash
cd ~/work/palserver

cp \
  Pal/Saved/Config/LinuxServer/PalWorldSettings.ini \
  "Pal/Saved/Config/LinuxServer/PalWorldSettings.ini.$(date +%Y%m%d-%H%M%S).bak"
```

이제 원하는 값을 고치고 서버를 다시 띄우면 된다.

```bash
nano Pal/Saved/Config/LinuxServer/PalWorldSettings.ini

./PalServer.sh \
  -port=8211 \
  -players=8
```

## 14. 서버 업데이트와 백업

서버를 업데이트할 때도 순서는 똑같다. 먼저 서버를 정상 종료하고 `Saved` 디렉터리부터 통째로 백업해 둔다.

```bash
cp -a \
  ~/work/palserver/Pal/Saved \
  "$HOME/palworld-saved-backup-$(date +%Y%m%d-%H%M%S)"
```

그다음 SteamCMD로 서버 파일을 최신 버전으로 당겨 온다.

```bash
cd ~/steamcmd

./steamcmd.sh \
  +force_install_dir "$HOME/work/palserver" \
  +login anonymous \
  +app_update 2394010 validate \
  +quit
```

업데이트가 끝나면 평소처럼 다시 띄우면 된다.

```bash
cd ~/work/palserver

./PalServer.sh \
  -port=8211 \
  -players=8
```

## 정리

WSL2에서 Palworld Dedicated Server를 굴릴 때 챙겨야 할 구성을 한데 모아 뒀다.

```text
서버:
WSL2 Ubuntu + SteamCMD + ~/work/palserver

WSL 네트워크:
networkingMode=mirrored
firewall=true

공유기:
UDP 8211 → Windows PC의 내부 IP

Windows 방화벽:
UDP 8211 인바운드 허용

Hyper-V 방화벽:
WSL VMCreatorId에 UDP 8211 인바운드 허용

서버 실행:
./PalServer.sh -port=8211 -players=8
```

Windows에서 WSL IP로 따로 포트 프록시를 뚫을 필요는 없다. 꼭 필요한 포트만 최소한으로 열고 RCON이나 REST API는 안 쓸 거면 꺼 두는 편이 안전하다.

## 참고 자료

- [Palworld Server Guide 1.0 - Requirements](https://docs.palworldgame.com/getting-started/requirements/)
- [Palworld Server Guide 1.0 - Deploy dedicated server](https://docs.palworldgame.com/getting-started/deploy-dedicated-server/)
- [Palworld Server Guide 1.0 - Configure the server](https://docs.palworldgame.com/settings-and-operation/arguments/)
- [Palworld Server Guide 1.0 - Configuration parameters](https://docs.palworldgame.com/settings-and-operation/configuration/)
- [Palworld Server Guide 1.0 - Commands](https://docs.palworldgame.com/settings-and-operation/commands/)
- [Palworld Server Guide 1.0 - Connect to the server](https://docs.palworldgame.com/getting-started/connect-server/)
- [Microsoft Learn - Accessing network applications with WSL](https://learn.microsoft.com/en-us/windows/wsl/networking)
- [Microsoft Learn - Advanced settings configuration in WSL](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)
- [Microsoft Learn - Configure Hyper-V firewall](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/hyper-v-firewall)
- [Microsoft Learn - Working across Windows and Linux file systems](https://learn.microsoft.com/en-us/windows/wsl/filesystems)
