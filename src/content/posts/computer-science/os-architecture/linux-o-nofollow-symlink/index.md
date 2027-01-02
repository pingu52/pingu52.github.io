---
title: "[Linux] O_NOFOLLOW는 어디까지 심볼릭 링크를 막을까?"
published: 2026-10-13
description: "작은 C 예제로 O_NOFOLLOW가 경로 마지막 요소만 막는 동작을 확인하고 openat2의 RESOLVE_NO_SYMLINKS와 O_PATH 조합의 차이를 짚어 봤다."
image: "./nofollow-cover.png"
tags: [Linux, C, FileSystem, System Call, Security]
category: "OS & Arch"
draft: false
---

Linux에서 `open()`을 호출할 때 `O_NOFOLLOW`를 붙이면 옵션 이름만 보고 경로 안에 들어 있는 심볼릭 링크를 싹 다 막아 줄 것 같다. 근데 실제로는 경로의 마지막 요소가 심볼릭 링크일 때만 열기를 막는다. 중간 디렉터리가 링크여도 그냥 따라간다. [Linux open(2), O_NOFOLLOW](https://man7.org/linux/man-pages/man2/open.2.html)

가령 `shortcut/file.txt`에서 `shortcut`이 링크라고 해도 끝의 `file.txt`가 일반 파일이면 그대로 열릴 수 있다. 헷갈리기 딱 좋은 지점이라 임시 디렉터리와 작은 C 프로그램으로 직접 돌려 봤다.

## 마지막 경로 요소는 어디인가

우선 파일 하나와 링크 두 개를 아래 구조로 만들어 둔 상태를 기준으로 잡았다.

```text
작업 디렉터리/
├── data/
│   └── plain.txt
├── file-link -> data/plain.txt
└── dir-link  -> data
```

이 경로들을 `O_RDONLY | O_NOFOLLOW`로 열면 결과가 갈린다. 표에 적은 경로는 전부 끝에 `/`를 뺀 기준이다.

| 여는 경로 | 마지막 요소 | 결과 |
| --- | --- | --- |
| `data/plain.txt` | 일반 파일 `plain.txt` | 성공 |
| `file-link` | 파일을 가리키는 링크 | 실패, `ELOOP` |
| `dir-link/plain.txt` | 일반 파일 `plain.txt` | 성공, 중간의 `dir-link`를 따라감 |
| `dir-link` | 디렉터리를 가리키는 링크 | 실패, `ELOOP` |

파일 링크냐 디렉터리 링크냐보다 그 링크가 열려는 경로에서 어느 자리에 있느냐가 중요하다. `dir-link` 자체를 열 때는 마지막 요소라서 걸리는데 `dir-link/plain.txt`에서는 중간 요소라 그대로 통과한다.

주의할 점이 하나 더 있다. 끝에 `/`가 붙으면 디렉터리로 해석하는 규칙이 따로 적용되니 위 표를 `dir-link/`에 그대로 갖다 붙이면 안 된다. [Linux path_resolution(7), Trailing slashes](https://man7.org/linux/man-pages/man7/path_resolution.7.html)

## C 프로그램으로 직접 열어보기

먼저 새 임시 디렉터리를 하나 만들어 테스트용 파일과 링크를 준비한다.

```bash
nofollow_demo_dir=$(mktemp -d)
cd "$nofollow_demo_dir"

mkdir data
printf 'example\n' > data/plain.txt
ln -s data/plain.txt file-link
ln -s data dir-link
```

같은 디렉터리에 `nofollow-demo.c`를 두고 아래 코드를 넣는다. 파일 내용을 읽거나 건드리지 않고 지정한 옵션으로 열리기만 하는지 보는 코드다.

```c
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    if (argc != 2) {
        fprintf(stderr, "usage: %s PATH\n", argv[0]);
        return 2;
    }

    int fd = open(argv[1], O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
    if (fd == -1) {
        perror("open");
        return 1;
    }

    if (close(fd) == -1) {
        perror("close");
        return 1;
    }

    puts("open succeeded");
    return 0;
}
```

컴파일한 뒤 세 경로를 차례로 돌려 본다.

```bash
cc -std=c11 -Wall -Wextra -Werror nofollow-demo.c -o nofollow-demo

./nofollow-demo data/plain.txt
./nofollow-demo file-link
./nofollow-demo dir-link/plain.txt
```

실행해 보면 출력이 이렇게 나온다. 가운데 명령만 종료 코드 `1`을 내고 실패한다.

```text
open succeeded
open: Too many levels of symbolic links
open succeeded
```

두 번째 줄의 메시지는 `ELOOP` 오류를 문자열로 풀어낸 것이다. 원래 링크를 따라가는 횟수가 한도에 걸려도 같은 오류가 나는데 여기서는 마지막 요소인 `file-link` 하나 때문에 막혔다.

반면 세 번째 호출은 그냥 성공했다. `O_NOFOLLOW`를 달아 뒀는데도 `dir-link`를 따라가 `data/plain.txt`를 열어 버린 셈이다. 경로 중간에 링크가 없다는 보장은 이 옵션만으로 못 얻는다.

## 링크를 미리 검사하면 충분할까

그럼 `open()`을 부르기 전에 `lstat()`으로 링크인지 먼저 확인하면 되지 않을까? 다른 프로세스가 경로를 바꿀 수 있는 환경이라면 그걸로 막지 못한다. 확인한 직후부터 실제로 여는 사이에 대상이 바뀔 수 있다. 흔히 말하는 TOCTOU(Time of Check to Time of Use) 문제다.

`realpath()`로 링크를 미리 풀어 놓는 방식도 비슷하다. 돌려받은 경로 문자열을 실제로 열 때까지 디렉터리 구성이 그대로 유지된다는 보장이 없다. 어차피 여는 순간에 걸어야 할 제약이라면 열기 연산 자체에 바로 넘기는 편이 낫다.

그렇다고 `openat()`으로 해결되는 것도 아니다. `openat()`은 이미 열어 둔 디렉터리 파일 디스크립터를 기준점으로 삼아 상대 경로를 열 때 유용하지만 여기에 `O_NOFOLLOW`를 붙여 봐야 검사 범위는 여전히 마지막 요소뿐이다. [Linux open(2), Rationale for openat()](https://man7.org/linux/man-pages/man2/open.2.html)

## 경로 전체의 링크를 거부하려면

Linux 5.6부터 들어온 `openat2()`에는 경로 해석 방식을 직접 지정하는 `resolve` 필드가 있다. 여기에 `RESOLVE_NO_SYMLINKS`를 넣으면 중간 디렉터리를 포함해 경로를 해석하는 과정에서 심볼릭 링크를 따라가는 동작을 통째로 막는다. [Linux openat2(2)](https://man7.org/linux/man-pages/man2/openat2.2.html)

같은 작업 디렉터리에 `openat2-demo.c`를 만들어 아래 코드를 넣는다. Linux 시스템 콜을 바로 호출하는 구조라 Linux 헤더와 `SYS_openat2` 정의가 갖춰진 개발환경이 필요하다.

```c
#define _GNU_SOURCE
#include <fcntl.h>
#include <linux/openat2.h>
#include <stdio.h>
#include <sys/syscall.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    if (argc != 2) {
        fprintf(stderr, "usage: %s PATH\n", argv[0]);
        return 2;
    }

    struct open_how how = {
        .flags = O_RDONLY | O_CLOEXEC,
        .resolve = RESOLVE_NO_SYMLINKS,
    };

    int fd = (int)syscall(SYS_openat2, AT_FDCWD,
                         argv[1], &how, sizeof(how));
    if (fd == -1) {
        perror("openat2");
        return 1;
    }

    if (close(fd) == -1) {
        perror("close");
        return 1;
    }

    puts("openat2 succeeded");
    return 0;
}
```

```bash
cc -std=c11 -Wall -Wextra -Werror openat2-demo.c -o openat2-demo

./openat2-demo data/plain.txt
./openat2-demo file-link
./openat2-demo dir-link/plain.txt
```

이번에는 중간 디렉터리가 링크인 세 번째 경로까지 막힌다.

```text
openat2 succeeded
openat2: Too many levels of symbolic links
openat2: Too many levels of symbolic links
```

다만 `RESOLVE_NO_SYMLINKS`는 어디까지나 링크 해석을 제한하는 옵션이다. 이것만 걸었다고 특정 디렉터리 안에서만 접근하도록 가둬 주지는 않는다. 디렉터리 범위까지 묶어야 한다면 믿을 수 있는 디렉터리 fd를 기준으로 `RESOLVE_BENEATH` 같은 별도 제약을 따져 봐야 한다. 여기서는 링크 처리 차이만 확인했다.

지원하지 않는 커널이나 시스템 콜을 제한한 실행 환경에서는 `openat2()` 자체가 실패할 수 있다. 이때 그냥 `open()`으로 다시 시도하면 경로 전체의 링크를 막겠다는 원래 조건이 그대로 풀려 버린다.

## O_PATH를 함께 쓰는 경우는 다르다

앞의 예제는 전부 내용을 읽을 수 있는 fd를 얻는 `O_RDONLY` 기준이었다. 근데 `O_PATH | O_NOFOLLOW` 조합을 쓰면 얘기가 달라진다. 마지막 요소가 심볼릭 링크여도 막지 않고 링크 자체를 가리키는 fd를 얻을 수 있다.

이 fd에 `fstat()`을 호출하면 링크 자체의 정보를 확인할 수 있다. 대신 `read()`처럼 파일 내용을 읽는 연산은 `EBADF`로 실패한다. 앞서 돌린 두 C 예제에는 `O_PATH`를 넣지 않았다. [Linux open(2), O_PATH](https://man7.org/linux/man-pages/man2/open.2.html)

옵션을 고를 때는 어떤 동작이 필요한지부터 갈라 놓으면 덜 헷갈린다.

| 필요한 동작 | 확인할 API·옵션 |
| --- | --- |
| 마지막 요소가 링크이면 읽기용 열기 거부 | `open()` + `O_RDONLY \| O_NOFOLLOW` |
| 중간 요소까지 링크 해석 거부 | `openat2()` + `RESOLVE_NO_SYMLINKS` |
| 마지막 요소인 링크 자체의 정보 확인 | `O_PATH \| O_NOFOLLOW` + `fstat()` |
| 특정 디렉터리 범위를 벗어나는 경로 거부 | 기준 디렉터리 fd + `RESOLVE_BENEATH` 등 |

하나 더 짚자면 링크를 막는 것과 일반 파일만 허용하는 것도 별개다. 파일 형식까지 제한해야 한다면 열어 둔 fd에 `fstat()`을 적용해 그 조건을 따로 확인해야 한다.

:::note
두 C 예제는 x86-64 Linux(WSL2), GCC 13.3.0 환경에서 컴파일하고 직접 실행했다. 일반 파일과 마지막 요소 링크, 중간 디렉터리 링크의 동작을 확인했고 `O_PATH` fd로 링크 정보를 조회하고 읽기가 막히는 동작도 따로 확인했다.

위 결과는 직접 만든 임시 디렉터리 안에서 예제의 파일과 링크로 확인한 범위에 한정된다.
:::

파일·디렉터리와 fd의 기본 개념은 [Files and Directories 글](/posts/computer-science/os-architecture/ostep-39-file-intro/)에서 이어서 볼 수 있다.
