---
title: "[OSTEP] 14. 메모리 API (Memory API)"
published: 2026-01-22 14:00:00
image: ""
description: "UNIX/C 환경에서 메모리를 할당하고 관리하는 방법을 정리했다. 스택과 힙의 차이, malloc/free 사용법, 자주 터지는 메모리 오류(Memory Leak, Buffer Overflow 등)와 OS의 지원 시스템 콜을 다룬다."
tags: [OS, Linux, OSTEP, Memory, C, API]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 14장(Interlude: Memory API) 정리 노트다.

13장에서 주소 공간 개념을 봤으니 이번에는 실제 UNIX/C 환경에서 메모리를 할당하고 관리하는 API 쪽으로 내려온다. C에서 `malloc`과 `free`는 안 쓸 수 없는 기본 도구인데 조금만 삐끗해도 바로 버그로 이어진다. 사용법이랑 자주 걸리는 실수들, 뒤에서 OS가 어떤 시스템 콜로 이걸 받쳐 주는지 묶어서 정리해 뒀다.

---

## 1. 메모리의 종류: 스택(Stack) vs 힙(Heap)

C 프로그램이 돌 때 쓰는 메모리는 관리 주체에 따라 크게 두 가지로 나뉜다.

### 1.1 스택 메모리 (Stack Memory)

- **관리 주체**: 컴파일러 (암묵적 할당 및 해제)
- **특징**: 함수가 호출될 때 지역 변수 등을 넣으려고 자동으로 잡히고 함수가 리턴되면 알아서 풀린다. 그래서 자동 메모리(Automatic Memory)라고도 부른다.
- **선언 예시**:

```c
void func() {
    int x; // 스택에 정수형 변수 선언
    // 함수 종료 시 x는 자동 해제됨
}
```

### 1.2 힙 메모리 (Heap Memory)

- **관리 주체**: 프로그래머 (명시적 할당 및 해제)
- **특징**: 실행 중에 크기가 정해지거나 함수가 끝난 뒤에도 데이터가 남아 있어야 할 때 쓴다. 프로그래머가 직접 할당하고 직접 해제해야 한다.
- **선언 예시**:

```c
void func() {
    int *x = (int *) malloc(sizeof(int)); // 힙에 메모리 할당 요청
    // ...
    free(x); // 사용 후 반드시 해제
}
```

---

## 2. malloc() 함수

힙 메모리를 요청할 때 쓰는 표준 라이브러리 함수다.

```c
#include <stdlib.h>
void *malloc(size_t size);
```

- **인자**: 할당받을 메모리 크기(바이트 단위).
- **반환값**: 성공하면 할당된 메모리의 시작 주소(`void *`), 실패하면 `NULL`.

### 사용 시 주의사항

1. **`sizeof()` 연산자 사용**: `malloc(sizeof(int))`처럼 `sizeof()`로 타입 크기를 정확히 넘겨야 한다. 숫자를 직접 적어 넣으면 이식성이 떨어진다.
2. **문자열 할당**: 문자열 공간을 잡을 때는 종료 문자(`\0`) 자리까지 챙겨서 `malloc(strlen(s) + 1)`처럼 1바이트를 더 줘야 한다. 포인터에 `sizeof()`를 쓰면 포인터 자체 크기만 반환되므로 문자열 길이를 잴 때는 맞지 않는다.

---

## 3. free() 함수

다 쓴 힙 메모리를 운영체제에 돌려주는 함수다.

```c
void free(void *ptr);
```

- **인자**: `malloc()`이 돌려줬던 포인터.
- **특징**: 해제할 메모리 크기를 따로 넘기지 않는다. 메모리 할당 라이브러리가 내부적으로 그 포인터가 가리키는 블록 크기를 추적하고 있어서다.

---

## 4. 흔한 오류 (Common Errors)

C에서 메모리 관리는 실수하기 딱 좋다. 컴파일은 멀쩡히 통과하는데 막상 돌려 보면 터지는 흔한 버그들을 모아 봤다.

### 4.1 메모리 할당 누락 (Forgetting To Allocate Memory)

포인터만 선언해 놓고 메모리는 안 잡은 채 데이터를 복사하는 실수다. 바로 Segmentation Fault가 난다.

```c
char *src = "hello";
char *dst; // 메모리 할당되지 않음
strcpy(dst, src); // Segfault 발생
```

### 4.2 메모리 공간 부족 (Not Allocating Enough Memory)

필요한 크기보다 메모리를 적게 잡는 경우다. 흔히 버퍼 오버플로우(Buffer Overflow)라고 부르는데 주로 문자열 종료 문자 자리를 빼먹었을 때 생긴다.

```c
char *src = "hello";
char *dst = (char *) malloc(strlen(src)); // 종료 문자 공간 부족
strcpy(dst, src); // 힙 영역 침범 발생
```

### 4.3 초기화 누락 (Forgetting to Initialize)

`malloc()`은 공간만 확보할 뿐 데이터를 초기화해 주지 않는다. 초기화를 안 하고 바로 읽으면 무슨 값이 들어 있을지 모르는 쓰레기 값(Garbage Value)을 읽게 된다(Uninitialized Read).

### 4.4 메모리 해제 누락 (Memory Leak)

잡아 둔 메모리를 `free()`로 안 풀어 주면 메모리 누수(Memory Leak)가 생긴다. 오래 떠 있는 서버 프로그램 같은 데서 이런 누수가 계속 쌓이면 시스템 메모리가 바닥날 수 있다.

:::note
**참고**: 프로세스가 끝나면 OS가 그 프로세스의 메모리를 전부 회수해 간다. 금방 끝나는 프로그램에서는 당장 큰 문제가 안 될 수도 있지만 항상 메모리를 해제하는 습관을 들이는 게 권장된다.
:::

### 4.5 해제된 메모리 사용 (Dangling Pointer)

이미 `free()`로 돌려준 메모리 주소에 다시 접근하는 버그다. 프로그램이 그대로 죽거나 그 자리에 다른 데이터가 이미 할당됐다면 데이터 무결성이 깨질 수 있다.

### 4.6 중복 해제 (Double Free)

같은 포인터에 `free()`를 두 번 이상 호출하는 실수다. 메모리 할당 라이브러리의 내부 관리 구조가 망가져서 크래시가 날 수 있다.

---

## 5. 운영체제의 지원 (Underlying OS Support)

`malloc`과 `free`는 C 라이브러리 함수다. 실제 메모리를 늘리고 받아 오는 일은 이 라이브러리가 OS 시스템 콜을 호출해서 처리한다.

### 5.1 brk / sbrk

프로그램의 힙 끝 지점(Program Break)을 옮기는 시스템 콜이다. `sbrk`로 힙 크기를 늘리거나 줄일 수 있다. 현대 프로그래밍에서는 이걸 직접 부르지 않고 `malloc`을 쓴다.

### 5.2 mmap

`mmap()` 시스템 콜로 OS에서 익명 메모리 영역(Anonymous Memory Region)을 바로 할당받을 수도 있다. `malloc` 구현체도 덩치가 큰 메모리를 잡을 때는 `brk` 대신 `mmap`을 쓰곤 한다.

---

## 6. 기타 함수

- **`calloc()`**: 메모리를 할당하면서 모든 비트를 0으로 초기화해 준다.
- **`realloc()`**: 이미 잡아 둔 메모리 블록의 크기를 바꾼다. 기존 데이터를 그대로 두고 공간을 늘리거나 줄일 때 쓴다.

---

## 7. 요약 (Summary)

- **스택**은 컴파일러가 관리하는 자동 메모리이고 **힙**은 프로그래머가 직접 관리하는 수동 메모리다.
- `malloc`으로 메모리를 잡고 다 쓰면 `free`로 푼다.
- 메모리 누수, 버퍼 오버플로우, 초기화 누락 같은 버그는 프로그램 안정성을 바로 깎아먹는다.
- 이런 메모리 오류는 `gdb`나 `valgrind` 같은 디버깅·분석 도구로 잡아낼 수 있다.

다음 장부터는 OS가 이 가상 주소 공간을 실제 물리 메모리에 어떻게 얹는지 구체적인 주소 변환 방식으로 넘어간다.

---

## 8. 용어 정리

- `스택 메모리(Stack Memory)`: 함수 호출 시 자동으로 할당되고 해제되는 메모리 영역.
- `힙 메모리(Heap Memory)`: `malloc`/`free`로 직접 관리하는 동적 메모리 영역.
- `Segmentation Fault`: 접근 권한이 없는 메모리 영역을 건드렸을 때 나는 오류.
- `Buffer Overflow`: 할당받은 메모리 범위를 넘겨서 데이터를 써 버리는 오류.
- `Memory Leak`: 할당한 메모리를 해제하지 않아 쓸 수 없는 메모리가 계속 쌓이는 현상.
- `Dangling Pointer`: 이미 해제된 메모리를 여전히 가리키고 있는 포인터.
- `brk/sbrk`: 프로세스의 데이터 세그먼트 크기를 조절하는 시스템 콜.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 14: Interlude: Memory API](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-api.pdf)
