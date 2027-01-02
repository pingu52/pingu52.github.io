---
title: "[Embedded Linux] 크로스 컴파일러만 설치하면 끝일까? SDK와 sysroot 이해하기"
published: 2026-09-07
description: "Yocto 기반 SDK에서 크로스 컴파일러와 sysroot, 환경 설정 스크립트가 각각 뭘 맡는지 나누어 보고 빌드한 ELF가 타깃 환경에 맞는지 확인하는 과정을 정리했다."
image: ""
tags: [Embedded Linux, Cross Compilation, Yocto, SDK, GCC]
category: "BSP & Build"
draft: false
---

이전 OpenSTLinux 글에서는 보드 이미지를 빌드했다. 이번에는 PC에서 그 보드용 프로그램을 직접 빌드하는 쪽을 다룬다. 여기서 SDK가 맞춰 주는 핵심은 컴파일러와 헤더, 라이브러리의 조합이다.

ARM64 개발환경을 잡다 보면 컴파일러 버전만 보고 넘어갈 수가 없다. 환경 설정 스크립트가 골라 둔 컴파일러가 뭔지, 그 컴파일러가 어느 헤더와 라이브러리를 참조하는지, 프로젝트가 실제로 어떤 빌드 옵션을 물고 가는지를 한꺼번에 확인해야 했다.

출발점은 간단한 질문 하나다.

> ARM용 GCC를 깔았는데 왜 보드용 SDK를 따로 적용해야 할까?

:::note
2026년 8월 31일 작업 기록에는 GCC 11.5.0과 `aarch64-poky-linux` 타깃 확인, 작은 시험 프로그램의 AArch64 ELF 생성 결과가 남아 있다. 실제 보드에서 그 프로그램을 돌려 본 결과는 없다.

아래 `hello.c`와 명령은 개념 설명용으로 새로 만든 예제이고 `/opt/example-sdk`는 문서용 경로다. x86-64 호스트에서 빌드와 실행을 확인했고 글 작성 환경에는 해당 SDK가 없어서 ARM64 빌드와 보드 실행은 확인하지 않았다.
:::

## 1. 컴파일러가 실행되는 곳과 결과물이 실행될 곳

여기서는 x86-64 Linux PC에서 빌드하고 AArch64 Linux 보드에서 실행하는 상황을 기준으로 잡았다. MCU의 bare-metal 프로그램이나 커널 모듈 빌드는 다루지 않는다.

- **개발 호스트**: 편집기, `make`, 크로스 컴파일러가 돌아가는 PC
- **타깃**: 만들어진 애플리케이션이 실제로 돌아갈 보드

크로스 컴파일러 자체는 PC 위에서 돌아간다. 근데 뽑아내는 결과물은 타깃의 명령어 집합과 실행 환경에 맞춰서 만든다.

그래서 질문을 둘로 나눠서 봐야 한다.

1. 어떤 CPU용 코드를 뽑아내는가?
2. 어떤 시스템의 헤더와 라이브러리를 물고 빌드하는가?

보통 1번만 맞추면 될 것 같지만 같은 AArch64라도 CPU 옵션과 ABI, C 라이브러리와 필요한 라이브러리 버전이 다를 수 있다. 참고로 ABI는 함수 호출 규약이나 데이터 배치처럼 바이너리끼리 미리 맞춰 둬야 하는 약속을 말한다.

:::tip
여기서 부르는 “개발 호스트”와 Autotools의 `--host`는 가리키는 대상이 다르다. 일반 애플리케이션을 크로스 빌드할 때 Autotools의 `--build`는 빌드를 돌리는 시스템이고 `--host`는 그 애플리케이션이 실행될 시스템을 뜻한다.
:::

## 2. SDK는 컴파일러 하나가 아니라 함께 쓰는 개발환경

Yocto 기반 SDK는 크게 툴체인, 개발용 헤더·라이브러리, 환경 설정 스크립트를 한 세트로 묶어 둔다. 이 안의 툴체인과 sysroot는 대응하는 이미지의 빌드 설정에 맞춰 만들어진다. [Yocto SDK 구성 설명](https://docs.yoctoproject.org/4.0/sdk-manual/intro.html)

디렉터리 구조를 단순하게 그려 보면 이런 모양이다. 실제 디렉터리 이름은 SDK마다 다르다.

```text
/opt/example-sdk/
├── environment-setup-aarch64-poky-linux
└── sysroots/
    ├── x86_64-pokysdk-linux/        # PC에서 실행할 SDK 도구와 그 실행 환경
    └── aarch64-poky-linux/         # 타깃용 개발 파일
        ├── usr/include/           # 타깃 헤더
        ├── usr/lib/               # 타깃 라이브러리 등
        └── lib/                   # 타깃 런타임 관련 파일 등
```

여기서 두 sysroot가 맡는 역할을 헷갈리지 말아야 한다.

- **SDK 호스트용 sysroot**: PC에서 돌아가는 개발 도구와 그 도구에 필요한 파일이 들어 있다.
- **타깃용 sysroot**: 보드용 프로그램을 빌드할 때 참조할 헤더와 라이브러리가 들어 있다.

그러니 “SDK를 적용한다”는 건 컴파일러 경로 하나를 추가하는 것보다 넓은 작업이다. 서로 짝이 맞는 도구와 개발 파일을 골라 빌드 환경을 맞추는 과정에 가깝다.

## 3. sysroot는 무엇을 바꾸는가?

GCC의 `--sysroot`는 시스템 헤더와 라이브러리를 찾을 때 기준이 되는 논리적인 루트 디렉터리를 지정한다. 원래 기본 검색 경로가 `/usr/include`나 `/usr/lib`라면 sysroot를 걸었을 때 그 아래에 대응하는 경로를 뒤진다. [GCC 디렉터리 검색 옵션](https://gcc.gnu.org/onlinedocs/gcc/Directory-Options.html)

```text
--sysroot=/opt/example-sdk/sysroots/aarch64-poky-linux

헤더:       /opt/example-sdk/sysroots/aarch64-poky-linux/usr/include
라이브러리: /opt/example-sdk/sysroots/aarch64-poky-linux/usr/lib
```

이건 개념을 보여 주려고 단순화한 예시다. 실제 검색 과정에는 툴체인 자체의 디렉터리나 아키텍처별 하위 경로, 추가로 넘긴 옵션도 같이 엮인다.

여기서 두 가지를 따로 떼어 놓고 보면 덜 헷갈린다.

### 3.1 sysroot와 보드의 rootfs는 목적이 다르다

보드의 rootfs는 프로그램을 실행하기 위한 파일시스템이고 타깃 sysroot는 그 환경에 맞는 프로그램을 빌드하려고 모아 둔 개발 파일 집합이다.

같은 이미지 설정으로 뽑아내도 쓰임새에 따라 안에 들어가는 파일이 달라진다. SDK 쪽에는 개발용 헤더와 링크용 파일이 있어야 하지만 운영용 이미지에는 그런 파일을 굳이 넣지 않을 수 있다. Yocto에서도 SDK의 호스트용·타깃용 패키지 구성을 따로 손볼 수 있다. [Standard SDK 구성 변경](https://docs.yoctoproject.org/4.0/sdk-manual/appendix-customizing-standard.html)

그래서 보드의 `/`를 그대로 복사해 왔더라도 개발에 필요한 헤더와 링크용 파일은 따로 챙겨야 한다.

### 3.2 sysroot는 경로 격리 장치가 아니다

`--sysroot`를 걸었다고 `chroot`나 컨테이너처럼 프로세스의 파일 접근 범위가 막히는 건 아니다. 빌드 스크립트 어딘가에 절대 경로가 박혀 있으면 호스트 파일이 슬쩍 끼어들 수 있다.

가령 크로스 빌드하다가 헤더 오류가 났을 때 `-I/usr/include`를 무작정 붙여 버리면 타깃 헤더 대신 PC의 헤더를 끌어다 쓸 수 있다. 급하게 경로를 추가하기 전에 빠진 파일이 타깃 sysroot 안에 있긴 한지, 검색 경로가 왜 거기를 안 보는지부터 확인하는 편이 낫다.

## 4. environment-setup은 현재 셸에 적용한다

SDK를 설치하는 것과 실제 셸에 환경을 적용하는 건 별개다. Yocto Standard SDK는 설치해 둔 `environment-setup-*` 파일을 읽어 들여 개발환경을 잡도록 안내한다. [Standard SDK 사용 흐름](https://docs.yoctoproject.org/4.0/sdk-manual/using.html)

아래 명령은 다른 SDK가 적용되지 않은 Bash 셸을 기준으로 한다. 파일 경로와 타깃 이름은 설치한 SDK에 맞춰 바꾸면 된다.

```bash
source /opt/example-sdk/environment-setup-aarch64-poky-linux

printf 'CC=%s\n' "$CC"
printf 'SDKTARGETSYSROOT=%s\n' "$SDKTARGETSYSROOT"
```

여기서 `bash environment-setup-...`처럼 별도 프로세스로 실행해 버리면 안에서 바꾼 환경 변수가 현재 터미널에 남지 않는다. `source`로 읽어야 지금 쓰고 있는 셸에 그대로 반영된다.

적용을 마친 뒤 챙겨 봐야 할 주요 변수를 추려 두면 이렇다.

| 항목 | 확인할 내용 |
| --- | --- |
| `CC`, `CXX` | C/C++ 컴파일러와 SDK가 함께 지정한 옵션 |
| `SDKTARGETSYSROOT` | 타깃용 개발 파일이 위치한 경로 |
| `CPPFLAGS`, `CFLAGS`, `CXXFLAGS` | 전처리와 C/C++ 컴파일에 전달할 옵션 |
| `LDFLAGS` | 링크 단계에 전달할 옵션 |
| `PKG_CONFIG_SYSROOT_DIR`, `PKG_CONFIG_LIBDIR` | SDK가 `pkg-config`의 타깃 경로를 어떻게 설정했는지 |

변수 값은 SDK마다 다르다. 정해진 값이 똑같이 나오길 기대하기보다 다른 SDK나 호스트 경로가 섞여 있지 않은지를 중점적으로 본다.

### 4.1 CC에는 실행 파일 이름 외의 옵션도 들어간다

Yocto SDK의 `CC`는 대략 이런 형태일 수 있다. 보기 쉽게 CPU·보안 관련 옵션은 뺐다.

```text
CC=aarch64-poky-linux-gcc --sysroot=/opt/example-sdk/sysroots/aarch64-poky-linux
```

컴파일러 실행 파일 이름만 떼어 내서 따로 호출하면 SDK가 붙여 준 옵션을 고스란히 놓칠 수 있다. 환경 설정을 적용한 뒤 실제로 어느 타깃과 sysroot를 쓰는지 바로 확인해 둔다.

```bash
: "${CC:?SDK environment-setup을 먼저 적용하세요}"

$CC -dumpmachine
$CC -print-sysroot
```

`-dumpmachine`은 컴파일러 타깃을 보여 주고 `-print-sysroot`는 그 호출에서 쓰는 타깃 sysroot 경로를 출력한다. 만약 뒤쪽 출력이 비어 있다면 GCC를 구성할 때 sysroot를 지정해 뒀는지부터 확인해 봐야 한다. 원래 sysroot를 지정하지 않은 구성이라면 빈 출력이 정상이다. [GCC 진단 옵션](https://gcc.gnu.org/onlinedocs/gcc/Developer-Options.html)

:::note
아래 예제들은 Bash에서 신뢰할 수 있는 SDK가 설정한 `CC`와 플래그 문자열을 그대로 쓰는 방식이다. `$CC`에 따옴표를 안 두르는 건 컴파일러 이름과 옵션을 여러 인자로 쪼개서 넘기기 위해서다. 반대로 `"$CC"`처럼 감싸 버리면 전체 문자열을 실행 파일 이름 하나로 인식한다.

설치 경로에 공백이 들어 있거나 옵션에 복잡한 따옴표가 필요한 경우라면 SDK가 안내하는 빌드 시스템 연동 방식을 따른다.
:::

## 5. 작은 C 프로그램으로 빌드 경로 확인하기

전체 펌웨어를 빌드하기 전에 표준 C 라이브러리만 쓰는 작은 프로그램으로 환경부터 확인해 볼 수 있다. 여기서는 SDK로 애플리케이션 하나를 바로 빌드해 본다.

먼저 SDK를 적용해 둔 같은 셸에서 임시 작업 디렉터리를 만든다.

```bash
sdk_example_dir=$(mktemp -d)
cd "$sdk_example_dir"
```

편집기로 `hello.c`를 만들고 아래 코드를 넣는다.

```c
#include <stdio.h>

int main(void)
{
    puts("Hello from the target application!");
    return 0;
}
```

그다음 SDK가 잡아 둔 컴파일러와 플래그를 그대로 써서 빌드한다.

```bash
$CC $CPPFLAGS $CFLAGS -Wall -Wextra hello.c $LDFLAGS -o hello-target
```

이 한 줄로 소스 컴파일과 최종 링크를 한 번에 처리한다. `stdio.h`를 찾아 읽는 단계와 `puts`가 들어 있는 C 라이브러리를 링크하는 단계가 다 걸린다.

그냥 `gcc --version`이 찍히는지만 보는 것보다 타깃용 개발 파일을 실제로 물고 빌드되는지 한 단계 더 확인하는 셈이다. 다만 이 예제는 표준 C 라이브러리 경로만 훑어보는 수준이라 프로젝트에서 쓰는 외부 라이브러리는 따로 하나씩 확인해야 한다.

## 6. 만들어진 파일을 실행하기 전에 읽어보기

빌드가 통과했으면 결과물부터 바로 뜯어본다. 아래 도구들은 호스트 PC에서 ELF 파일 정보를 읽어 주는 명령이라 타깃에서 실행하기 전에 아키텍처를 확인할 때 유용하다.

```bash
file ./hello-target
readelf -h ./hello-target
readelf -lW ./hello-target
readelf -dW ./hello-target
```

GNU `readelf`에서 `-h`는 ELF 헤더, `-l`은 프로그램 헤더, `-d`는 동적 섹션을 보여 준다. [GNU Binutils readelf 문서](https://sourceware.org/binutils/docs/binutils/readelf.html)

### 6.1 아키텍처: 정말 AArch64 파일인가?

`file`이 출력하는 아키텍처 정보와 ELF 헤더의 `Class`, `Data`, `Machine` 필드를 본다. AArch64 little-endian 예제라면 아래 값들이 이렇게 찍힌다. 전체 출력에서 확인할 항목만 추렸다.

```text
Class:   ELF64
Data:    2's complement, little endian
Machine: AArch64
```

여기서 x86-64가 나오면 호스트용으로 잘못 빌드된 셈이다. `CC`가 설정돼 있었는지뿐 아니라 실제 컴파일 명령이 그 변수를 제대로 썼는지도 같이 확인해야 한다.

### 6.2 인터프리터: 어느 로더로 시작하는가?

동적 링크된 실행 파일이라면 `readelf -lW` 출력의 `INTERP` 항목도 챙겨 본다. AArch64 glibc 환경에서는 이런 경로가 나올 수 있다.

```text
[Requesting program interpreter: /lib/ld-linux-aarch64.so.1]
```

이 경로가 프로그램을 실행할 시스템에서 커널이 찾아갈 로더 위치다. 커널은 ELF를 실행할 때 `PT_INTERP`에 적힌 인터프리터를 쓰는데 그 파일이 없으면 실행 파일 자체가 있어도 실행이 실패할 수 있다. [Linux execve 설명](https://man7.org/linux/man-pages/man2/execve.2.html)

로더 경로는 보드 실행 환경에 따라 달라진다. 다른 libc를 쓰거나 정적으로 링크한 바이너리라면 기준을 다르게 보고 해석해야 한다.

### 6.3 라이브러리: 무엇을 요구하는가?

`readelf -dW`에서는 `NEEDED` 항목을 확인한다. glibc 기반인 이 예제라면 `libc.so.6` 같은 이름이 보인다.

이 목록은 ELF에 직접 기록된 의존성만 보여 준다. 그 라이브러리가 또 끌고 오는 추가 의존성이나 심볼 버전, 실행 중에 동적으로 여는 라이브러리는 따로 확인해야 한다.

빌드 검증은 크게 세 단계로 나눠서 생각하는 편이 깔끔하다.

- ELF가 AArch64 형식인지
- 대상 rootfs에 필요한 로더와 호환 라이브러리가 들어 있는지
- 실제 보드에서 프로그램이 정상 동작하는지

여기까지 호스트 쪽에서 확인할 수 있는 범위는 첫 번째 항목과 두 번째를 점검하는 데 필요한 정보까지다.

## 7. SDK를 적용했는데 Makefile이 다른 컴파일러를 쓴다면

SDK 환경을 제대로 적용해 뒀는데도 Makefile 안에 컴파일러가 이렇게 박혀 있으면 얘기가 달라진다.

```makefile
# SDK의 환경 변수보다 이 값이 우선할 수 있습니다.
CC = gcc
```

일반적인 GNU Make 동작에서는 Makefile 안에 명시적으로 적어 둔 변수 할당이 환경 변수에서 물려받은 같은 이름의 변수보다 우선한다. 명령행에서 `make CC=...`로 직접 넘기는 경우는 또 다르게 동작하니 따로 봐야 한다. Yocto 문서에서도 이 차이를 예제로 짚어 둔다. [SDK 환경 변수와 Makefile의 관계](https://docs.yoctoproject.org/4.0/sdk-manual/working-projects.html#makefile-based-projects)

앞에서 만든 `hello.c`에 붙일 최소 Makefile은 이 정도로 짜면 된다. 명령행 앞 들여쓰기는 탭이다.

```makefile
.PHONY: all

all: hello-target

hello-target: hello.c
	$(CC) $(CPPFLAGS) $(CFLAGS) $< $(LDFLAGS) $(LDLIBS) -o $@
```

SDK가 잡아 준 `CC`를 파일 안에서 다시 덮어쓰지 않고 그대로 쓴다. 앞 절에서 이미 `hello-target`을 만들어 뒀으니 이 예제에서는 `-B`를 붙여 다시 빌드한다.

```bash
: "${CC:?SDK environment-setup을 먼저 적용하세요}"
make -B
file ./hello-target
```

실제 프로젝트로 가면 빌드 로그에 찍힌 컴파일러와 옵션을 보고 이전 SDK로 만들어 둔 오브젝트나 설정 캐시가 남아 있는지도 같이 확인해야 한다. 기존 산출물을 언제 다시 만들지는 빌드 시스템마다 제각각이다.

한 셸에 서로 다른 SDK를 겹쳐서 계속 적용하는 것도 피하는 편이 낫다. SDK마다 작업 셸과 빌드 디렉터리를 따로 떼어 둬야 어떤 환경에서 뽑은 결과물인지 나중에 추적하기 쉽다. 새 셸을 열어도 부모 셸의 환경 변수는 그대로 상속되니 이미 적용된 SDK가 없는 상태에서 시작했는지도 같이 챙겨야 한다.

## 8. 작업 기록에서 확인한 범위

실제 개발환경 작업 기록과 앞에서 설명용으로 짠 예제가 섞이지 않게 당시 확인했던 내용만 따로 추려 뒀다.

| 확인 항목 | 2026년 8월 31일 기록 |
| --- | --- |
| 컴파일러와 타깃 | GCC 11.5.0, `aarch64-poky-linux` 확인 |
| SDK 옵션 | `CC`에 타깃 sysroot와 추가 컴파일 옵션이 포함된 것 확인 |
| 작은 시험 프로그램 | `file` 출력에서 AArch64 little-endian 동적 링크 ELF 확인 |
| 실제 보드 실행 | 확인하지 않음 |

기록상 확인되는 범위는 SDK를 적용해서 타깃 형식의 실행 파일을 만들어 낸 단계까지다. 그 결과만 갖고 보드의 런타임 호환성 검증이나 전체 제품 동작 검증까지 넓혀 해석할 수는 없다.

만약 ARM 타깃용 파일을 x86-64 PC에서 시험했다면 어떤 에뮬레이터를 썼는지 같이 기록한다. 보드에서 직접 실행한 결과는 따로 확인한다.

## 9. 정리

크로스 컴파일 환경을 점검할 때는 아래 순서대로 짚어 가면 머릿속이 정리된다.

1. **컴파일러**: 어떤 타깃을 대상으로 코드를 뽑아내는가?
2. **sysroot**: 어느 환경의 헤더와 라이브러리를 쓰는가?
3. **빌드 시스템**: SDK의 컴파일러와 옵션을 실제로 물고 돌아갔는가?
4. **결과물**: ELF의 아키텍처와 런타임 요구사항이 어떻게 되는가?
5. **실행 환경**: 그 요구사항을 만족하는 보드에서 실제로 돌아가는가?

결국 SDK는 이 조건들을 맞추기 위한 출발점이다. 컴파일러가 실행되는지, 타깃용 파일이 제대로 나왔는지, 보드에서 실제로 동작하는지를 따로 떼어 확인하면 빌드 오류와 실행 오류를 갈라 보기도 수월하다.

## 참고 자료

- [Yocto 4.0 — SDK 구성과 sysroot](https://docs.yoctoproject.org/4.0/sdk-manual/intro.html)
- [Yocto 4.0 — Standard SDK 사용](https://docs.yoctoproject.org/4.0/sdk-manual/using.html)
- [Yocto 4.0 — SDK Toolchain 직접 사용과 Makefile](https://docs.yoctoproject.org/4.0/sdk-manual/working-projects.html)
- [Yocto 4.0 — Standard SDK 패키지 구성](https://docs.yoctoproject.org/4.0/sdk-manual/appendix-customizing-standard.html)
- [GCC — Directory Options](https://gcc.gnu.org/onlinedocs/gcc/Directory-Options.html)
- [GCC — Developer Options](https://gcc.gnu.org/onlinedocs/gcc/Developer-Options.html)
- [GNU Binutils — readelf](https://sourceware.org/binutils/docs/binutils/readelf.html)
- [Linux man-pages — execve(2)](https://man7.org/linux/man-pages/man2/execve.2.html)
