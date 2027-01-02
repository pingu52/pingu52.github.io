---
title: "[OSTEP] 26. 병행성(Concurrency): 개요 - 스레드와 경쟁 상태"
published: 2026-02-02
image: "./images/26_1.png"
description: "스레드의 기본 개념과 스케줄링 비결정성, 공유 데이터가 만들어 내는 경쟁 상태의 원인을 정리했다. 임계 영역과 상호 배제, 원자성이 왜 필요한지까지 이어서 다룬 노트다."
tags: [OS, Linux, OSTEP, Concurrency, Thread]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 26장(Concurrency: An Introduction) 정리 노트다.

지금까지 다룬 프로세스는 실행 흐름이 하나뿐이라고 가정했다. 이제부터는 주소 공간 하나 안에 실행 흐름 여러 개가 같이 도는 **멀티 스레드 프로그램**으로 넘어간다.

---

## 1. 스레드란 무엇인가

스레드는 **프로세스 하나 안에서 따로 돌아가는 또 하나의 실행 흐름**이다.

스레드마다 독립적으로 들고 있는 실행 상태가 있다.

- `Program Counter (PC)`: 다음에 꺼내 올 명령어 위치를 가리킨다.
- `레지스터 상태`: 연산에 쓰는 각 스레드의 개인 상태(컨텍스트)다.
- `스레드별 스택`: 함수 호출 기록과 로컬 변수를 쌓아 두는 공간이다.

대신 나머지 **주소 공간은 스레드끼리 공유**한다.

- 코드(Code) 영역
- 전역 변수 등 데이터 영역
- 힙(Heap)

![Figure 26.1 Single-Threaded And Multi-Threaded Address Spaces](./images/26_1.png)

:::note
**스택의 변화 (Figure 26.1)**
단일 스레드 프로세스엔 스택이 하나뿐이지만 멀티 스레드 프로세스엔 **스레드마다 별도 스택**이 주소 공간 여러 군데에 따로 잡힌다. 덕분에 각 스레드가 서로 방해받지 않고 독립적으로 함수를 호출할 수 있다.
:::

---

## 2. 왜 스레드를 사용하는가

스레드를 쓰는 이유는 크게 두 가지다.

- **병렬성 (Parallelism)**: 멀티코어 환경에서 작업을 쪼개 동시에 돌려 속도를 높인다(예: 큰 배열 연산 분산 처리).
- **I/O 대기 시간 활용**: 한 스레드가 I/O 때문에 막혀도(Block) 다른 스레드가 CPU를 이어받아 계속 일을 굴릴 수 있다.

---

## 3. 스레드 생성과 스케줄링의 비결정성

스레드는 `pthread_create()`로 만들고 `pthread_join()`으로 끝날 때까지 기다린다.

메인 스레드가 A와 B를 출력하는 스레드 두 개를 띄우는 예제다.

```c
#include <stdio.h>
#include <pthread.h>

void *mythread(void *arg) {
printf("%s\n", (char *)arg);
return NULL;
}

int main(int argc, char *argv[]) {
pthread_t p1, p2;
// 스레드 생성: mythread("A"), mythread("B") 실행
pthread_create(&p1, NULL, mythread, "A");
pthread_create(&p2, NULL, mythread, "B");

// 대기
pthread_join(p1, NULL);
pthread_join(p2, NULL);
return 0;
}
```

**근데 실행 순서는 아무도 장담 못 한다.**
OS 스케줄러가 누굴 먼저 띄우느냐에 따라 A가 먼저 찍힐 수도 있고 B가 먼저 찍힐 수도 있다. 같은 입력을 넣어도 실행 순서와 결과가 매번 달라질 수 있는 성질을 `Indeterminate`(비결정적)이라고 부른다.

![Figure 26.3 Thread Trace Example](./images/26_3.png)

---

## 4. 공유 데이터가 들어오면 문제가 시작된다

그냥 문자열만 찍고 끝날 땐 별일 없어 보인다. 근데 **공유 데이터**에 손을 대기 시작하면 바로 문제가 터진다.
두 스레드가 `counter` 변수 하나를 같이 쓰면서 각자 10,000,000번씩 1을 더하는 예제다.

```c
static volatile int counter = 0;

// 각 스레드가 이 루프를 10,000,000번 반복합니다.
for (i = 0; i < 1e7; i++) {
counter = counter + 1;
}
```

당연히 `20,000,000`이 나올 것 같지만 막상 돌려 보면 `19,345,221` 같은 엉뚱한 값이 뜬다. 심지어 실행할 때마다 숫자가 매번 바뀐다.

---

## 5. 왜 이런 일이 생기는가: 경쟁 상태 (Race Condition)

원인은 간단하다. `counter = counter + 1`이 **원자적(Atomic)** 으로 한 번에 끝나지 않아서다.
C 코드로는 한 줄인데 x86 어셈블리어로 내려다보면 세 단계로 쪼개진다.

1. `mov 0x8049a1c, %eax`: 메모리에서 값을 레지스터로 읽어 온다(**Load**).
2. `add $0x1, %eax`: 레지스터 값에 1을 더한다(**Add**).
3. `mov %eax, 0x8049a1c`: 레지스터 값을 다시 메모리에 써 넣는다(**Store**).

근데 타이머 인터럽트가 딱 이 명령어들 사이에 걸려서 컨텍스트 스위치가 일어나면 어떻게 될까?

![Figure 26.7 The Problem Up Close](./images/26_7.png)

1. **Thread 1**이 `counter`(50)를 읽어 와 1을 더해 `51`을 만든다. 아직 메모리에 쓰기 전이다.
2. *(인터럽트 발생)* **Thread 2**로 넘어간다.
3. **Thread 2**도 `counter`를 읽어 온다. 메모리엔 아직 `50`이 그대로 들어 있다.
4. **Thread 2**가 1을 더해 `51`을 만들고 메모리에 저장한다(`counter = 51`).
5. *(다시 Thread 1 복귀)*
6. **Thread 1**은 아까 레지스터에 들고 있던 `51`을 그대로 메모리에 덮어쓴다(`counter = 51`).

결국 두 번 더했는데 값은 1만 올랐다. 이렇게 실행 타이밍에 따라 결과가 달라지는 상황을 `Race Condition`(경쟁 상태)이라고 부른다.

---

## 6. 원자성(Atomicity)의 필요

우리가 바라는 건 임계 영역 안의 명령어들이 마치 **슈퍼 명령어 하나**처럼 통째로 실행되는 거다.

:::note
**All or Nothing**
:::

중간에 잘리지 않고 전부 실행되거나 아예 안 실행되거나 둘 중 하나여야 한다. 이걸 `Atomicity`(원자성)라고 부른다. 하드웨어가 기본 동기화 명령어(Synchronization Primitives)를 몇 가지 지원해 주고 OS는 그 위에 **락(Lock)** 같은 도구를 얹어 내준다.

---

## 7. 또 다른 문제: 순서 대기 (Waiting)

공유 변수 문제만 있는 게 아니다. 한 스레드가 다른 스레드 작업이 끝나길 기다려야 하는 상황(예: I/O 완료 대기)도 자주 생긴다. 이럴 땐 `Condition Variable`(조건 변수) 같은 메커니즘이 필요하고 뒤 챕터에서 이어서 다룬다.

---

## 8. 요약 (Summary)

병행성(Concurrency)의 출발점을 정리하면 이렇다.

- **스레드**: 주소 공간은 공유하되 실행 흐름(PC, 레지스터, 스택)은 따로 들고 가는 실행 단위다.
- **비결정성**: 스케줄링에 따라 실행 순서가 바뀔 수 있어 결과를 미리 장담하기 어렵다.
- **경쟁 상태**: 공유 데이터를 건드릴 때 원자성이 깨지면 데이터가 망가질 수 있다.
- **해결 방향**: 하드웨어와 OS 지원 위에 상호 배제(Lock)와 순서 제어(Condition Variable)를 얹어 풀어야 한다.

---

## 9. 용어 정리

- `Thread`: 프로세스 안에서 돌아가는 독립적인 실행 흐름. PC, 레지스터, 스택을 각자 따로 둔다.
- `Critical Section`: 공유 자원에 접근하는 코드 구간으로 동시에 둘 이상이 들어가면 안 되는 영역.
- `Race Condition`: 여러 스레드가 동시에 임계 영역에 들어가 실행 타이밍에 따라 결과가 달라지는 상황.
- `Indeterminate`: 프로그램을 실행할 때마다 결과가 달라질 수 있는 성질.
- `Mutual Exclusion`: 한 번에 스레드 하나만 임계 영역에 들어가게 보장하는 성질.
- `Atomicity`: 작업이 중간에 끊기지 않고 한 번에 실행되는 성질. All or Nothing.
- `Context Switch`: CPU 제어권을 한 스레드(또는 프로세스)에서 다른 스레드로 넘기는 작업.
- `Program Counter`: 현재 실행 중인 명령어의 주소를 담고 있는 레지스터.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 26: Concurrency: An Introduction](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-intro.pdf)
