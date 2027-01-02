---
title: "[Embedded Linux] OpenSSL 교체 후 ELF 심볼 버전과 QEMU로 ABI 검증하기"
published: 2026-11-25
description: "펌웨어의 OpenSSL 공유 라이브러리를 바꿀 때 기존 실행 파일이 찾는 심볼 버전을 readelf로 대조해 본다. AArch64 QEMU에서 SONAME은 같은데 교체가 깨지는 상황을 재현하고 실제 libcrypto로 SHA-256 계산까지 돌려 본다."
image: "./elf-abi-cover.jpg"
tags: [Embedded Linux, OpenSSL, ELF, ABI, QEMU, Yocto]
category: "BSP & Build"
categoryPath:
  - "Embedded System"
  - "BSP & Build"
draft: false
lang: "ko"
---

rootfs의 OpenSSL을 갈아 끼우고 `openssl version`을 쳐 봤더니 깔끔하게 찍힌다. 근데 다시 빌드하지 않은 웹 서버나 인증 프로그램도 그냥 이대로 배포해도 될까? `openssl version`은 CLI가 타는 코드 경로 딱 하나만 밟고 끝난다. 나머지 프로그램이 어느 라이브러리와 함수에 물려 있는지는 각 실행 파일 안에 따로 적혀 있다.

OpenSSL 3.x는 마이너·패치 릴리스에서 기존 공개 ABI 호환을 유지하는 게 원칙이다. 그래도 이 호환엔 방향이 있다. 예전 앱을 새 라이브러리 위에서 돌리는 상황과 새 SDK에서 추가된 함수를 부르게 빌드한 앱을 예전 이미지에 넣는 상황은 조건 자체가 다르다. 패키징하다가 구버전 라이브러리가 섞여 남더라도 파일 이름은 똑같이 `libcrypto.so.3`일 수 있다. [OpenSSL 릴리스 버전 정책](https://openssl-library.org/policies/general/versioning-policy/)

그래서 **배포할 실행 파일을 고정해 두고 로더가 실제로 고른 라이브러리에서 그 파일이 찾는 심볼이 풀리는지**부터 짚어 본다. ELF 아키텍처와 sysroot를 처음 맞추는 과정은 [크로스 컴파일러와 SDK·sysroot](/posts/embedded-system/bsp-build-system/cross-compilation-sdk-sysroot/)에 따로 적어 뒀다.

## libcrypto.so.3 다음에 볼 값

OpenSSL의 `EVP_Q_digest()`를 부르는 AArch64 실행 파일을 하나 만들어 뜯어봤다. 동적 섹션과 심볼 테이블에서 딱 봐야 할 값만 뽑으면 이렇다.

| 읽은 대상 | `readelf` 출력에서 확인한 값 | 뜻 |
| --- | --- | --- |
| 실행 파일의 `DT_NEEDED` | `libcrypto.so.3` | 로더가 찾아야 하는 공유 라이브러리 이름 |
| 실행 파일의 동적 심볼 | `UND EVP_Q_digest@OPENSSL_3.0.0` | 실행할 때 다른 객체에서 찾아 연결해야 하는 함수와 버전 |
| 선택한 라이브러리의 동적 심볼 | `EVP_Q_digest@@OPENSSL_3.0.0` | 이 라이브러리가 기본으로 내주는 해당 함수 버전 |

여기서 실제로 쓴 라이브러리는 OpenSSL 3.2.4였다. 그런데 심볼 옆에는 `OPENSSL_3.0.0`이 붙어 있다. 릴리스 번호 자체를 적는 대신 그 함수가 속한 ABI 버전 노드를 붙이는 구조다. 이 노드만 그대로 유지되면 새 릴리스로 올라가도 예전에 빌드한 실행 파일이 찾는 심볼을 무리 없이 받아 줄 수 있다. `@@`는 공유 라이브러리를 링크할 때 버전을 따로 찍지 않은 참조에 기본으로 물리는 정의라는 뜻이다. [GNU ld의 심볼 버전 규칙](https://sourceware.org/binutils/docs/ld/VERSION.html)

대조할 땐 아래 세 줄을 나란히 본다. `app`이 배포할 실행 파일이고 `libcrypto`는 그 앱을 실행할 때 로더가 실제로 고르게 될 파일 경로다. `readelf -VW`의 `Version needs` 섹션까지 같이 보면 각 버전 요구가 어느 라이브러리에 매달려 있는지도 한눈에 나온다. [GNU readelf 문서](https://sourceware.org/binutils/docs/binutils/readelf.html)

```bash
readelf -dW "$app"                        # NEEDED, RUNPATH 또는 RPATH
readelf -VW "$app"                        # Version needs
readelf --dyn-syms --wide "$libcrypto"    # 제공하는 심볼과 버전
```

## SONAME과 함수가 같아도 교체가 실패하는 예제

빈 디렉터리에서 작은 Bash 예제를 하나 돌려 보면 바로 감이 온다. GNU ld와 glibc를 쓰는 Linux 환경 기준이다. 똑같은 함수와 똑같은 SONAME을 넣은 공유 라이브러리 두 개를 만들고 버전 노드 이름만 다르게 준다. 이렇게 두 파일을 뽑아 두면 로더가 심볼 버전을 어디서 걸러내는지 따로 떼어 볼 수 있다.

```bash
compiler=(cc)
mkdir -p original replacement

cat > codec.c <<'C'
int codec_level(void) { return 7; }
C

cat > app.c <<'C'
#include <stdio.h>
int codec_level(void);
int main(void) {
    printf("level=%d\n", codec_level());
    return 0;
}
C

printf '%s\n' 'CODEC_1 { global: codec_level; local: *; };' > original/exports.map
printf '%s\n' 'CODEC_2 { global: codec_level; local: *; };' > replacement/exports.map

for v in original replacement; do
    "${compiler[@]}" -fPIC -shared codec.c -Wl,-soname,libcodec.so.1 \
        -Wl,--version-script="$v/exports.map" -o "$v/libcodec.so.1"
done
"${compiler[@]}" app.c -Loriginal -l:libcodec.so.1 -o app
```

`app`은 딱 한 번만 빌드했다. `-Loriginal`은 어디까지나 링크할 때만 쓰는 검색 경로다. 막상 실행할 땐 동적 로더가 자기 검색 순서대로 라이브러리를 찾아 넣는다. x86-64 Linux에서 실행 시 검색 경로만 바꿔서 돌려 봤더니 결과가 바로 갈렸다.

```bash
LD_LIBRARY_PATH="$PWD/original" LD_BIND_NOW=1 ./app
# level=7
LD_LIBRARY_PATH="$PWD/replacement" LD_BIND_NOW=1 ./app
# version `CODEC_1' not found (required by ./app)
```

두 번째 명령이 깨지는 건 일부러 만든 상황이다. `readelf --dyn-syms --wide`로 들여다보면 실행 파일은 `codec_level@CODEC_1`을 찾고 있다. 교체본의 `codec_level@@CODEC_2`에도 똑같은 C 함수가 들어 있고 반환값도 7이다. 근데 로더가 찾는 버전 정의가 없으니 바로 막힌다. 이 케이스는 시작할 때부터 버전 요구를 검사해서 `LD_BIND_NOW`를 빼도 어차피 실패한다. 그래도 즉시 바인딩을 같이 켠 건 평소 첫 호출 때까지 미뤄지는 함수 재배치까지 시작 시점에 한꺼번에 검사하려는 용도다. [glibc 로더의 검색 순서와 LD_BIND_NOW](https://man7.org/linux/man-pages/man8/ld.so.8.html)

## AArch64 실행 파일에 타깃 로더 연결하기

이제 같은 예제를 새 작업 디렉터리에서 타깃용으로 다시 빌드해 본다. 위 스크립트의 `compiler=(cc)` 한 줄만 타깃 SDK 컴파일러와 옵션으로 갈아 끼우면 된다. sysroot를 따로 넘겨야 하는 SDK라면 `compiler=(aarch64-linux-gnu-gcc "--sysroot=$SDK_SYSROOT")` 식으로 적는다.

실행하려면 먼저 `ROOTFS`가 필요하다. 타깃용 glibc 로더와 libc가 들어 있고 `readelf -lW ./app`에 찍히는 interpreter 경로를 그 루트 아래에서 열 수 있어야 한다. 확인은 아래 순서대로 돌린다.

```bash
readelf -hW ./app | grep Machine
readelf -lW ./app | grep interpreter

qemu-aarch64 -L "$ROOTFS" -E LD_BIND_NOW=1 \
    -E LD_LIBRARY_PATH="$PWD/original" ./app
qemu-aarch64 -L "$ROOTFS" -E LD_BIND_NOW=1 \
    -E LD_LIBRARY_PATH="$PWD/replacement" ./app
```

AArch64 GCC 13.3.0과 QEMU 8.2.7에서 직접 돌려 보니 원본은 `level=7`을 찍고 교체본은 `CODEC_1` 누락으로 바로 종료됐다. 여기서 QEMU의 `-L`은 타깃 ELF 인터프리터 경로 앞에 붙는 접두 경로고 `-E`는 실행할 프로그램에 넘길 환경 변수를 지정하는 옵션이다. 참고로 user-mode QEMU는 시스템 호출을 그대로 호스트 커널로 넘긴다. 보드 부팅과 파일시스템 격리는 별도 환경에서 시험해야 한다. [QEMU user-mode 문서](https://www.qemu.org/docs/master/user/main.html)

앞선 예제에서는 라이브러리 두 개를 번갈아 끼워 보려고 `LD_LIBRARY_PATH`를 일부러 줬다. 근데 **출하 이미지를 검사할 땐 서비스가 평소에 쓰는 검색 경로 그대로부터 돌려야 한다.** 여기다 SDK 라이브러리 경로를 앞에 끼워 넣으면 이미지에서 정작 빠진 파일이 SDK 쪽 파일로 채워져 버린다. 우선 타깃 glibc 로더의 `--list`로 어느 경로의 파일이 잡히는지 확인하고 더 자세히 봐야 하면 게스트에 `LD_DEBUG=libs,versions`를 줘서 탐색·버전 검사 로그를 확인한다. [glibc 동적 로더 실행](https://sourceware.org/glibc/manual/latest/html_node/Dynamic-Linker-Invocation.html)

## 실제 OpenSSL 함수 호출까지 확인하기

동적 링크가 통과한 뒤엔 앱이 실제로 쓰는 기능을 하나 골라 결과값까지 맞아떨어지는지 본다. 예를 들어 `EVP_Q_digest()`로 `abc`의 SHA-256을 계산해 보면 `libcrypto.so.3` 함수 호출은 물론이고 그 환경에서 SHA-256 구현을 가져오는 경로까지 한 번에 지난다. [OpenSSL EVP 다이제스트 API](https://docs.openssl.org/3.2/man3/EVP_DigestInit/)

```c
#include <openssl/evp.h>
#include <stdio.h>

int main(void) {
    unsigned char out[EVP_MAX_MD_SIZE];
    size_t n = 0;
    if (EVP_Q_digest(NULL, "SHA256", NULL, "abc", 3, out, &n) != 1)
        return 1;
    for (size_t i = 0; i < n; ++i)
        printf("%02x", out[i]);
    putchar('\n');
    return 0;
}
```

이 코드를 `digest.c`로 저장한다. OpenSSL 개발 헤더와 링크용 `libcrypto`가 있는 타깃 SDK에서 빌드한 뒤 타깃 라이브러리로 실행해 본다.

```bash
"${compiler[@]}" digest.c -lcrypto -o digest
readelf -dW ./digest | grep NEEDED
readelf --dyn-syms --wide ./digest | grep EVP_Q_digest
qemu-aarch64 -L "$ROOTFS" -E LD_BIND_NOW=1 ./digest
```

QEMU에서 AArch64용 OpenSSL 3.2.4를 물려 돌린 결과다.

```text
ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
```

해시가 딱 맞았다고 거기서 끝은 아니다. 애플리케이션이 나중에 설정 파일을 읽어 따로 여는 provider 모듈은 또 별개다. 제품에서 특정 provider와 속성 쿼리를 요구한다면 그 설정에서 필요한 알고리즘을 꺼내 실제 연산까지 돌려 봐야 한다. TLS 클라이언트라면 신뢰 체인과 호스트 이름을 확인하는 핸드셰이크가 다음 차례다. [OpenSSL provider 구조](https://docs.openssl.org/3.0/man7/provider/)

## 플러그인 단독 검사에서 생기는 오판

rootfs 안의 모든 `.so`를 훑어서 `UND`가 한 건이라도 뜨면 무조건 실패로 치는 검사는 정작 라이브러리 교체의 영향을 가리기 쉽다. 동적 심볼 테이블의 `UND`는 그냥 외부에서 정의를 찾으라는 표시일 뿐이다. 확장 모듈이 호스트 프로그램의 로그 함수를 부르는 구조라면 그 심볼 정의는 호스트 쪽 동적 심볼 테이블에 들어 있을 수 있다. 모듈 파일만 따로 떼어 검사하면 막상 로드될 때 잡히는 탐색 범위가 쏙 빠진다. [dlopen의 심볼 해석 규칙](https://man7.org/linux/man-pages/man3/dlopen.3.html)

교체 전후 이미지를 대조할 땐 아래 기준대로 결과를 정리해 두면 나중에 다시 보기가 편하다.

| 관찰 | 다음 판정 |
| --- | --- |
| 같은 실행 파일이 이전 이미지에선 성공하고 새 이미지에서 `version ... not found`로 실패 | 새로 잡힌 라이브러리 경로와 그 파일의 버전 정의를 대조한다. |
| 두 이미지 모두 플러그인 단독 검사에서 같은 심볼을 못 찾음 | 호스트 프로그램에서 플러그인을 실제로 열고 해당 기능을 호출한 결과를 비교한다. |
| 두 이미지 모두 즉시 바인딩은 성공했는데 특정 알고리즘만 실패 | provider 설정과 모듈·알고리즘 조회 결과를 비교한다. |
| QEMU에선 정상인데 보드 서비스에서만 실패 | 서비스 계정의 파일 접근 권한, 커널 정책, 장치 의존 기능을 같은 조건에서 확인한다. |

릴리스 기록에는 소비자 ELF와 공급 라이브러리의 해시, 로더가 고른 경로, 이전·새 이미지의 결과를 함께 남겨 둔다. **같은 소비자 바이너리**로 시험해야 앱 재빌드 효과와 라이브러리 교체 효과를 따로 떼어 볼 수 있다. 지금까지 직접 확인한 범위는 두 아키텍처의 심볼 버전 불일치와 AArch64 QEMU에서의 SHA-256 계산까지다. 보드 서비스 기동과 장치별 TLS 동작은 별도 판정 항목이다.
