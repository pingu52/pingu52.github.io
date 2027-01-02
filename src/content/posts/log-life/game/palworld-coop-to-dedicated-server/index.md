---
title: "[Palworld] Co-op 월드를 데디케이트 서버로 이전하기"
description: "Steam Co-op 월드와 방장 캐릭터를 WSL2의 Palworld Dedicated Server로 옮기는 과정을 정리했다."
published: 2026-07-23
updated: 2026-07-23
draft: false
image: "./palworld.jpg"
tags:
  - Palworld
  - Co-op
  - Dedicated Server
  - Save Migration
  - WSL2
category: "게임"
---

지난 글에서 Windows 11의 WSL2 Ubuntu에 Palworld Dedicated Server를 올려 뒀다.

[지난 글: WSL2에서 데디케이트 서버 구축하기](/posts/log-life/game/palworld-wsl2-dedicated-server)

이제 Steam에서 방장이 직접 열던 기존 Co-op 월드를 그쪽으로 옮길 차례다. 근데 월드 폴더만 그대로 복사해 넣는다고 끝나지 않는다. 기존 방장 캐릭터의 플레이어 ID까지 데디케이트 서버용 ID로 바꿔 줘야 한다.

작업한 환경부터 적어 둔다.

```text
클라이언트: Windows 11 Steam 버전
서버: WSL2 Ubuntu의 Linux Dedicated Server
서버 경로: ~/work/palserver
Palworld 버전: 1.0
```

## 이전 과정의 핵심

일반 Co-op 월드에서 방장 캐릭터는 고정된 플레이어 ID를 쓴다.

```text
00000000000000000000000000000001
```

근데 데디케이트 서버에서는 Steam 계정에 대응하는 별도 플레이어 ID를 쓴다. 전체 흐름을 순서대로 정리하면 7단계다.

```text
1. Windows의 Co-op 월드 전체 백업
2. 월드 폴더를 WSL 데디케이트 서버로 복사
3. DedicatedServerName을 기존 월드 ID로 변경
4. 서버에서 임시 캐릭터를 만들어 새 플레이어 ID 확인
5. 기존 방장 ID를 새 플레이어 ID로 변환
6. 변환된 월드를 서버에 적용
7. 캐릭터·팰·길드·거점 확인
```

같이 Co-op에 들어왔던 다른 Steam 플레이어들은 원래부터 계정 기반 ID를 쓰니까 보통 방장 캐릭터만 손대면 된다.

:::important
저장 데이터를 건드리기 전에 원본 월드 폴더는 무조건 다른 곳에 백업해 둬야 한다. 이후 작업은 전부 복사본으로만 진행한다.
:::

## 1. 기존 Co-op 월드 찾기

우선 Palworld와 Steam부터 완전히 끈다. 그다음 `Win + R`을 눌러 이 경로를 열면 된다.

```text
%LOCALAPPDATA%\Pal\Saved\SaveGames
```

열어 보면 Steam 버전 저장 구조가 대략 이런 식으로 잡혀 있다.

```text
SaveGames
└─ <SteamID64>
   └─ <월드 ID>
      ├─ Level.sav
      ├─ LevelMeta.sav
      ├─ LocalData.sav
      ├─ WorldOption.sav
      └─ Players
         ├─ 00000000000000000000000000000001.sav
         └─ <다른 플레이어 ID>.sav
```

월드가 여러 개 있다면 폴더 수정 날짜와 `Level.sav` 수정 시간을 보고 옮길 월드를 고르면 된다. 내가 이번에 옮긴 Co-op 월드 ID는 이거였다.

```text
139927D540631CFB61B947BEA9D05437
```

안쪽에 방장 파일도 제대로 들어 있는지 같이 봐 둔다.

```text
Players\00000000000000000000000000000001.sav
```

## 2. 원본 월드 백업

일단 Windows 파일 탐색기에서 월드 ID 폴더 통째로 바탕화면 같은 안전한 곳에 복사해 둔다.

```text
Palworld_Coop_Original_Backup
└─ 139927D540631CFB61B947BEA9D05437
   ├─ Level.sav
   ├─ LevelMeta.sav
   ├─ LocalData.sav
   ├─ WorldOption.sav
   └─ Players
```

탐색기 대신 WSL에서 바로 백업하고 싶다면 Windows 사용자명과 월드 ID를 변수로 잡아 두고 옮길 수도 있다. 먼저 월드 경로 위치부터 찾는다.

```bash
WIN_USER="<Windows 사용자명>"
WORLD_ID="139927D540631CFB61B947BEA9D05437"

SOURCE_ROOT="/mnt/c/Users/$WIN_USER/AppData/Local/Pal/Saved/SaveGames"

find "$SOURCE_ROOT" \
  -mindepth 2 \
  -maxdepth 3 \
  -type f \
  -name Level.sav \
  -printf '%TY-%Tm-%Td %TH:%TM %p\n'
```

출력에 찍힌 `<SteamID64>/<월드 ID>/Level.sav` 경로를 보고 그대로 복사하면 된다.

```bash
STEAM_ID64="<SteamID64>"
SOURCE="$SOURCE_ROOT/$STEAM_ID64/$WORLD_ID"
BACKUP_ROOT="/mnt/c/Users/$WIN_USER/Desktop/Palworld_Coop_Original_Backup"

mkdir -p "$BACKUP_ROOT"
cp -a "$SOURCE" "$BACKUP_ROOT/"
```

복사가 끝났으면 파일들이 빠짐없이 들어갔는지 구조도 한 번 훑어본다.

```bash
find "$BACKUP_ROOT/$WORLD_ID" \
  -maxdepth 2 \
  -type f \
  -printf '%P\n' |
sort
```

:::caution
`Level.sav`와 방장 파일만 떼어 놓고 백업하면 안 된다. `LevelMeta.sav`, `WorldOption.sav`, `LocalData.sav`, `Players` 폴더까지 월드 폴더 전체를 통째로 보관해야 한다.
:::

## 3. Co-op 월드를 WSL 서버로 복사

먼저 돌아가고 있는 데디케이트 서버를 완전히 내린다.

```bash
pkill -TERM -f PalServer-Linux-Shipping 2>/dev/null
sleep 3
pgrep -af PalServer
```

마지막 명령에서 아무것도 안 떠야 서버가 완전히 내려간 거다.

이제 서버 쪽 경로와 복사할 대상 경로를 변수로 잡아 둔다.

```bash
SERVER_ROOT="$HOME/work/palserver"
DEST_PARENT="$SERVER_ROOT/Pal/Saved/SaveGames/0"
DEST="$DEST_PARENT/$WORLD_ID"
```

같은 이름의 폴더가 이미 있으면 덮어쓰지 않도록 확인한 뒤 복사한다.

```bash
if test -e "$DEST"; then
  echo "이미 대상 월드 폴더가 존재합니다: $DEST"
else
  cp -a "$SOURCE" "$DEST"
fi
```

복사가 끝나면 안에 뭐가 들어갔는지 바로 확인해 본다.

```bash
find "$DEST" \
  -maxdepth 2 \
  -type f \
  -printf '%P\n' |
sort
```

최소한 이 파일들은 보여야 정상이다.

```text
Level.sav
LevelMeta.sav
Players/00000000000000000000000000000001.sav
```

간혹 폴더가 한 겹 더 중첩돼 들어가는 실수가 생기니 경로 깊이도 같이 봐 둔다.

```text
정상:
SaveGames/0/1399.../Level.sav

잘못된 구조:
SaveGames/0/1399.../1399.../Level.sav
```

## 4. 기존 월드를 활성 월드로 지정

서버를 처음 띄웠을 때 자동으로 생긴 새 월드와 방금 복사한 Co-op 월드가 같이 들어 있을 수 있다.

```bash
ls -1 "$DEST_PARENT"
```

내 환경에는 폴더가 두 개 잡혔다.

```text
139927D540631CFB61B947BEA9D05437
EE77A9292E604A90B789114BC88E9DCF
```

`EE77...`이 데디케이트 서버가 처음 만든 월드고 `1399...`가 이번에 옮길 Co-op 월드다. 이제 Linux 서버의 `GameUserSettings.ini`를 열어서 활성 월드를 바꿔 준다.

```bash
nano \
  "$SERVER_ROOT/Pal/Saved/Config/LinuxServer/GameUserSettings.ini"
```

여기서 `DedicatedServerName` 값을 기존 월드 ID로 고치면 된다.

```ini
DedicatedServerName=139927D540631CFB61B947BEA9D05437
```

따옴표나 앞뒤 공백 없이 `SaveGames/0` 아래 폴더명과 대소문자까지 똑같이 맞춰야 한다. 제대로 들어갔는지 바로 뽑아 본다.

```bash
grep '^DedicatedServerName=' \
  "$SERVER_ROOT/Pal/Saved/Config/LinuxServer/GameUserSettings.ini"
```

이렇게 찍히면 정상이다.

```text
DedicatedServerName=139927D540631CFB61B947BEA9D05437
```

## 5. 새 데디케이트 플레이어 ID 만들기

이제 서버를 띄운다.

```bash
cd "$SERVER_ROOT"

./PalServer.sh \
  -port=8211 \
  -players=8
```

기존 Co-op 방장 계정으로 Palworld를 켜고 로컬 주소로 접속한다.

```text
127.0.0.1:8211
```

새 캐릭터 생성 화면이 뜨면 바로 임시 캐릭터를 하나 만든다.

1. 이름이나 외형은 아무렇게나 임시로 잡는다.
2. 월드에 들어가서 원래 있던 건물과 거점이 제대로 보이는지 확인한다.
3. 30초쯤 기다렸다가 타이틀 화면으로 정상 종료한다.
4. 서버 쪽 저장이 끝날 때까지 잠깐 기다린다.
5. 서버도 `Ctrl+C`로 깔끔하게 내린다.

어차피 버릴 임시 캐릭터다. 기존 방장 계정이 데디케이트 서버에서 어떤 새 플레이어 ID를 받는지 알아내려고 만든 거다.

서버를 내린 뒤 최근에 생긴 플레이어 파일부터 찾아본다.

```bash
find "$DEST/Players" \
  -maxdepth 1 \
  -type f \
  -name '*.sav' \
  ! -name '*_dps.sav' \
  -printf '%T@ %TY-%Tm-%Td %TH:%TM:%TS %f\n' |
sort -nr |
head
```

원래 없던 제일 최신 파일이 방금 만든 임시 캐릭터 파일이다.

```text
6E80B1A6000000000000000000000000.sav
```

여기서 `.sav`만 뗀 문자열이 새 데디케이트 플레이어 ID가 된다.

```bash
OLD_HOST_ID="00000000000000000000000000000001"
NEW_HOST_ID="6E80B1A6000000000000000000000000"
```

실제 변환할 때는 내 예시 값 말고 본인 `Players` 폴더에 생긴 값을 넣어야 한다.

## 6. 방장 캐릭터 변환

플레이어 파일 이름만 바꿔치기하면 끝날 것 같지만 그걸로는 안 된다. `Level.sav` 안의 캐릭터, 길드, 팰, 건축물 참조가 전부 예전 ID를 그대로 물고 있어서 플레이어 파일과 `Level.sav` 내부 ID를 한꺼번에 바꿔 줘야 한다.

Palworld 1.0 저장 형식을 지원하는 브라우저 기반 변환 도구를 썼다.

[Palworld Save Converter](https://hub.tcno.co/games/palworld/converter/)

페이지에 들어가서 이 순서대로 진행하면 된다.

1. 변환 방향을 `Co-op → Dedicated`로 고른다.
2. **원본 백업 월드 폴더 전체**를 불러온다.
3. 변환할 방장 캐릭터 파일을 지정한다.

```text
00000000000000000000000000000001.sav
```

4. 대상 플레이어 ID 칸에 아까 확인한 새 데디케이트 ID를 넣는다.

```text
6E80B1A6000000000000000000000000
```

5. 원본 백업을 해 뒀는지 체크하고 변환을 돌린다.
6. 결과 ZIP 파일을 받아서 별도 폴더에 압축을 푼다.

이렇게 돌리면 선택한 방장 캐릭터의 플레이어 ID와 `Level.sav` 안의 관련 참조가 같이 바뀐다. 다른 Co-op 참가자의 플레이어 파일은 건드리지 않고 그대로 둔다.

:::warning
Pocketpair 공식 도구가 아닌 비공식 도구다. 페이지 설명상 저장 파일을 서버로 올리지 않고 브라우저 안에서 처리한다고는 하지만 변환 결과를 적용하기 전까지 원본 백업은 꼭 따로 남겨 둬야 한다.
:::

## 7. 변환된 월드를 서버에 적용

먼저 압축을 푼 변환 결과 폴더를 변수로 잡는다.

```bash
CONVERTED="/mnt/c/Users/$WIN_USER/Downloads/palworld-converted"
```

핵심 파일과 디렉터리가 빠지지 않았는지부터 체크한다.

```bash
test -f "$CONVERTED/Level.sav"
test -f "$CONVERTED/LevelMeta.sav"
test -d "$CONVERTED/Players"
```

혹시 서버가 켜져 있지는 않은지 한 번 더 확인한다.

```bash
pgrep -af PalServer
```

아무것도 안 뜨면 기존 서버 월드를 혹시 모를 상황에 대비해 한 번 더 백업해 두고 같은 ID 폴더에 변환본을 밀어 넣는다.

```bash
SERVER_BACKUP="$HOME/palworld-before-host-convert-$(date +%Y%m%d-%H%M%S)"

mv "$DEST" "$SERVER_BACKUP"
mkdir -p "$DEST"
cp -a "$CONVERTED/." "$DEST/"
```

새 방장 ID 파일까지 제대로 들어갔는지 확인한다.

```bash
test -f "$DEST/Level.sav"
test -f "$DEST/Players/$NEW_HOST_ID.sav"
```

폴더 이름 자체가 바뀌지 않았으니 `GameUserSettings.ini`의 `DedicatedServerName`은 손댈 필요 없다.

:::important
서버가 켜진 상태에서 변환 파일을 덮어쓰면 나중에 서버를 끌 때 메모리에 올라와 있던 이전 월드가 다시 저장될 수 있다. 파일 교체는 반드시 서버를 완전히 내린 상태에서 해야 한다.
:::

## 8. 이전 결과 확인

이제 서버를 다시 띄운다.

```bash
cd "$SERVER_ROOT"

./PalServer.sh \
  -port=8211 \
  -players=8
```

기존 방장 계정으로 들어가서 빠진 게 없는지 하나씩 확인해 본다.

- 기존 캐릭터의 레벨과 이름
- 인벤토리와 장비
- 보유 팰과 팰 상자
- 길드와 거점 소유권
- 건축물과 보관함
- 다른 참가자의 캐릭터 데이터

전부 멀쩡한 걸 눈으로 확인하기 전까지는 원본 백업과 교체 직전 서버 백업을 지우지 않는 게 좋다.

## 9. 지도 탐험 기록 옮기기

막상 들어가 보면 캐릭터도 멀쩡하고 거점도 그대로인데 지도만 새까맣게 초기화돼 보일 수 있다. 서버는 월드 데이터만 `SaveGames/0`에 저장하고 지도 탐험 기록이 담긴 `LocalData.sav`는 각 플레이어의 Windows PC에 따로 쌓아 둔다.

이걸 옮기려면 Palworld를 끈 상태에서 PowerShell을 연다.

```powershell
$SaveRoot = "$env:LOCALAPPDATA\Pal\Saved\SaveGames\<SteamID64>"

Get-ChildItem $SaveRoot -Directory |
Sort-Object LastWriteTime -Descending |
Select-Object Name, LastWriteTime
```

수정 시간을 보면 기존 Co-op 월드 폴더와 데디케이트 서버에 접속하면서 새로 생긴 폴더를 바로 구분할 수 있다. 새 서버 폴더 안의 `LocalData.sav`를 먼저 백업해 두고 기존 파일을 덮어쓰면 된다.

```powershell
$OldWorld = Join-Path $SaveRoot "139927D540631CFB61B947BEA9D05437"
$NewServer = Join-Path $SaveRoot "<새 서버 접속 폴더>"

Copy-Item `
  (Join-Path $NewServer "LocalData.sav") `
  (Join-Path $NewServer "LocalData.sav.before-migration.bak")

Copy-Item `
  (Join-Path $OldWorld "LocalData.sav") `
  (Join-Path $NewServer "LocalData.sav") `
  -Force
```

각자 PC에 저장되는 파일이라 지도를 살리고 싶은 플레이어는 본인 PC에서 따로 해 줘야 한다.

## 10. WorldOption.sav 처리

기존 Co-op 월드의 난이도나 배율을 그대로 가져가고 싶다면 `WorldOption.sav`를 그냥 두면 된다. 반대로 앞으로는 데디케이트 서버의 `PalWorldSettings.ini`로 설정을 관리하고 싶다면 서버를 내린 상태에서 파일 이름만 바꿔 백업해 둔다.

```bash
mv \
  "$DEST/WorldOption.sav" \
  "$DEST/WorldOption.sav.coop-backup"
```

이렇게 치워 두면 그때부터 이 파일의 설정이 먹힌다.

```text
~/work/palserver/Pal/Saved/Config/LinuxServer/PalWorldSettings.ini
```

다만 월드 이전과 방장 ID 변환이 말끔히 끝난 걸 확인한 뒤에 설정 관리 방식을 고르는 쪽이 안전하다.

## 정리

옮길 때 손대는 핵심 경로와 설정만 한 번에 모아 뒀다.

```text
Windows Co-op 원본:
%LOCALAPPDATA%\Pal\Saved\SaveGames\<SteamID64>\<월드 ID>

WSL 서버 월드:
~/work/palserver/Pal/Saved/SaveGames/0/<월드 ID>

활성 월드 지정:
Pal/Saved/Config/LinuxServer/GameUserSettings.ini

기존 Co-op 방장 ID:
00000000000000000000000000000001

새 데디케이트 방장 ID:
서버 접속 후 새로 생성된 Players/<ID>.sav의 파일명
```

월드 폴더를 복사하고 `DedicatedServerName`을 맞춰 준 다음 방장 ID까지 변환한 `Level.sav`와 `Players`를 같이 올려야 기존 진행 상황이 그대로 이어진다.

## 참고 자료

- [Palworld Server Guide 1.0 - Deploy dedicated server](https://docs.palworldgame.com/getting-started/deploy-dedicated-server/)
- [Palworld Server Guide 1.0 - Configuration parameters](https://docs.palworldgame.com/settings-and-operation/configuration/)
- [Palworld Save Converter](https://hub.tcno.co/games/palworld/converter/)
- [xNul - palworld-host-save-fix](https://github.com/xNul/palworld-host-save-fix)
