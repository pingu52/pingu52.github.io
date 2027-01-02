---
title: "[TLS] HTTPS의 지연과 서버 CPU 사용량 측정하기"
published: 2026-10-25
description: "HTTPS 성능을 제대로 비교하려면 TLS 핸드셰이크, 데이터 전송, 서버 CPU 시간을 따로 떼어 봐야 한다. curl 누적 시간값으로 구간별 지연을 계산하고 새 연결과 재사용 연결을 가르는 방법, 같은 부하 조건에서 Linux 서버 CPU 시간을 재는 절차까지 다룬다."
image: "./https-tls-cost-cover.jpg"
tags: [TLS, HTTPS, OpenSSL, Performance, Linux]
category: "Server & Infra"
categoryPath:
  - "System Engineering"
  - "Server & Infra"
draft: false
lang: "ko"
---

HTTPS를 켜고 나서 응답이 느려지면 바로 드는 의문이 있다. 암호화 연산 자체가 무거운 걸까, 아니면 연결을 새로 맺는 데 시간이 걸리는 걸까? CPU 사용률만 뚫어져라 쳐다봐서는 둘이 안 갈린다. 응답이 한참 늦어도 정작 서버 CPU는 놀고 있을 수 있다.

HTTPS 성능을 제대로 비교하려면 요청 지연, 전송량, 서버 CPU 시간을 한 세트로 묶어 재야 한다. 우선 새 연결에서 걸리는 TLS 핸드셰이크 시간과 연결을 유지한 상태의 전송 시간을 갈라 본다. 그다음 같은 요청을 받아 내는 동안 서버가 CPU를 실제로 얼마나 태웠는지 확인한다.

curl과 OpenSSL로 측정 조건을 딱 고정해 두고 Linux 프로세스 CPU 시간까지 읽는 흐름을 잡아 봤다. 예제 명령은 로컬 HTTP·HTTPS 시험 서버에서 돌려 확인했고 임베디드 장비 성능이나 전용 암호화 엔진 동작 여부는 실제 장비에서 따로 재야 한다.

## 알고리즘 속도와 HTTPS 응답 시간을 구분한다

`openssl speed`는 암호 알고리즘 자체의 연산 속도를 재는 명령이다. 아래처럼 돌리면 AES-128-GCM을 지정한 버퍼 크기로 시험하고 `-elapsed` 옵션을 줘서 경과 시간 기준으로 처리량을 뽑는다. [OpenSSL speed 문서](https://docs.openssl.org/3.0/man1/openssl-speed/)

```bash
openssl speed -elapsed -seconds 1 -bytes 16384 -aead -evp aes-128-gcm
```

근데 이 숫자만 보고 HTTPS 요청이 몇 ms 걸린다고 단정할 수는 없다. 실제 요청에는 TCP 연결, 인증서 검증, TLS 협상, HTTP 처리, 데이터 전송이 다 얹힌다. 서버가 암호화 말고 다른 일로 바빠질 수도 있다.

| 확인할 것 | 측정 조건 | 결과를 읽는 기준 |
| --- | --- | --- |
| 새 연결의 지연 | 요청마다 새 TCP·TLS 연결 | 연결과 핸드셰이크 구간 |
| 연결 유지 후 전송 | 같은 연결로 같은 본문 요청 | 성공한 바이트 수와 전송 시간 |
| 서버 CPU 비용 | 같은 요청률·본문·측정 시간 | CPU 시간, 성공 건수, 바이트 수 |
| 알고리즘 연산 성능 | 라이브러리·알고리즘·버퍼 고정 | `openssl speed` 처리량 |

처음엔 무조건 단일 연결부터 재는 편이 낫다. 동시 연결 수까지 같이 흔들어 놓으면 암호화 비용이랑 서버 스케줄링·대기열 영향이 한꺼번에 뒤섞인다.

## 같은 본문을 주는 시험 서버를 준비한다

뒤에 나오는 명령들은 직접 띄워 둔 시험 서버가 이런 조건을 맞췄다는 전제다.

- HTTP는 `127.0.0.1:8080`, HTTPS는 `127.0.0.1:8443`에서 똑같은 `payload.bin`을 내려 준다.
- 본문 크기는 정확히 1 MiB(1,048,576바이트)이며 두 응답의 SHA-256 해시가 일치한다.
- HTTPS 인증서의 SAN에 `bench.test`가 들어 있고 이를 신뢰할 인증서 파일은 `lab-ca.pem`이다.
- HTTP/1.1과 TLS 1.3을 지원한다. 연결 재사용 시험에는 HTTP keep-alive도 켜져 있어야 한다.

`bench.test`는 예시로 붙인 이름이라 실제 시험할 때는 준비한 서버의 호스트 이름·주소·포트·신뢰 인증서로 바꿔 넣으면 된다. 여기서 쓴 환경은 curl 8.5.0(OpenSSL 백엔드), OpenSSL 3.0.13, Python 3.11이다.

귀찮다고 `-k`로 인증서 검증을 꺼 버리면 아예 시험 조건이 달라진다. `--cacert`로 시험용 신뢰 인증서를 넘기고 `--resolve`로 접속 주소는 고정한 채 URL의 호스트 이름이 인증서 검증과 SNI에 그대로 쓰이게 맞춘다. [curl 인증서 검증](https://curl.se/docs/sslcerts.html), [curl 명령 옵션](https://curl.se/docs/manpage.html)

본 측정 들어가기 전에 실제 응답 본문부터 한 번씩 저장해서 비교해 본다.

```bash
curl --noproxy '*' --fail --silent --show-error \
  --resolve bench.test:8080:127.0.0.1 \
  --output http-body.bin http://bench.test:8080/payload.bin

curl --noproxy '*' --fail --silent --show-error --cacert lab-ca.pem \
  --resolve bench.test:8443:127.0.0.1 \
  --output https-body.bin https://bench.test:8443/payload.bin

wc -c http-body.bin https-body.bin
sha256sum http-body.bin https-body.bin
```

상태 코드만 같다고 안심하면 안 된다. 로그인 페이지나 오류 안내문이 내려왔을 수도 있다. 본문까지 똑같아야 비교를 시작할 수 있다. 프록시를 타지 않게 `--noproxy '*'`를 걸었고 리다이렉트 자동 추적이나 재시도도 쓰지 않았다.

## curl의 시간값은 시작점부터 누적된다

curl이 찍어 주는 `time_connect`와 `time_appconnect`는 구간 길이가 아니라 요청 시작부터 각 단계가 끝난 시점까지의 누적 시간이다. 둘을 그냥 더해 버리면 TCP 연결 시간을 두 번 세는 꼴이 된다. [libcurl 핸드셰이크 시간 정의](https://curl.se/libcurl/c/CURLINFO_APPCONNECT_TIME.html)

```text
요청 시작 ── 이름 확인 ── TCP 연결 ── TLS 협상 ── 첫 응답 바이트 ── 완료
                      time_connect
                                  time_appconnect
                                                  time_starttransfer
                                                                  time_total
```

직접 연결한 단일 HTTPS 요청이라면 이렇게 차이를 뽑아 구간별 시간을 볼 수 있다.

```text
TLS 연결 구간(ms)       = (time_appconnect - time_connect) × 1000
TLS 완료 후 첫 응답(ms) = (time_starttransfer - time_appconnect) × 1000
첫 바이트 이후(ms)     = (time_total - time_starttransfer) × 1000
```

첫 번째 값은 네트워크 왕복, 인증서 처리, 암호 연산에 든 시간을 통째로 합친 값이다. 두 번째 값에는 요청 전송·서버 처리·네트워크 대기가 들어 있고 마지막 값에는 남은 응답 수신과 클라이언트 처리가 섞여 있다.

다만 이 계산은 **새로 맺은 HTTPS 연결**에만 먹힌다. HTTP에는 TLS 구간 자체가 없고 재사용 연결은 새 핸드셰이크를 안 탄다. 중간에 프록시나 리다이렉트가 끼어 있는 요청도 별도로 떼어 봐야 한다.

## 새 연결을 반복해 지연 분포를 남긴다

우선 `sample-batch.sh`를 하나 만든다. 한 번 돌릴 때마다 요청 30개를 보내고 요청마다 curl 프로세스를 새로 띄워서 이전 연결이나 TLS 세션이 다음 요청으로 넘어가지 못하게 막는 구성이다.

```bash title="sample-batch.sh"
#!/usr/bin/env bash
set -euo pipefail

scheme=${1:?http 또는 https를 지정하세요}
case "$scheme" in
    http) port=8080 ;;
    https) port=8443 ;;
    *) printf 'http 또는 https만 사용할 수 있습니다.\n' >&2; exit 2 ;;
esac

for ((i = 0; i < 30; i++)); do
    curl --noproxy '*' --http1.1 --fail --silent --show-error \
        --connect-timeout 3 --max-time 15 \
        --tlsv1.3 --tls-max 1.3 --cacert lab-ca.pem \
        --resolve "bench.test:${port}:127.0.0.1" \
        --output /dev/null --write-out '%{json}\n' \
        "${scheme}://bench.test:${port}/payload.bin"
done
```

```bash
bash sample-batch.sh http > http-new.jsonl
bash sample-batch.sh https > https-new.jsonl
```

HTTP 요청에서는 TLS 관련 옵션이 어차피 적용되지 않는다. HTTPS 쪽은 TLS 버전까지 고정해 뒀다. 만약 서버가 다른 버전만 지원한다면 양쪽 지원 범위를 먼저 확인하고 시험 조건을 맞추면 된다.

중간에 요청이 하나라도 실패하면 스크립트가 바로 멈춘다. 도중에 끊긴 반쪽짜리 파일을 정상적인 30회 측정으로 취급하면 안 된다. 출력되는 JSON에는 응답 코드, 다운로드 바이트, 새 연결 수, 시간값이 한 줄에 같이 찍힌다.

이제 HTTPS 표본만 따로 요약해 본다. 응답 상태나 크기가 기대한 값과 다르면 원인부터 확인하게 바로 중단하도록 짰다.

```python title="summarize-https.py"
import json
import math
import statistics
from pathlib import Path

rows = [json.loads(line) for line in Path("https-new.jsonl").read_text().splitlines()]
if len(rows) != 30:
    raise SystemExit("성공 여부를 확인할 표본 30개가 필요합니다")

values = []
for row in rows:
    if not (
        row["exitcode"] == 0
        and row["http_code"] == 200
        and row["size_download"] == 1048576
        and row["num_connects"] == 1
        and row["ssl_verify_result"] == 0
    ):
        raise SystemExit("응답·본문 크기·연결·인증서 결과를 확인하세요")
    tcp, tls = row["time_connect"], row["time_appconnect"]
    first, total = row["time_starttransfer"], row["time_total"]
    if not 0 <= tcp <= tls <= first <= total:
        raise SystemExit("새 HTTPS 연결의 시간값인지 확인하세요")
    values.append((tls - tcp) * 1000)

ordered = sorted(values)
print(json.dumps({
    "n": len(values),
    "tls_ms_median": statistics.median(values),
    "tls_ms_p90": ordered[math.ceil(0.9 * len(values)) - 1],
    "tls_ms_max": max(values),
}, indent=2))
```

```bash
python3 summarize-https.py
```

여기서 p90은 작은 값부터 줄 세운 30개 가운데 27번째 값이다. 30개는 어디까지나 명령과 조건이 제대로 도는지 확인하는 최소 표본이라 진짜 성능 결론을 내릴 때는 표본을 넉넉히 늘리고 회차도 여러 번 돌려야 한다. 평균 하나만 덜렁 보는 것보다 중앙값·p90·최댓값을 나란히 둬야 가끔 튀는 요청까지 눈에 들어온다.

서버 워밍업 상태도 똑같이 맞춰 준다. 워밍업 요청을 따로 날려 두고 HTTP와 HTTPS 측정 순서를 번갈아 돌리는 편이 깔끔하다. 같은 호스트에서 재더라도 백그라운드 작업이나 CPU 주파수 변화에 따라 숫자가 출렁일 수 있다.

## 연결 재사용은 별도 케이스로 측정한다

요청마다 curl을 새로 띄우는 방식은 연결을 길게 물고 가는 실제 서비스와는 조건이 다르다. 같은 curl 프로세스 안에서는 내부 연결 풀이 앞서 열어 둔 연결을 그대로 재사용할 수 있다. 한 번의 curl 실행으로 같은 URL을 두 번 때려 보면 바로 확인된다. [curl 연결 재사용](https://everything.curl.dev/transfers/conn/reuse.html)

```bash
curl --noproxy '*' --http1.1 --fail --silent --show-error \
  --connect-timeout 3 --max-time 15 \
  --tlsv1.3 --tls-max 1.3 --cacert lab-ca.pem \
  --resolve bench.test:8443:127.0.0.1 \
  --write-out '%{json}\n' \
  --output /dev/null https://bench.test:8443/payload.bin \
  --output /dev/null https://bench.test:8443/payload.bin
```

`num_connects`는 해당 전송에서 새로 연 연결 수다. 첫 요청이 `1`, 두 번째가 `0`으로 찍히면 두 번째 요청에서는 새 연결을 안 맺었다는 얘기다. 서버 쪽에서 연결을 바로 닫아 버리면 두 번째도 `1`이 나올 수 있으니 실제 출력을 꼭 확인해야 한다. [libcurl 연결 수 정의](https://curl.se/libcurl/c/CURLINFO_NUM_CONNECTS.html)

한 가지 헷갈리기 쉬운 게 있다. 같은 TCP 연결을 그대로 재사용하는 것과 새 TCP 연결을 맺으면서 이전 TLS 세션을 재개하는 건 완전히 다른 시험이다. 둘을 한 표에 뭉뚱그려 놓으면 어느 조건 덕분에 비용이 줄었는지 갈라 낼 수가 없다.

## 서버 CPU 시간은 서버에서 읽는다

우선 TLS를 실제로 종료하는 프로세스가 어디인지부터 짚어야 한다. 앞단 프록시가 HTTPS를 받아서 처리하는데 뒤쪽 애플리케이션 PID만 재고 있으면 정작 TLS 처리 비용은 빠진다. 서비스 전체 비용을 비교하려면 같이 돌아가는 프로세스 범위도 똑같이 맞춰야 한다.

서버 CPU 사용량은 당연히 서버 쪽에서 직접 읽어야 한다. `/proc/<pid>/stat`에 사용자 모드와 커널 모드 CPU 시간이 tick 단위로 누적된다. 측정 전후 차이를 `SC_CLK_TCK`로 나누면 초 단위 CPU 시간이 나온다. [Linux proc_pid_stat 문서](https://man7.org/linux/man-pages/man5/proc_pid_stat.5.html)

```text
사용한 CPU 시간(s) = Δ(utime + stime) / SC_CLK_TCK
코어 하나 기준 CPU(%) = 사용한 CPU 시간 / 실제 경과 시간 × 100
```

가령 10초 동안 CPU 시간을 2초 썼다면 이 기준으로는 20%다. 코어를 여러 개 쓰는 프로세스면 100%를 넘길 수도 있다. 장비 전체 CPU를 100%로 잡는 지표랑 헷갈리지 않게 기준을 분명히 적어 둬야 한다.

아래 스크립트는 서버에서 바로 돌려 볼 수 있는 단일 프로세스용 계측 코드다. 측정 도중 PID가 재사용됐거나 프로세스가 죽으면 실패로 끝내게 해 뒀다.

```python title="cpu-window.py"
import argparse
import json
import math
import os
import sys
import time
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("pid", type=int)
parser.add_argument("seconds", type=float)
args = parser.parse_args()
if args.pid <= 0 or not math.isfinite(args.seconds) or args.seconds <= 0:
    parser.error("양수 PID와 측정 시간을 지정하세요")

def snapshot():
    raw = Path(f"/proc/{args.pid}/stat").read_text()
    fields = raw.rsplit(")", 1)[1].split()
    if fields[0] in {"Z", "X", "x"}:
        raise ValueError("대상 프로세스가 종료됐습니다")
    return int(fields[11]) + int(fields[12]), fields[19]

try:
    ticks0, started0 = snapshot()
    begin = time.monotonic()
    print("CPU 측정 시작", flush=True, file=sys.stderr)
    time.sleep(args.seconds)
    ticks1, started1 = snapshot()
    elapsed = time.monotonic() - begin
    if started0 != started1 or ticks1 < ticks0:
        raise ValueError("측정 중 프로세스가 바뀌었습니다")
    cpu_s = (ticks1 - ticks0) / os.sysconf("SC_CLK_TCK")
except (OSError, ValueError, IndexError) as error:
    raise SystemExit(f"CPU 계측 실패: {error}")

print(json.dumps({
    "elapsed_s": elapsed,
    "cpu_s": cpu_s,
    "cpu_pct_one_core": 100 * cpu_s / elapsed,
}, indent=2))
```

```bash
# SERVER_PID는 서버에서 확인한 대상 프로세스의 PID다.
python3 cpu-window.py "$SERVER_PID" 10
```

이 스크립트는 10초짜리 측정 창을 열어 둔다. 그동안 클라이언트에서 정한 요청률로 부하를 밀어 넣고 같은 구간에 찍힌 성공 건수와 바이트 수를 기록한다. 만약 앞의 30회 배치가 1초 만에 끝났는데 그걸 10초 CPU 비율에 그냥 엮어 버리면? 나머지 9초의 노는 시간까지 섞여 숫자가 뭉개진다. 짧은 배치를 잴 때는 시작·종료 시점도 딱 맞춰야 한다.

CPU tick 분해능보다 짧은 시험에서는 값이 0으로 떨어질 수도 있다. 이걸 보고 “암호화 비용 없음”이라고 넘기지 말고 측정 시간을 더 길게 잡아야 한다. 부하가 전혀 없는 상태의 유휴 CPU 시간도 같이 찍어 두는 게 좋다.

nginx처럼 worker가 여럿 떠서 요청을 나눠 받는 구조라면 master PID 하나만 재서는 서비스 전체를 못 잡는다. 이럴 땐 단일 PID 대신 서비스 전체 cgroup의 CPU 시간을 읽는 게 맞다. cgroup v2의 `cpu.stat`에 하위 cgroup 프로세스들까지 합친 `usage_usec`가 찍힌다. 전후 차이를 1,000,000으로 나누면 초 단위가 된다. [커널 cgroup v2 CPU 통계](https://docs.kernel.org/admin-guide/cgroup-v2.html#cpu-interface-files)

같은 측정 구간에서 이 항목들을 한 번에 남겨 두면 나중에 조건이 다른 시험끼리 비교하기가 훨씬 편하다.

| 항목 | 기록할 값 |
| --- | --- |
| 요청 조건 | 본문 크기·해시, 요청률, 동시 연결 수, TLS 버전 |
| 연결 조건 | 새 연결·재사용·TLS 세션 재개 구분 |
| 처리 결과 | 성공·실패 건수, 성공 응답의 총 바이트 |
| CPU | 측정 대상 PID 또는 cgroup, 경과 시간, CPU 시간 |
| 서비스 비용 | `CPU ms / 성공 요청 수`, `CPU ms / 전송 MiB` |

표에서 CPU ms는 CPU 시간(초)에 1,000을 곱한 값이고 전송 MiB는 같은 구간의 성공 응답 바이트를 1,048,576으로 나눈 값이다.

요청률을 똑같이 맞춰 놔도 성공률이 갈릴 수 있다. 본문을 덜 보내고 CPU를 적게 먹은 서버를 더 효율적이라고 착각하면 곤란하다. 게다가 이 수치는 HTTP 처리와 메모리 복사까지 다 얹힌 서비스 비용이다. HTTPS와 HTTP의 차이를 전부 순수 암호 연산 탓으로 돌릴 수도 없다.

## 성능 수치와 하드웨어 가속 증거는 따로 남긴다

전용 SoC 암호화 엔진이 진짜로 타는지 보려면 CPU 사용량만 봐서는 부족하고 실제 실행 경로까지 확인해야 한다. CPU의 암호 명령어, TLS 라이브러리 구현, 세션 재사용, 외부 장치 사용은 각각 따로 챙겨 봐야 한다.

`/proc/crypto`에 알고리즘 이름이 보인다고 해서 끝이 아니다. 그건 커널 Crypto API 쪽 등록 정보일 뿐이라 실제 HTTPS 서비스가 그 경로를 호출했는지는 별도 증거가 필요하다. [Linux Crypto API 구조](https://www.kernel.org/doc/html/latest/crypto/architecture.html)

우선 서비스가 링크한 TLS 라이브러리와 설정부터 뜯어본다. 전용 엔진을 썼다고 말하려면 그 서비스의 호출 경로와 이어지는 provider·드라이버·장치 카운터 같은 근거를 같이 남겨야 한다. 물론 추적이나 디버그 로깅을 켜면 성능 자체가 흔들릴 수 있으니 시간 측정과는 따로 돌려야 한다. 근거가 안 잡히면 가속 여부는 그냥 미확인으로 적어 둔다.

## 로컬 예제로 확인한 범위

위에 올린 예제들은 같은 본문을 내려 주는 로컬 HTTP·HTTPS 서버에서 직접 돌려 확인했다. 30개씩 새 연결 요청 보내기, JSON 시간값 계산, 연결 재사용 동작은 물론이고 인증서 검증 실패나 잘못된 HTTP 응답을 정상 표본으로 섞지 않는지도 체크했다. CPU 계측 스크립트는 유휴·부하 프로세스와 이미 종료된 PID를 대상으로 돌려 봤다.

어차피 클라이언트와 서버가 같은 호스트 loopback을 타는 시험이라 명령 동작과 계산식을 검증하는 용도다. 실제 장비 간 네트워크 성능, RTSPS 스트리밍, 전용 하드웨어 가속은 이번 확인 범위에 넣지 않았다.

결국 측정 결과를 남길 때는 연결 조건과 처리한 작업량, 그리고 대상 서버 프로세스의 CPU 사용량을 한꺼번에 적어 둬야 한다. 그 기준이 남아 있어야 다음 측정과 제대로 비교할 수 있다.

## 함께 읽기

- [ONVIF 스트림의 RTSP 세션과 RTP frame 수신 경계 확인하기](/posts/embedded-system/protocol-security/onvif-rtsp-rtp-frame-boundary/)
- [Yocto rootfs에 서비스와 설정을 레시피로 설치하기](/posts/embedded-system/bsp-build-system/yocto-rootfs-recipes/)
