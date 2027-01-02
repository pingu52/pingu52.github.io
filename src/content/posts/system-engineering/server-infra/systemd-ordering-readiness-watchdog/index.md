---
title: "[systemd] 서비스 시작 순서·준비 완료·watchdog 구분하기"
published: 2026-11-03
description: "systemd에서 After·Requires는 시작 순서와 의존성을, Type=notify는 준비 완료 시점을, WatchdogSec는 동작 중 멈춤을 맡는다. Python 예제로 READY와 watchdog 알림을 보내며 상태 전환과 재시작 기록을 확인한다."
image: "./systemd-readiness-cover.jpg"
tags: [systemd, Linux, Watchdog, Embedded Linux, Python]
category: "Server & Infra"
categoryPath:
  - "System Engineering"
  - "Server & Infra"
draft: false
lang: "ko"
---

부팅 스크립트를 systemd 서비스로 옮기고 `After=`까지 챙겨 넣었는데도 앱이 너무 일찍 뜨는 경우가 있다. 반대로 프로세스는 멀쩡히 살아 있는데 요청에는 먹통이 되기도 한다. 겉으로 보기엔 다 서비스 문제 같지만 막상 뜯어보면 봐야 할 설정이 서로 다르다.

시작 순서랑 초기화 완료, 그리고 동작 중 진행 상태는 아예 따로 나눠서 봐야 한다. `After=`로 순서만 잡아 둔다고 앱 내부 초기화가 끝났는지까지 systemd가 알 수는 없다. `Restart=on-failure`를 걸어 놔도 죽지 않고 그냥 멈춰 버린 프로세스를 그것만으로 잡아내지 못한다.

여기서 다룰 예제는 systemd 255, Python 3.11이 깔린 WSL2 사용자 서비스 관리자에서 직접 확인한 내용이다. 실제 보드의 장치 초기화나 하드웨어 watchdog은 보드 쪽에서 따로 시험해야 한다. 서비스를 rootfs에 넣는 레시피 쪽은 [Yocto rootfs 수정사항을 레시피로 관리하기](/posts/embedded-system/bsp-build-system/yocto-rootfs-recipes/)에 정리해 뒀다.

## 먼저 어떤 상태를 기다리는지 정한다

| 필요한 동작 | 확인할 설정·동작 |
| --- | --- |
| 두 unit의 시작 순서 정하기 | `After=`·`Before=` |
| 다른 unit도 같이 시작하도록 요청하기 | `Wants=`·`Requires=` |
| 앱이 요청을 받을 준비가 될 때까지 기다리기 | `Type=notify`와 `READY=1` |
| 앱이 동작 중 진행 상태를 계속 알리기 | `WatchdogSec=`와 `WATCHDOG=1` |
| 실패한 서비스를 다시 띄우기 | `Restart=`·`RestartSec=` |
| 시작 자체가 끝나지 않는 상황 제한하기 | `TimeoutStartSec=` |

예를 들어 카메라 앱이 센서 설정을 끝내야 요청에 답할 수 있다면 프로세스가 막 뜬 시점과 서비스 준비가 끝난 시점은 다르다. systemd가 이 차이를 알 수 있게 맞춰 줘야 한다.

## After는 순서를 정하고 Requires는 의존성을 만든다

아래 설정은 `demo-setup.service`와 앱 서비스가 둘 다 시작될 때 순서만 정한다.

```ini
[Unit]
After=demo-setup.service
```

이 한 줄만으로는 `demo-setup.service`를 같이 띄워 달라고 요청하지 않는다. 준비 작업도 함께 돌려야 하고 그 시작이 실패했을 때 현재 서비스에도 반영되게 하려면 의존성과 순서를 같이 적어야 한다.

```ini
[Unit]
Requires=demo-setup.service
After=demo-setup.service
```

`Requires=`만 넣으면 두 unit이 병렬로 뜰 수 있다. 반대로 `After=`만 쓰면 상대 unit이 아예 시작 대상에 안 들어올 수도 있다. 요구 의존성과 순서는 별개 설정이다. [systemd.unit 의존성과 순서](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html#Before=)

보조 서비스 없이도 앱이 돌아갈 수 있다면 `Wants=`를 쓰는 쪽도 따져 볼 수 있다. 근데 어떤 unit을 요구하는지만 정해 두는 걸론 부족하다. 그 unit이 언제 시작을 끝낸 걸로 보는지까지 같이 확인해야 한다.

## Type에 따라 시작 완료 시점이 달라진다

| Type | 시작 완료 판단의 기준 | 앱의 초기화 완료도 알 수 있는가 |
| --- | --- | --- |
| `simple` | 서비스 프로세스를 생성한 시점 | 따로 알 수 없다 |
| `exec` | 서비스 실행 파일의 `execve()`가 성공한 시점 | 따로 알 수 없다 |
| `oneshot` | 시작 명령이 성공적으로 끝난 시점 | 그 명령이 처리한 작업까지 |
| `notify` | 서비스가 `READY=1`을 알린 시점 | 앱이 그 알림을 보낸 기준까지 |

`Type=exec`는 실행 파일을 못 찾거나 실행할 수 없는 문제를 시작 실패로 잡아내는 데 도움이 된다. 그렇다고 실행이 성공했다고 해서 소켓 바인딩이나 설정 로드, 장치 초기화까지 끝났다는 뜻은 아니다. [systemd.service의 Type](https://www.freedesktop.org/software/systemd/man/255/systemd.service.html#Type=)

`Type=notify`를 쓰면 앱이 직접 준비를 끝낸 뒤에 알림을 보낼 수 있다. 그러면 이 서비스 뒤로 순서를 걸어 둔 unit도 그 완료 신호를 기다린다. 반대로 알림을 너무 성급하게 보내면 기다리던 쪽도 일찍 움직인다. `READY=1`을 보내기 전에 정말 준비가 끝났는지 판단할 책임은 앱 쪽에 있다.

`After=network-online.target`도 같은 눈으로 봐야 한다. 로컬 네트워크가 올라온 것과 원격 서버가 실제로 응답하는 건 별개다. 원격 API가 꼭 필요한 앱이라면 연결 실패 처리와 재시도 정책도 앱 안에 넣어 둬야 한다. [네트워크 준비 상태의 의미](https://systemd.io/NETWORK_ONLINE/)

## 준비 완료와 heartbeat를 보내는 작은 앱

실습하려면 먼저 사용자 서비스 관리자가 떠 있어야 한다.

```bash
systemctl --version
systemctl --user is-system-running

mkdir -p systemd-readiness-lab
cd systemd-readiness-lab
```

아래 코드를 `worker.py`로 저장한다. Python 표준 라이브러리만 썼다. 처음 2초 동안은 초기화 작업을 흉내 내고 그 뒤엔 루프가 돌 때마다 watchdog 알림을 보낸다.

```python title="worker.py"
import os
import socket
import time
from pathlib import Path


def notify(message):
    address = os.environ["NOTIFY_SOCKET"]
    if address.startswith("@"):
        address = "\0" + address[1:]
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as channel:
        channel.connect(address)
        channel.sendall(message.encode())


watchdog_pid = int(os.environ.get("WATCHDOG_PID", os.getpid()))
if watchdog_pid != os.getpid():
    raise RuntimeError("watchdog belongs to another process")

interval = int(os.environ["WATCHDOG_USEC"]) / 2_000_000
if interval <= 0:
    raise RuntimeError("watchdog interval must be positive")

# Simulate initialization; replace this with real readiness checks.
time.sleep(2)
notify("READY=1\nSTATUS=ready")

while True:
    if Path("stall").exists():
        time.sleep(60)
        continue
    # This loop stands in for application work and reports its progress.
    time.sleep(min(interval, 1))
    notify("WATCHDOG=1")
```

`NOTIFY_SOCKET`은 서비스 관리자가 넘겨주는 Unix 소켓 주소다. `@`로 시작하면 추상 소켓 주소로 바꿔서 붙는다. `WATCHDOG_USEC`은 마이크로초 단위라 위 코드에서는 절반 값을 초로 환산했다. 예제에서는 알림 간격을 최대 1초로 제한해 뒀다. [알림 프로토콜](https://www.freedesktop.org/software/systemd/man/latest/sd_notify.html), [watchdog 환경 변수](https://www.freedesktop.org/software/systemd/man/latest/sd_watchdog_enabled.html)

이 프로그램은 systemd가 넘겨주는 알림 소켓과 watchdog 환경 변수를 받아야 동작하므로 systemd 서비스로 실행한다. C/C++ 데몬을 만든다면 소켓을 직접 구현하기보다 `sd_notify()`와 `sd_watchdog_enabled()` 같은 libsystemd API를 쓰는 편이 낫다.

## 임시 사용자 서비스로 실행한다

먼저 실습에 쓸 unit 이름이 기존 서비스와 겹치지 않는지부터 본다. 이미 쓰고 있는 이름이라면 다른 이름으로 정해서 뒤 명령에도 똑같이 맞춰 넣으면 된다.

```bash
systemctl --user show blog-readiness-demo.service -p LoadState
```

`LoadState=not-found`가 나오면 아래 명령으로 띄운다. `sudo`도 시스템 서비스 등록도 따로 필요 없다.

```bash
systemd-run --user --no-block --collect \
  --unit=blog-readiness-demo.service \
  --property=Type=notify --property=NotifyAccess=main \
  --property=WatchdogSec=4s --property=TimeoutStartSec=15s \
  --property=Restart=on-failure --property=RestartSec=1s \
  --property=LimitCORE=0 --property=WorkingDirectory="$PWD" \
  /usr/bin/python3 "$PWD/worker.py"
```

`--no-block`을 주면 시작 작업이 끝날 때까지 명령이 붙잡혀 있지 않고 바로 돌아온다. 덕분에 초기화 중인 상태도 중간에 찍어 볼 수 있다. 서비스 준비가 끝났는지는 unit 상태로 확인하면 되고 `--collect`를 붙여 두면 종료 뒤 쓸모없어진 임시 unit을 알아서 치워 준다. [systemd-run](https://www.freedesktop.org/software/systemd/man/255/systemd-run.html)

```bash
systemctl --user show blog-readiness-demo.service \
  -p ActiveState -p SubState -p MainPID -p NRestarts -p WatchdogUSec

journalctl --user -u blog-readiness-demo.service -b -n 30 --no-pager
```

초기화 중일 땐 `activating` 상태에 머물다가 `READY=1`을 받고 나면 `active`로 넘어간다. 초기화가 안 끝나면 `TimeoutStartSec=15s`에서 시작을 끊어 준다. 서비스 watchdog은 시작 완료 이후의 진행 상태를 감시한다.

## 멈춘 앱이 다시 시작되는지 확인한다

정상 루프가 잠깐 돌도록 둔 뒤 `MainPID`와 `NRestarts` 값을 적어 둔다. 그런 다음 실습 디렉터리에 `stall` 파일을 하나 만든다.

```bash
touch stall

systemctl --user show blog-readiness-demo.service \
  -p ActiveState -p SubState -p MainPID -p NRestarts -p Result

journalctl --user -u blog-readiness-demo.service -b -n 40 --no-pager
```

`stall` 파일을 본 루프는 60초 동안 잠들어 버리면서 heartbeat를 안 보낸다. 마지막 알림 뒤 watchdog 제한 시간을 넘기면 서비스 관리자가 실패로 처리하고 `Restart=on-failure` 설정에 따라 다시 띄운다. 참고로 이 예제에서는 실습 중 core dump가 쌓이지 않도록 `LimitCORE=0`으로 막아 뒀다.

로그에 watchdog 실패가 남는지, `NRestarts`가 올라갔는지, 새 프로세스의 `MainPID`가 이전과 달라졌는지를 같이 봐야 한다. 재시작 뒤에 `Result`가 바뀔 수 있으니 상태값 한 번만 읽고 원인을 단정하지 않는다.

`stall` 파일이 그대로 남아 있으면 새로 뜬 프로세스도 똑같이 멈춘다. 재시작이 되는 걸 봤다면 파일을 지워서 정상 루프로 돌아오게 하고 실습을 끝낼 때 서비스를 중지한다.

```bash
rm -f stall
systemctl --user stop blog-readiness-demo.service
```

실제 데몬에 붙일 때는 `StartLimitIntervalSec=`와 `StartLimitBurst=`도 같이 따져 봐야 한다. 실패 원인이 남아 있는데 재시작만 반복하면 로그랑 자원만 계속 소모된다. 시작 제한에 걸렸을 때는 원인을 먼저 해결한 뒤 `systemctl reset-failed`로 상태를 정리할 수 있다. [시작 횟수 제한](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html#StartLimitIntervalSec=)

## heartbeat는 감시할 작업의 진행 상태를 반영해야 한다

별도 스레드가 일정 간격으로 알림만 꼬박꼬박 보내는 구조라면 실제 처리 루프가 굳어 버려도 watchdog은 정상으로 볼 수 있다. 뭘 실패로 볼지는 결국 앱 쪽에서 정해야 한다.

예를 들어 프레임 처리 파이프라인을 감시한다면 최근 작업이 끝난 시각이나 각 단계의 진행 상태를 확인한 뒤 heartbeat를 보내는 식으로 짤 수 있다. 원래 입력이 안 들어오는 상태랑 처리가 교착된 상태도 구분해야 한다. 프레임이 잠시 안 들어왔다고 서비스를 계속 재시작해 버리면 멀쩡한 대기 상태까지 실패로 몰게 된다.

이번 시험에서는 서비스의 `WatchdogSec=`로 프로세스가 알림을 보내는지 확인했다. 시스템 전체가 멈추는 상황에 대비하는 하드웨어 watchdog은 `/dev/watchdog`와 `RuntimeWatchdogSec=`으로 따로 설정한다. [시스템 watchdog 설정](https://www.freedesktop.org/software/systemd/man/255/systemd-system.conf.html#RuntimeWatchdogSec=)

## 확인한 범위

로컬 사용자 서비스에서 준비 알림 전후의 상태 전환과 정상 heartbeat 유지, heartbeat가 끊긴 뒤 재시작, 새 PID와 로그, 멈춤 조건을 없앤 뒤 복구까지 확인했다. 시험을 마친 뒤 앱은 중지해 뒀다.

실제 제품에 적용할 때는 예제에 넣은 고정 대기 시간을 그대로 옮기지 않는다. 장치랑 앱의 준비 조건을 직접 검사하고 처리 지연이 정상일 때 어느 범위인지 잰 다음 timeout과 watchdog 시간을 잡아야 한다. unit 설정을 아무리 맞게 써 놔도 이 기준이 어긋나면 너무 일찍 뜨거나 쓸데없이 재시작하는 문제가 남는다.

## 함께 읽기

- [Yocto rootfs 수정사항을 레시피로 관리하기](/posts/embedded-system/bsp-build-system/yocto-rootfs-recipes/)
- [HTTPS의 지연과 서버 CPU 사용량 측정하기](/posts/system-engineering/server-infra/https-tls-cost-measurement/)
- [systemd.service 공식 문서](https://www.freedesktop.org/software/systemd/man/255/systemd.service.html)
