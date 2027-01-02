---
title: "[SquashFS] 압축 방식 선택과 읽기 비용 측정하기"
published: 2026-11-03
description: "SquashFS의 gzip·XZ·LZ4·Zstd 압축을 같은 입력으로 돌려 이미지 크기와 읽기·해제 비용을 따로 재 본다. 캐시 조건과 커널 설정, Yocto IMAGE_FSTYPES까지 같이 확인하는 실습 기록이다."
image: "./squashfs-compression-cover.jpg"
tags: [SquashFS, Embedded Linux, Performance, RootFS, Yocto]
category: "BSP & Build"
categoryPath:
  - "Embedded System"
  - "BSP & Build"
draft: false
lang: "ko"
---

rootfs 이미지가 작아졌다고 부팅까지 빨라지는 건 아니다. 압축률을 높여 저장장치에서 읽는 바이트가 줄어도 정작 압축을 푸는 CPU 비용이 커질 수 있다. 반대로 압축을 가볍게 잡으면 읽어야 할 데이터가 늘어날 수 있다.

그래서 SquashFS 압축 방식을 고를 때는 이미지 크기와 실제 읽기 비용을 따로 떼어 놓고 봐야 한다. 입력 파일, 블록 크기, 실행 조건을 똑같이 맞춰 둬야 결과가 바뀌었을 때 뭐가 원인인지 잡힌다.

Linux의 `mksquashfs`와 `unsquashfs`로 재현 가능한 시험 이미지를 직접 만들어 비교해 봤다. 실습 환경은 WSL2 기준 squashfs-tools 4.6.1, Python 3.11, GNU time이다. 다만 커널 마운트와 실제 장비의 부팅 시간은 따로 재 봐야 한다.

## SquashFS와 압축 알고리즘 이름을 구분한다

SquashFS는 압축된 읽기 전용 파일시스템이고 gzip·XZ·LZ4·Zstd는 그 안의 데이터를 압축하는 알고리즘이다. 파일 이름의 확장자만 바꾼다고 알고리즘까지 달라지지는 않는다. ([Linux SquashFS 문서](https://docs.kernel.org/filesystems/squashfs.html))

`mksquashfs`에서는 `-comp` 옵션으로 알고리즘을 고른다. 이 실습에 쓴 도구의 기본값은 gzip이다. 그래서 XZ를 지정하던 명령에서 옵션을 뺀다고 무압축 이미지가 나오지는 않는다. 우선 설치된 도구가 지원하는 알고리즘과 기본값부터 확인해 둔다.

```bash
mksquashfs -version
unsquashfs -version
mksquashfs -help
```

Yocto 출력 형식 이름도 마찬가지다. OpenEmbedded 메타데이터를 확인해 보면 `squashfs-xz`가 XZ, `squashfs-lz4`가 LZ4, 그리고 Zstd는 **`squashfs-zst`**를 가리킨다. 짐작으로 `squashfs-zstd`를 적어 넣기 전에 사용 중인 브랜치의 [image_types.bbclass](https://github.com/openembedded/openembedded-core/blob/master/meta/classes-recipe/image_types.bbclass) 정의부터 열어 보는 게 낫다.

## 같은 조건에서 비교할 항목을 정한다

| 항목 | 고정하거나 기록할 값 |
| --- | --- |
| 입력 파일 | 파일 목록·내용·권한·확장 속성 |
| 도구 | mksquashfs·unsquashfs 버전과 빌드 옵션 |
| 압축 설정 | 알고리즘·레벨·블록 크기·작업 스레드 수 |
| 출력 크기 | 이미지 파일의 실제 바이트 수 |
| 읽기 작업 | 같은 파일을 같은 순서로 읽는 명령 |
| 시간·자원 | 경과 시간·사용자/시스템 CPU 시간·최대 RSS |
| 캐시 | 첫 접근인지 반복 접근인지와 실행 순서 |

압축 레벨에 따른 작업량은 알고리즘마다 다르다. 일단 각 알고리즘의 기본 압축 설정으로 비교하고 레벨 조정 실험은 따로 뺀다. 이번 실습에서는 블록 크기를 128 KiB, 작업 프로세서 수를 1로 고정했다. ([mksquashfs 사용법](https://github.com/plougher/squashfs-tools/blob/master/Documentation/4.7.5/USAGE-MKSQUASHFS.md))

## 반복 데이터와 압축하기 어려운 데이터를 함께 준비한다

운영 rootfs를 바로 들고 오기 전에 합성 파일 세 개로 먼저 시험 입력을 만든다. 반복 문자열만 채우면 실제 이미지보다 압축이 지나치게 잘 되는 시험이 된다. 반대로 난수만 넣으면 압축이 잘 먹는 코드와 설정 파일의 성격이 빠진다.

새 실습 디렉터리를 만들고 이 스크립트를 `make-corpus.py`로 저장한다. 같은 seed를 쓰고 여기서 뽑는 난수 파일은 보안용이 아닌 시험용 데이터다.

```bash
lab_dir=$(mktemp -d -t squashfs-lab.XXXXXX)
cd "$lab_dir"
printf '%s\n' "$lab_dir"
```

```python title="make-corpus.py"
from pathlib import Path
import random

root = Path("source")
(root / "etc").mkdir(parents=True, exist_ok=True)
(root / "data").mkdir(exist_ok=True)
(root / "etc/demo.conf").write_text("mode=demo\ninterval=1000\n")
line = b"sensor=demo timestamp=0 state=ready value=1234\n"
size = 32 * 1024 * 1024
(root / "data/repeated.log").write_bytes((line * (size // len(line) + 1))[:size])
(root / "data/noise.bin").write_bytes(random.Random(20261103).randbytes(size))
```

```bash
python3 make-corpus.py
find source -type f -printf '%P %s bytes\n'
```

32 MiB 반복 데이터와 32 MiB 난수 데이터에 작은 설정 파일 하나를 얹은 구성이다. 실제 제품에서 비교할 때는 운영 환경의 코드·모델·미디어 파일 비율을 반영해야 한다. 혹시 Python 버전을 바꿔 가며 다시 시험한다면 seed만 믿지 말고 만들어진 입력 파일의 해시도 같이 맞춰 보는 게 좋다.

## 네 가지 이미지를 만들고 추출 결과부터 검증한다

이제 `benchmark-squashfs.sh`를 만들어 돌린다. `mksquashfs`, `unsquashfs`, GNU time, `diff`, `stat`가 깔려 있어야 하고 앞에서 만든 새 실습 디렉터리 안에서 실행하면 된다.

```bash title="benchmark-squashfs.sh"
#!/usr/bin/env bash
set -euo pipefail

mkdir -p images results
printf 'algorithm,image_bytes\n' > results/images.csv
for algorithm in gzip xz lz4 zstd; do
    mksquashfs source "images/rootfs.$algorithm.sqfs" \
        -comp "$algorithm" -b 131072 -processors 1 \
        -mkfs-time 0 -all-time 0 -all-root -noappend -no-progress \
        > "results/build-$algorithm.log"
    unsquashfs -s "images/rootfs.$algorithm.sqfs" > "results/info-$algorithm.txt"
    printf '%s,%s\n' "$algorithm" "$(stat -c %s "images/rootfs.$algorithm.sqfs")" \
        >> results/images.csv
    unsquashfs -processors 1 -no-progress -d "results/extracted-$algorithm" \
        "images/rootfs.$algorithm.sqfs" > "results/extract-$algorithm.log"
    diff -r source "results/extracted-$algorithm"
done

printf 'round,algorithm,elapsed_s,user_s,system_s,max_rss_kib\n' > results/read.csv
for round in 1 2 3; do
    for algorithm in gzip xz lz4 zstd; do
        /usr/bin/time -a -o results/read.csv \
            -f "$round,$algorithm,%e,%U,%S,%M" \
            unsquashfs -processors 1 -cat "images/rootfs.$algorithm.sqfs" \
            data/repeated.log data/noise.bin > /dev/null
    done
done
```

```bash
bash benchmark-squashfs.sh
cat results/images.csv
cat results/read.csv
```

`-noappend`를 붙여 두면 이전 이미지 뒤에 내용이 이어 붙지 않는다. 다만 기존 출력 파일을 덮어쓸 수 있으니 새 실습 디렉터리에서 돌리고 추출 디렉터리도 이전 실행 결과와 섞이지 않게 둔다.

`-mkfs-time 0`과 `-all-time 0`은 시험 이미지의 시각 정보를 고정하는 용도이고 `-all-root`는 합성 입력의 소유자를 통일하려고 넣었다. 실제 rootfs에는 서비스별 UID/GID나 file capability가 필요할 수 있어서 이 옵션 조합을 제품 이미지 생성 규칙에 그대로 덮어쓰면 안 된다.

이미지마다 `unsquashfs -s` 출력으로 알고리즘과 블록 크기를 남겨 두고 추출한 파일은 원본과 `diff -r`로 맞춰 본다. 물론 `diff -r`은 파일 내용과 디렉터리 구성만 확인하는 단계라 UID/GID·권한·xattr는 각각 따로 확인해야 한다. ([unsquashfs 사용법](https://github.com/plougher/squashfs-tools/blob/master/Documentation/4.7.5/USAGE-UNSQUASHFS.md))

같은 합성 입력에 위 스크립트를 로컬에서 돌려 얻은 이미지 크기다. 파일시스템 메타데이터까지 포함된 출력 파일 크기다.

| 알고리즘 | 이미지 크기(바이트) |
| --- | ---: |
| gzip | 33,673,216 |
| XZ | 33,607,680 |
| LZ4 | 33,701,888 |
| Zstd | 33,574,912 |

이 입력에서는 Zstd 이미지가 제일 작게 나왔다. 그렇다고 실제 rootfs에서도 똑같은 순서가 나온다고 볼 수는 없다. 입력 절반이 애초에 압축하기 어려운 난수인 데다 도구 버전·옵션·파일 메타데이터가 바뀌면 크기도 달라질 수 있다.

## 경과 시간과 CPU 시간을 따로 읽는다

CSV에 찍히는 시간값은 초 단위이고 Linux GNU time의 최대 RSS 값은 KiB 단위로 기록된다. ([GNU time 출력 형식](https://www.gnu.org/software/time/manual/time.html))

| 열 | 읽는 기준 |
| --- | --- |
| `elapsed_s` | 프로세스 실행부터 종료까지의 경과 시간 |
| `user_s` | 사용자 공간에서 사용한 CPU 시간 |
| `system_s` | 커널 공간에서 사용한 CPU 시간 |
| `max_rss_kib` | 그 명령 프로세스의 최대 상주 메모리 크기 |

경과 시간에는 읽기와 압축 해제뿐 아니라 프로세스 시작·종료, 실행 대기까지 다 들어간다. CPU 시간만으로는 저장장치 대기 시간을 설명할 수 없다. 앞선 [HTTPS 지연과 서버 CPU 측정 글](/posts/system-engineering/server-infra/https-tls-cost-measurement/)처럼 벽시계 시간과 CPU 시간을 나눠 봐야 한다.

파일이 작거나 호스트가 빠르면 측정값이 출력 정밀도보다 작아 `0.00`이 나올 수도 있다. 이럴 땐 입력이나 반복 작업량을 늘려 봐야 한다. 그래도 차이가 계속 작다면 그 환경에서는 억지로 순위를 매기지 않는 편이 낫다.

게다가 이 명령은 파일 두 개를 끝까지 읽고 결과를 `/dev/null`로 버리는 작업일 뿐이다. 커널 SquashFS의 랜덤 접근과 앱 실행 시간은 별도로 재야 한다. 전체 추출 직후 같은 이미지를 반복해서 읽으니 호스트 캐시에 데이터가 남아 있는 조건도 섞여 들어간다.

## 반복 읽기 결과를 부팅 성능으로 바꾸지 않는다

여기까지는 어디까지나 사용자 공간 도구로 비교 절차를 시험해 본 수준이다. 실제 장비에 올릴 압축 방식을 고르려면 타깃 작업 기준으로 따로 재 봐야 한다.

- 같은 저장장치와 클럭·부하 조건에서 비교한다.
- 첫 접근과 반복 접근을 가르고 캐시 상태가 다른 표본은 섞지 않는다.
- 알고리즘 실행 순서를 번갈아 바꿔 순서에 따른 영향이 없는지 본다.
- 실제 앱이 읽는 파일 목록과 접근 패턴으로 시험한다.
- 여러 번 재부팅하며 부팅 단계별 시간과 앱 준비 완료 시각을 기록해 둔다.

전역 캐시를 억지로 비우면 다른 작업에도 영향이 간다. 공유 개발 PC에서 캐시 비우기 명령을 반복하느니 별도 시험 장비에서 정해진 재부팅 절차를 밟아 첫 접근 조건을 맞추는 편이 낫다.

부팅 완료 기준도 먼저 잡아야 한다. 커널이 rootfs를 마운트한 시각, 로그인할 수 있는 시각, 앱이 요청을 받을 수 있는 시각은 전부 다르다. 앱의 준비 완료를 systemd에 알리는 쪽은 [서비스 시작 순서·준비 완료·watchdog 구분하기](/posts/system-engineering/server-infra/systemd-ordering-readiness-watchdog/) 글에 따로 적어 뒀다.

## Yocto 출력 형식과 커널 지원을 함께 확인한다

쓰고 있는 브랜치에서 해당 형식을 지원한다면 이미지 설정에 이렇게 여러 SquashFS 결과물을 한꺼번에 걸어 둘 수 있다.

```text
IMAGE_FSTYPES += "squashfs-xz squashfs-lz4 squashfs-zst"
```

설정이 실제 빌드에 반영됐는지도 같이 확인해 본다. `demo-image` 자리는 실제 이미지 레시피 이름으로 바꿔 넣으면 된다.

```bash
bitbake -e demo-image | grep '^IMAGE_FSTYPES='
```

참고로 이 실습에서는 위 Yocto 이미지 빌드를 직접 돌리지는 않았다. 사용 중인 BSP의 이미지 클래스나 추가 압축 옵션, 펌웨어 패키징 단계가 출력 형식을 바꿀 수 있으니 해당 브랜치의 `image_types.bbclass`와 최종 빌드 로그를 직접 확인해야 한다.

호스트에서 이미지를 만들어 냈어도 타깃 커널에 그 압축 해제 기능이 빠져 있으면 어차피 읽지를 못한다. 실제 커널 설정에 `CONFIG_SQUASHFS`는 물론 쓰는 알고리즘에 맞는 `CONFIG_SQUASHFS_XZ`, `CONFIG_SQUASHFS_LZ4`, `CONFIG_SQUASHFS_ZSTD` 등이 켜져 있는지 확인해 둬야 한다. 루트 파일시스템을 읽는 데 필요한 기능이 언제 올라오는지도 부팅 구성과 함께 확인한다. ([SquashFS 커널 설정](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/fs/squashfs/Kconfig))

파일시스템 이미지가 뽑힌 뒤에도 업데이트 도구가 요구하는 헤더·서명·파티션 용량을 따로 점검해야 한다. 일반 `.sqfs` 파일을 장비의 펌웨어 업데이트 파일로 바로 보지는 않는다. 커널·DTB·모듈과 부트로더 선택을 맞춰 보는 쪽은 [Yocto 커널 교체 시 확인할 빌드·배포 구성](/posts/embedded-system/bsp-build-system/yocto-kernel-build-deploy/) 글로 이어진다.

## 확인한 범위

같은 합성 입력으로 네 가지 이미지를 만들고 추출 결과가 원본과 일치하는지 확인했다. 이어서 같은 파일 두 개를 읽는 명령을 알고리즘마다 세 번씩 돌려 CSV 기록까지 점검했다.

다만 이 결과만 들고 특정 보드에서 XZ·LZ4·Zstd 중 뭐가 제일 빠르다고 단정할 수는 없다. 최종 선택을 하려면 실제 rootfs의 파일 구성, 저장장치, CPU, 커널 압축 해제 경로, 앱의 접근 패턴이 다 들어와야 한다. 작은 이미지가 급한지 첫 응답 속도가 급한지부터 정하고 그 작업 자체를 재 보는 게 맞다.

## 함께 읽기

- [Yocto rootfs 수정사항을 레시피로 관리하기](/posts/embedded-system/bsp-build-system/yocto-rootfs-recipes/)
- [Yocto 커널 교체 시 확인할 빌드·배포 구성](/posts/embedded-system/bsp-build-system/yocto-kernel-build-deploy/)
- [Linux SquashFS 문서](https://docs.kernel.org/filesystems/squashfs.html)
