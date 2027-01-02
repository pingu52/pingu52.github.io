---
title: "WSL Codex CLI와 Windows 앱의 대화 기록 통합하기"
description: "WSL Codex CLI와 Windows ChatGPT/Codex 앱이 같은 CODEX_HOME을 쓰도록 맞추고 기존 기록 통합과 SQLite 충돌, GUI 최근 목록 누락까지 복구한 과정을 정리했다."
published: 2026-07-26 02:30:00
updated: 2026-07-26 02:30:00
draft: false
tags:
  - Codex
  - ChatGPT
  - WSL2
  - Windows11
  - SQLite
  - Troubleshooting
category: "Virtualization"
---

Windows에서는 ChatGPT/Codex 앱을 쓰고 WSL에서는 Codex CLI를 썼다. 양쪽에서 나눈 대화를 한 목록에서 이어 보고 싶었다.

같은 OpenAI 계정으로 로그인했으니 알아서 공유될 줄 알았는데 막상 기본 상태에서는 따로 논다. Windows 앱과 WSL CLI가 애초에 서로 다른 `.codex` 디렉터리를 바라보고 있어서다.

두 환경의 기록을 하나로 합치면서 거친 작업은 크게 여섯 단계다.

- Windows 앱의 Codex Agent를 WSL로 전환
- Windows와 WSL이 같은 `CODEX_HOME`을 보도록 설정
- 양쪽에 이미 있던 세션 기록 보존과 통합
- SQLite migration checksum 충돌 복구
- CLI 세션이 Windows 앱의 최근 목록에 안 뜨는 문제 해결
- GUI → CLI, CLI → GUI 방향별 동작 검증

:::warning
기본 설정 방법은 OpenAI 공식 문서를 따랐다. 다만 기존 기록을 합치고 SQLite를 복구한 부분은 당시 깔려 있던 버전의 내부 저장 구조를 직접 뜯어보며 처리한 내용이다.

Codex 내부 DB 스키마는 버전이 올라가면 바뀔 수 있다. 앱과 CLI를 둘 다 완전히 끄고 전체 백업을 먼저 만든 뒤 진행해야 하며 테이블이나 파일 구성이 다르면 그대로 따라 하면 안 된다.
:::

---

## 검증 환경

동기화를 시험한 환경은 이렇다.

| 구분 | 버전 |
| --- | --- |
| Windows | Windows 11 + WSL2 |
| WSL Codex CLI | `codex-cli 0.145.0` |
| Windows 앱 | `OpenAI.Codex 26.721.4979.0` |
| Windows 앱 번들 Codex | `0.146.0-alpha.3.1` |
| WSL 셸 | zsh |

CLI와 Windows 앱에 묶여 있는 Codex 버전이 달랐다. 중간에 시작 오류가 한 번 터졌는데 알고 보니 보조 DB의 마이그레이션 체크섬이 서로 안 맞아서 생긴 문제였다.

---

## 먼저 알아둘 저장 구조

OpenAI 공식 문서 기준으로 Windows 앱의 Codex 홈은 여기다.

```text
C:\Users\<WindowsUser>\.codex
```

반면 WSL의 Codex CLI는 기본적으로 Linux 홈 아래를 쓴다.

```text
/home/<WslUser>/.codex
```

그러니 같은 계정으로 로그인해 둬도 기본값에선 설정이나 인증 캐시, 세션 기록이 자동으로 이어지지 않는다.

`CODEX_HOME` 안에는 설정 파일과 세션 JSONL, SQLite 상태 DB, 인증 정보, 로그와 캐시 같은 Codex 로컬 상태가 한데 들어간다. 이번 환경에서 열어 본 주요 파일 구조는 이랬다.

```text
.codex/
├── config.toml
├── session_index.jsonl
├── sessions/
│   └── YYYY/MM/DD/rollout-*.jsonl
├── state_5.sqlite
├── logs_2.sqlite
├── goals_1.sqlite
├── memories_1.sqlite
└── sqlite/
    └── codex-dev.db
```

파일별 역할을 단순하게 그려 보면 이런 흐름이다.

```text
sessions/rollout-*.jsonl ─┐
                          ├─ state_5.sqlite ── Codex CLI의 resume 목록
session_index.jsonl ──────┘
                                  │
                                  └─ sqlite/codex-dev.db
                                      └─ Windows 앱의 최근 목록
```

`state_5.sqlite`에 대화가 멀쩡히 들어가 있어도 Windows 앱이 따로 관리하는 최근 목록 카탈로그가 갱신되지 않으면 GUI 쪽엔 안 보일 수 있다.

---

## 1. Windows 앱의 Agent를 WSL로 변경

먼저 Windows ChatGPT/Codex 앱에서 Agent를 WSL 쪽으로 돌려야 한다.

1. **Settings**를 연다.
2. Codex **Agent**를 Windows native에서 **WSL**로 바꾼다.
3. 앱을 완전히 끝낸 뒤 다시 켠다.

공식 문서에도 Agent 변경은 앱을 재시작해야 적용된다고 나와 있다.

내 환경에서는 설정을 바꾸고 나니 공유 `config.toml`에 이 항목이 같이 찍혀 있었다.

```toml
[desktop]
runCodexInWindowsSubsystemForLinux = true
```

이 값은 설정이 제대로 먹었는지 확인하는 정도로만 보고 가능하면 `config.toml`을 손으로 고치기보다 앱 Settings에서 바꾸는 편이 낫다.

---

## 2. WSL에서 Windows의 `CODEX_HOME` 사용

Windows 앱을 한 번이라도 켜서 `%USERPROFILE%\.codex`가 만들어진 상태라면 WSL에서 해당 경로가 보이는지부터 확인한다.

```bash
ls -la /mnt/c/Users/<WindowsUser>/.codex
```

일단 현재 셸에서만 시험해 보려면 환경 변수만 잠깐 걸어 둔다.

```bash
export CODEX_HOME=/mnt/c/Users/<WindowsUser>/.codex
```

zsh를 열 때마다 자동으로 먹게 하려면 `~/.zshrc`에 넣어 둔다.

```bash
echo 'export CODEX_HOME=/mnt/c/Users/<WindowsUser>/.codex' >> ~/.zshrc
source ~/.zshrc
```

적용이 잘 됐는지 찍어 본다.

```bash
printenv CODEX_HOME
codex --version
```

새로 깐 환경이고 한쪽에만 기록이 있다면 사실 여기까지만 해도 충분하다. 그다음부터는 Windows 앱과 WSL CLI가 같은 Codex 홈을 보고 세션을 읽는다.

:::important
양쪽 `.codex`에 이미 살려야 할 기록이 있다면 아직 `CODEX_HOME`을 영구 적용하지 않는다. 한쪽 디렉터리를 다른 쪽에 그냥 덮어씌우면 세션 파일과 SQLite 인덱스가 서로 어긋날 수 있다.
:::

---

## 3. 기존 Windows·WSL 기록을 모두 보존하기

내 환경에는 통합 전에 양쪽 모두 기존 기록이 남아 있었다.

| 위치 | rollout 파일 |
| --- | ---: |
| WSL `~/.codex` | 12개 |
| Windows `%USERPROFILE%\.codex` | 23개 |
| 통합 후 | 35개 |

합치고 나니 `state_5.sqlite`에도 똑같이 35개 행이 들어갔다.

- 사용자 대화: 9개
- 내부 서브에이전트 세션: 26개

서브에이전트 기록도 데이터로는 다 남기되 일반 최근 목록에 사용자 대화처럼 섞여 나오지 않도록 `thread_source` 값은 그대로 뒀다.

### 3.1 Codex 프로세스 완전 종료

우선 WSL Codex CLI부터 끝낸다. Windows 앱은 창만 닫으면 안 되고 시스템 트레이에서도 완전히 종료해야 한다.

PowerShell에서 남은 프로세스가 있는지 본다.

```powershell
Get-Process -Name ChatGPT -ErrorAction SilentlyContinue
```

아직 남아 있으면 앱의 **Quit**으로 끄거나 작업 관리자에서 정리한다.

WSL 쪽에서도 관련 프로세스가 떠 있는지 확인한다.

```bash
pgrep -af 'codex|app-server'
```

:::warning
Codex가 켜져 있는 동안엔 rollout JSONL과 SQLite WAL을 계속 건드릴 수 있다. 프로세스가 살아 있는 상태에서 복사하면 JSONL 마지막 레코드가 잘리거나 DB 본체와 WAL 시점이 어긋날 수 있다.
:::

### 3.2 양쪽 전체 백업

Windows 쪽을 최종 공용 저장소로 잡았다. 기록을 합치기 전에 양쪽 디렉터리 전체를 따로 빼서 백업해 뒀다.

```bash
WSL_CODEX_HOME="$HOME/.codex"
WIN_CODEX_HOME="/mnt/c/Users/<WindowsUser>/.codex"
BACKUP_ROOT="/mnt/c/Users/<WindowsUser>/.codex-merge-backups/$(date +%Y%m%dT%H%M%S%z)"

mkdir -p "$BACKUP_ROOT"
cp -a "$WSL_CODEX_HOME" "$BACKUP_ROOT/wsl-codex-home"
cp -a "$WIN_CODEX_HOME" "$BACKUP_ROOT/windows-codex-home"
```

실제 작업에서 만든 첫 백업도 `.codex-merge-backups/<timestamp>` 구조로 그대로 남겨 뒀다.

<span id="33-파일-복사가-아니라-세션-id-기준으로-병합"></span>

### 3.3 세션 ID를 기준으로 합치기

`cp -a ~/.codex/* /mnt/c/.../.codex/`처럼 무작정 복사하지 않았다. 별도 통합 스크립트를 짜서 아래 순서대로 돌렸다.

1. 양쪽 `sessions/`와 `archived_sessions/`의 `rollout-*.jsonl`을 훑는다.
2. 각 JSONL의 `session_meta`에서 UUID를 읽는다.
3. 마지막 줄이 온전한 JSON 레코드인지 검사한다.
4. 같은 UUID가 이미 있으면 파일 내용이 동일한지 확인하고 다르면 충돌로 보고 바로 멈춘다.
5. Windows 쪽 상대 경로를 유지하면서 빠진 rollout 파일만 복사한다.
6. `session_index.jsonl`은 `id`와 `updated_at` 기준으로 최신 이름을 남긴다.
7. Windows 쪽 `state_5.sqlite` 스키마에 맞춰 thread 행을 합친다.
8. `rollout_path`를 최종 Windows/WSL 공용 경로로 다시 쓴다.
9. 파일 UUID 집합과 DB UUID 집합이 딱 맞아떨어지는지 검증한다.
10. `PRAGMA integrity_check`가 `ok`로 떨어질 때만 실제 DB를 교체한다.

rollout 파일 개수는 작업 전에 이렇게 먼저 세 볼 수 있다.

```bash
find "$WSL_CODEX_HOME/sessions" -type f -name 'rollout-*.jsonl' | wc -l
find "$WIN_CODEX_HOME/sessions" -type f -name 'rollout-*.jsonl' | wc -l
```

SQLite 자체 무결성은 Python 기본 모듈로 확인했다.

```bash
WIN_CODEX_HOME="/mnt/c/Users/<WindowsUser>/.codex" python3 -c '
import os
import sqlite3

path = os.path.join(os.environ["WIN_CODEX_HOME"], "state_5.sqlite")
connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
print("integrity:", connection.execute("PRAGMA integrity_check").fetchone()[0])
print("threads:", connection.execute("SELECT COUNT(*) FROM threads").fetchone()[0])
'
```

:::note
`sessions/*.jsonl`이 실제 대화 원본이고 `state_5.sqlite`는 그 대화를 찾아서 띄워 주기 위한 상태를 같이 들고 있다. 한쪽만 옮겨서는 `codex resume`이나 GUI 최근 목록이 생각대로 안 보일 수 있었다.
:::

---

## 4. `migration 1 was previously applied but has been modified`

기록을 합치고 바로 WSL에서 Codex를 띄워 봤더니 이런 오류가 떴다.

```text
Codex couldn't start because its local database appears to be damaged.

failed to migrate log DB at .../logs_2.sqlite:
migration 1 was previously applied but has been modified
```

오류 문구만 보면 `state_5.sqlite`랑 대화 기록이 통째로 깨진 것처럼 보인다. 근데 막상 확인해 보니 상황이 달랐다.

- `state_5.sqlite`: 무결성 `ok`
- rollout 파일: 35개
- thread 행: 35개
- 누락되거나 오래된 rollout 경로: 0개
- 충돌 지점: `logs_2.sqlite`의 migration checksum

WSL CLI `0.145.0`과 Windows 앱 번들 `0.146.0-alpha.3.1`이 같은 버전 번호의 migration에 서로 다른 checksum을 쓰고 있었다. 서로 다른 Codex 빌드가 만든 보조 DB의 스키마 이력이 부딪힌 거다.

### 4.1 migration checksum 확인

Codex의 SQLite DB 안에는 `_sqlx_migrations` 테이블이 들어 있다. 버전과 checksum을 직접 꺼내 봤다.

```bash
DB_PATH="/mnt/c/Users/<WindowsUser>/.codex/logs_2.sqlite" python3 -c '
import os
import sqlite3

database = os.environ["DB_PATH"]
connection = sqlite3.connect(
    f"file:{database}?mode=ro",
    uri=True,
)
print(connection.execute("PRAGMA integrity_check").fetchone()[0])
for row in connection.execute(
    "SELECT version, description, hex(checksum) "
    "FROM _sqlx_migrations ORDER BY version"
):
    print(row)
'
```

DB 자체는 `ok`인데 같은 migration version의 checksum이 실행 파일마다 다르다면 대화 DB 복구보다 버전 호환성 문제를 먼저 의심해야 한다.

### 4.2 대화 DB는 유지하고 보조 DB만 재생성

임시 복제본에서 문제가 된 보조 DB만 떼어 낸 뒤 양쪽 Codex로 초기화 시험을 돌려 봤다. 아래 세 DB를 새 스키마로 다시 만들게 했을 때 두 버전 다 문제없이 떴다.

```text
logs_2.sqlite
goals_1.sqlite
memories_1.sqlite
```

복구 전에 안에 든 데이터도 미리 확인했다.

| DB | 보존한 데이터 |
| --- | ---: |
| `logs_2.sqlite` | 로그 2,025건 |
| `goals_1.sqlite` | 목표 0건 |
| `memories_1.sqlite` | 작업 및 결과 0건 |

대화가 들어 있는 `state_5.sqlite`와 rollout 파일은 손대지 않았다.

:::caution
`goals_1.sqlite`나 `memories_1.sqlite`에 실제 데이터가 들어 있다면 무작정 재생성하면 안 된다. 테이블과 행 수부터 확인하고 필요한 데이터는 따로 빼 두거나 같은 버전의 Codex로 마이그레이션해야 한다.
:::

앱과 CLI를 둘 다 완전히 끄고 전체 백업까지 챙겨 둔 상태라면 충돌 난 보조 DB의 본체·WAL·SHM을 복구 폴더로 옮겨서 Codex가 새로 만들게 할 수 있다.

```bash
WIN_CODEX_HOME="/mnt/c/Users/<WindowsUser>/.codex"
RECOVERY_ROOT="/mnt/c/Users/<WindowsUser>/.codex-merge-backups/$(date +%Y%m%dT%H%M%S%z)/aux-db"

mkdir -p "$RECOVERY_ROOT"

for file in \
  "$WIN_CODEX_HOME"/logs_2.sqlite{,-wal,-shm} \
  "$WIN_CODEX_HOME"/goals_1.sqlite{,-wal,-shm} \
  "$WIN_CODEX_HOME"/memories_1.sqlite{,-wal,-shm}
do
  if [ -e "$file" ]; then
    mv "$file" "$RECOVERY_ROOT/"
  fi
done
```

그러고 나서 공유 홈을 지정해 진단을 돌린다.

```bash
CODEX_HOME="$WIN_CODEX_HOME" codex doctor
```

내 환경에서는 아래 검증을 전부 통과했다.

- WSL Codex `doctor overall OK`
- Windows 앱 번들 Codex `doctor overall OK`
- WSL TUI 시작 성공
- WSL 및 Windows 번들 app-server 초기화 성공
- rollout 35개 = thread 행 35개

---

## 5. CLI 기록은 정상인데 GUI 최근 목록에 안 보이는 문제

CLI 오류를 잡고 나니 문제가 하나 더 남았다.

```bash
CODEX_HOME=/mnt/c/Users/<WindowsUser>/.codex codex resume --all
```

여기선 합쳐 둔 대화가 다 보이는데 정작 Windows 앱 왼쪽 **최근** 목록엔 안 뜨는 거다.

왜 그런지 비교해 보니 CLI 세션이 공용 `state_5.sqlite`에는 멀쩡히 들어가 있는데 Windows 앱의 파생 카탈로그엔 빠져 있었다.

```text
공용 대화 상태:
  %USERPROFILE%\.codex\state_5.sqlite

Windows 앱 최근 목록 카탈로그:
  %USERPROFILE%\.codex\sqlite\codex-dev.db
```

당시 `codex-dev.db`의 `local_thread_catalog`에는 Windows 앱이 직접 알고 있는 최근 대화만 들어 있었다.

### 5.1 먼저 앱을 완전히 재시작

CLI에서 새 세션을 만들 때 Windows 앱이 이미 켜져 있으면 외부 프로세스가 만든 세션을 실시간으로 못 받아 올 수 있었다.

일단 아래 순서부터 시도한다.

1. Windows 앱을 시스템 트레이까지 완전히 끈다.
2. `Get-Process -Name ChatGPT` 결과가 비어 있는지 확인한다.
3. 앱을 다시 켠다.

이것만으로 목록이 갱신되면 DB까지 건드릴 필요는 없다.

### 5.2 파생 카탈로그 재색인

앱을 다시 켜도 안 보여서 마지막으로 최근 목록 카탈로그를 재색인했다.

복구 스크립트는 딱 이 순서로만 돌아가게 만들었다.

1. `state_5.sqlite`를 읽기 전용으로 연다.
2. 보관되지 않았고 내용이 있는 `cli`, `vscode` 사용자 thread만 추린다.
3. `session_index.jsonl`의 최신 이름을 표시 제목으로 쓴다.
4. `codex-dev.db`를 SQLite backup API로 먼저 백업한다.
5. 기존 local catalog 행을 `missing_candidate=1`로 표시한다.
6. 현재 thread를 `host_id='local'` 기준으로 upsert한다.
7. sync watermark와 catalog revision을 갱신한다.
8. `PRAGMA quick_check`와 활성 행 수를 확인한다.

복구를 마친 뒤 카탈로그에서 활성 스레드 10개가 잡혔고 `quick_check`도 `ok`가 나왔다.

```text
displayable_threads=10
quick_check=ok
active_count=10
```

CLI에서 만든 테스트 세션도 카탈로그에 정상적으로 들어와 있었다.

```text
source_kind=cli
display_title=연동연동
cwd=/home/<WslUser>/work
missing_candidate=0
```

:::warning
`sqlite/codex-dev.db`는 Windows 앱의 내부 파생 데이터다. 앱이 떠 있는 동안 건드리면 안 되고 `local_thread_catalog` 스키마가 여기 적힌 것과 다르면 재색인 작업을 바로 멈춰야 한다.
:::

---

## 6. 양방향 동작 확인

마지막으로 테스트 세션을 양쪽에 하나씩 만들어 봤다.

- Windows 앱 생성: `연동테스트 실행`
- WSL CLI 생성: `연동연동`

확인해 본 결과다.

| 생성 위치 | WSL CLI `resume --all` | 실행 중인 Windows 앱 최근 목록 |
| --- | --- | --- |
| Windows 앱 | 바로 표시된다 | 바로 표시된다 |
| WSL CLI | 바로 표시된다 | 실시간으로는 표시되지 않는다 |

GUI에서 만든 세션은 공용 상태 DB에 바로 기록돼서 CLI에서도 곧바로 잡혔다.

반대 방향은 CLI 세션 자체는 정상 저장되는데 이미 켜져 있는 Windows 앱의 최근 목록 카탈로그가 바로 갱신되지는 않았다. 앱 완전 재시작부터 해 보고 그래도 안 보일 때 파생 카탈로그를 백업한 뒤 재색인할 필요가 있었다.

GUI 최근 목록이 이 시점에 갱신되는 동작은 위 버전에서 직접 확인한 기준이다. 앱 버전이 바뀌면 목록 반영 시점도 다시 확인해야 한다.

---

## 7. 최종 점검 명령

### 공용 홈 확인

```bash
printenv CODEX_HOME
```

예상 출력은 이렇다.

```text
/mnt/c/Users/<WindowsUser>/.codex
```

### Codex 진단

```bash
codex doctor
```

### 전체 작업 디렉터리의 세션 확인

```bash
codex resume --all
```

`codex resume`만 치면 현재 작업 디렉터리 기준으로 목록이 걸러질 수 있다. 다른 디렉터리에서 만든 세션까지 같이 보려면 `--all`을 붙여야 한다.

### 세션 파일과 DB 행 수 비교

```bash
WIN_CODEX_HOME="/mnt/c/Users/<WindowsUser>/.codex" python3 -c '
import os
import sqlite3
from pathlib import Path

home = Path(os.environ["WIN_CODEX_HOME"])
files = list((home / "sessions").rglob("rollout-*.jsonl"))
state_path = home / "state_5.sqlite"
connection = sqlite3.connect(
    f"file:{state_path}?mode=ro",
    uri=True,
)
rows = connection.execute("SELECT COUNT(*) FROM threads").fetchone()[0]
integrity = connection.execute("PRAGMA integrity_check").fetchone()[0]

print("rollout files:", len(files))
print("thread rows:", rows)
print("integrity:", integrity)
'
```

파일 수와 행 수가 같다고 모든 메타데이터가 완벽하다고 장담할 수는 없다. 그래도 빠진 세션이 있는지 빠르게 훑는 1차 검사로는 쓸 만하다.

---

## 운영하면서 지킬 규칙

이번 작업 이후에는 이 원칙을 지키기로 했다.

1. Windows 앱과 WSL CLI는 같은 `CODEX_HOME`을 쓴다.
2. Codex 앱이나 CLI를 업데이트한 뒤에는 `codex doctor`부터 돌린다.
3. DB 오류가 떠도 `sessions/`와 `state_5.sqlite`부터 지우지 않는다.
4. SQLite 본체만 복사하지 말고 `-wal`, `-shm`과 실행 중인 프로세스를 같이 확인한다.
5. 복구 전에는 전체 `.codex`와 SQLite 일관 백업을 둘 다 남긴다.
6. CLI 세션이 GUI에 바로 안 보이면 Windows 앱 완전 재시작부터 해 본다.
7. 내부 DB 재색인은 마지막 수단으로만 쓴다.

참고로 Windows 쪽 Codex 홈에는 인증 정보도 같이 들어갈 수 있다. 공용 PC나 보호되지 않은 Windows 계정에서는 이 방식을 쓰지 않는 편이 좋다.

---

## 마무리

결국 최종 구성 자체는 단순하다.

```bash
export CODEX_HOME=/mnt/c/Users/<WindowsUser>/.codex
```

여기에 Windows 앱의 Agent를 WSL로 바꿔 주면 된다.

근데 양쪽에 기존 기록이 이미 쌓여 있다면 디렉터리만 덮어써서 끝날 일이 아니다. 세션 JSONL, 상태 DB, 보조 DB의 migration 이력, Windows 앱의 최근 목록 카탈로그를 각각 다른 계층으로 나눠서 봐야 했다.

대화 원본과 파생 상태를 따로 나눠 본 게 핵심이었다.

- 대화 원본: `sessions/rollout-*.jsonl`
- 공용 thread 상태: `state_5.sqlite`
- 버전 충돌이 난 보조 상태: `logs_2.sqlite`, `goals_1.sqlite`, `memories_1.sqlite`
- GUI 최근 목록 파생 카탈로그: `sqlite/codex-dev.db`

이렇게 층을 나눠 둔 덕분에 실제 대화 35개를 모두 보존한 채 CLI 시작 오류랑 GUI 최근 목록 문제를 각각 따로 풀어낼 수 있었다.

---

## 참고 자료

- [OpenAI 공식 문서: ChatGPT desktop app for Windows](https://learn.chatgpt.com/docs/windows/windows-app)
- [OpenAI 공식 문서: Share config, auth, and sessions with WSL](https://learn.chatgpt.com/docs/windows/windows-app#share-config-auth-and-sessions-with-wsl)
- [OpenAI 공식 문서: Codex environment variables](https://learn.chatgpt.com/docs/config-file/environment-variables)
- [OpenAI 공식 문서: Codex config and state locations](https://learn.chatgpt.com/docs/config-file/config-advanced#config-and-state-locations)
