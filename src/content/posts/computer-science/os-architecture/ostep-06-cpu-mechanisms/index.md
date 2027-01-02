---
title: "[OSTEP] 06. 제한적 직접 실행 (Limited Direct Execution (LDE))"
published: 2026-01-16
image: ""
description: "OSTEP 6장 정리 노트. CPU 가상화에서 성능과 제어권을 같이 잡는 제한적 직접 실행(LDE)과 User/Kernel Mode, System Call, Context Switch 동작 원리를 정리했다."
tags: [OS, Linux, OSTEP, System Call]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』의 Mechanism: Limited Direct Execution(제한적 직접 실행) 파트를 읽고 정리한 노트다.

---

### 실습 준비: 로컬에서 바로 확인할 것들

커널 소스나 복잡한 설정 없이 일반 리눅스 환경에서 `gcc`만 있으면 바로 돌려 볼 수 있게 실습을 꾸렸다.

- 컴파일러: `gcc`
- 시간 측정: `clock_gettime(CLOCK_MONOTONIC)`
- (선택) CPU 고정: `taskset`

---

## 1. 이 장의 핵심 질문: 성능과 제어를 동시에

CPU 가상화의 기본 아이디어는 단순하다. CPU 하나를 여러 프로세스가 번갈아 쓰게 해서(Time Sharing) 마치 동시에 돌아가는 것처럼 보이게 만든다.

근데 막상 구현하려고 보면 서로 부딪히는 목표 두 개가 걸린다.

1. 성능(Performance): 가상화 때문에 시스템이 느려지면 안 된다.
2. 제어(Control): OS가 CPU 통제권을 놓치면 안 된다.

프로그램을 CPU에서 바로 돌리는 직접 실행(Direct Execution) 방식은 빠르다. 근데 아무 제한도 안 두면 OS가 시스템을 제어할 방법이 없어진다. 그래서 OSTEP은 두 가지 문제를 꺼내 든다.

- (문제 1) 제한된 연산: 사용자 프로그램이 디스크 I/O 같은 특권 명령을 써야 할 땐 어떻게 할까?
- (문제 2) 프로세스 전환: 사용자 프로그램이 돌고 있을 때(OS가 멈춰 있을 때) OS는 어떻게 다시 제어권을 뺏어 와서 프로세스를 바꿀까?

성능이랑 제어를 둘 다 잡으려고 나온 기법이 제한적 직접 실행(Limited Direct Execution, LDE)이다.

---

## 2. 기본 원리: 제한적 직접 실행(Limited Direct Execution)

LDE의 핵심은 한 줄로 정리된다.

> 사용자 코드는 CPU에서 직접 돌려 성능을 챙기되 위험한 순간에는 하드웨어 메커니즘으로 커널이 끼어든다.

"Limited(제한적)"라고 붙인 건 OS가 커널 진입 지점이랑 복귀 방식을 꽉 쥐고 통제한다는 뜻이다.

### 프로그램 시작 프로토콜

OS가 프로그램을 띄우는 순서는 대략 이렇다.

1. 프로세스 목록에 항목 추가 및 메모리 할당
2. 디스크에서 프로그램 코드/데이터 로드
3. 스택(`argc`, `argv`) 초기화
4. 레지스터 정리 후 `main()`으로 점프 (이 시점부터 제어권은 하드웨어/프로세스로 넘어간다)

---

## 3. 문제점 1: 제한된 연산(Restricted Operations)

프로그램이 파일을 읽거나 다른 프로세스를 만드는 작업은 시스템 전체에 영향을 준다. 사용자 프로그램이 이런 걸 제멋대로 하게 두면 시스템 보호 자체가 안 된다.

### 3.1 User Mode vs Kernel Mode

그래서 하드웨어가 실행 모드를 둘로 갈라 놨다.

- User Mode (사용자 모드): 일반 애플리케이션이 도는 모드다. 하드웨어 리소스 접근이 막혀 있다.
- Kernel Mode (커널 모드): OS가 도는 모드다. 모든 특권 명령(Privileged Instruction)을 실행할 수 있다.

사용자 모드에서 특권 명령을 건드리면 하드웨어가 예외(Exception)를 띄우고 OS가 그 프로세스를 종료시킨다.

### 3.2 시스템 콜(System Call)과 Trap

사용자 프로그램이 커널 기능을 써야 할 때(예: `read()`)는 시스템 콜을 부른다. 흐름은 이렇다.

1. 프로그램이 Trap이라는 특수 명령어를 실행한다.
2. Trap이 걸리면 권한이 커널 모드로 올라가고 미리 정해 둔 Trap Handler로 점프한다.
3. OS가 커널 모드에서 요청을 처리한다.
4. 처리가 끝나면 Return-from-trap 명령어로 사용자 모드로 돌아온다.

:::note
왜 시스템 콜이 일반 함수 호출처럼 보일까?
C 코드의 `open()`은 겉보기엔 일반 함수 같지만 실제로는 C 라이브러리가 안에서 어셈블리 명령(`trap` 등)을 실행해 커널 경계를 넘는 작업을 대신 처리해 준다.
:::

### 3.3 트랩 테이블(Trap Table)

보안 관점에서 제일 중요한 제약은 사용자 코드가 커널 내부 어디로 점프할지 스스로 정할 수 없다는 점이다. 아무 주소로나 점프할 수 있으면 악성 코드가 커널을 그대로 장악해 버린다.

그래서 OS는 부팅할 때 트랩 테이블(Trap Table)을 미리 깔아 두고 하드웨어한테 "시스템 콜이나 예외가 나면 이 주소 코드를 실행해라" 하고 알려 둔다.

---

## 4. 문제점 2: 프로세스 간 전환(Switching Between Processes)

지금 CPU 코어 하나에서 프로세스 A의 사용자 코드가 돌고 있다. 다른 프로세스로 갈아타려면 커널이 코어 제어권을 다시 뺏어 와야 한다. 대체 무슨 계기로 되찾을까?

### 4.1 협조적(Cooperative) 방식

예전에는 프로세스가 알아서 주기적으로 `yield()` 시스템 콜을 불러 제어권을 넘겨줄 거라고 믿었다. 근데 프로세스가 무한 루프에 빠지면 재부팅 말고는 답이 없는 치명적인 구멍이 있다.

### 4.2 선점형(Preemptive) 방식: 타이머 인터럽트

OS가 확실하게 주도권을 쥐려고 꺼내 든 게 타이머 인터럽트(Timer Interrupt)다.

- 부팅할 때 OS가 타이머를 걸어 둔다.
- 수 밀리초마다 하드웨어가 인터럽트를 띄워 지금 돌던 프로세스를 멈춘다.
- 미리 등록해 둔 OS의 Interrupt Handler가 실행된다.
- 이렇게 OS가 주기적으로 CPU 제어권을 되찾는다.

### 4.3 컨텍스트 스위치(Context Switch)

OS가 제어권을 되찾았을 때 스케줄러가 지금 프로세스(A)에서 다른 프로세스(B)로 갈아타기로 정하면 컨텍스트 스위치가 일어난다.

1. 현재(A) 상태 저장: A의 범용 레지스터, PC 등을 A의 커널 스택(또는 구조체)에 저장한다.
2. 다음(B) 상태 복원: B의 커널 스택에서 레지스터 값을 꺼내 복원한다.
3. 스택 전환(Switch Stack): 커널 스택 포인터를 A에서 B로 바꾼다.
4. `return-from-trap`을 실행하면 B의 문맥으로 돌아가 B가 이어서 실행된다.

---

## 5. 한 장으로 흐름 잡기: LDE 타임라인

전체 흐름을 순서대로 묶으면 이렇다.

1. 부팅 (Kernel Mode): 트랩 테이블 초기화, 타이머 시작.
2. 프로세스 A 실행 (User Mode): `return-from-trap`으로 시작.
3. 타이머 인터럽트 (Timer Interrupt):
    - 하드웨어: A의 레지스터를 A의 커널 스택에 저장 → 커널 모드 진입 → Trap Handler로 점프.
    - OS (Trap Handler): 스케줄러가 B로 전환 결정.
    - OS (Switch): `switch()` 루틴이 A의 상태를 PCB에 저장하고 B의 상태를 복원.
4. 프로세스 B 실행 (User Mode): `return-from-trap`으로 B 실행 재개.

---

## 6. 실습: 비용 측정하기 (C Code)

이론으로만 보던 비용(Cost)을 실제 코드로 재 봤다.

### 6.1 시스템 콜 비용 측정 (`getpid`)

`getpid()`는 `trap` → `kernel` → `return-from-trap`을 거치는 가장 가벼운 시스템 콜 중 하나다.

```c
// syscall_cost.c

#define _GNU_SOURCE
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>

static inline uint64_t nsec_now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    // 초와 나노초를 합쳐서 반환
    return (uint64_t)ts.tv_sec * 1000000000ull + 
           (uint64_t)ts.tv_nsec;
}

int main(int argc, char **argv) {
    // 인자로 반복 횟수를 받음 (기본값: 10,000,000)
    const long iters = (argc > 1) ? atol(argv[1]) : 10000000L;
    volatile pid_t sink = 0; // 컴파일러 최적화 방지

    uint64_t t0 = nsec_now();
    for (long i = 0; i < iters; i++) {
        sink ^= getpid(); // 시스템 콜 반복 호출
    }
    uint64_t t1 = nsec_now();

    double avg = (double)(t1 - t0) / (double)iters;
    printf("iters=%ld, avg cost=%.2f ns\n", iters, avg);
    return 0;
}
```

![01. syscall_cost 실행](./images/01_syscall_cost_run.png)

### 6.2 컨텍스트 스위치 비용 측정 (Pipe Ping-Pong)

두 프로세스가 파이프로 데이터를 주고받으면서 강제로 `block`과 `unblock`을 반복하게 만들어 전환 비용을 잰다.

```c
// ctxswitch_pingpong.c

#define _GNU_SOURCE
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>
#include <sys/wait.h>

// 시간 측정 함수 (syscall_cost.c와 동일)
static inline uint64_t nsec_now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + 
           (uint64_t)ts.tv_nsec;
}

int main(int argc, char **argv) {
    const long rounds = (argc > 1) ? atol(argv[1]) : 100000L;

    int p2c[2], c2p[2]; // 부모->자식, 자식->부모 파이프
    if (pipe(p2c) != 0 || pipe(c2p) != 0) {
        perror("pipe");
        return 1;
    }

    pid_t pid = fork();
    if (pid < 0) {
        perror("fork");
        return 1;
    }

    if (pid == 0) {
        // Child Process
        close(p2c[1]); close(c2p[0]);
        char b;
        for (long i = 0; i < rounds; i++) {
            // 부모가 쓸 때까지 대기 (Context Switch 발생 지점)
            if (read(p2c[0], &b, 1) != 1) _exit(2);
            if (write(c2p[1], &b, 1) != 1) _exit(3);
        }
        _exit(0);
    }

    // Parent Process
    close(p2c[0]); close(c2p[1]);

    char b = 'x';
    uint64_t t0 = nsec_now();
    for (long i = 0; i < rounds; i++) {
        if (write(p2c[1], &b, 1) != 1) return 4;
        // 자식이 쓸 때까지 대기 (Context Switch 발생 지점)
        if (read(c2p[0], &b, 1) != 1) return 5;
    }
    uint64_t t1 = nsec_now();

    int st;
    waitpid(pid, &st, 0);

    // 한 라운드에 (A->B, B->A) 두 번의 전환이 발생함에 유의
    double avg = (double)(t1 - t0) / (double)(rounds * 2);
    printf("rounds=%ld, avg switch cost=%.2f ns\n", rounds, avg);
    return 0;
}
```

![02. ctxswitch 실행](./images/02_ctxswitch_run.png)

:::tip
정확하게 재려면 `taskset -c 0 ./ctxswitch_pingpong`처럼 특정 코어에 묶어 두고 돌리는 게 좋다.
:::

---

## 7. 마무리

이 장은 철저히 메커니즘(Mechanism)만 다뤘다. CPU를 어떻게 뺏어 오고 어떻게 돌려줄지 푸는 도구가 바로 Trap, Timer Interrupt, Context Switch다.

이제 남은 건 "그럼 누굴 먼저 돌릴 건가?" 하는 정책(Policy) 영역이다. 다음 글부터는 스케줄링 알고리즘으로 넘어간다.

## 용어 정리

- `Limited Direct Execution (LDE)`: 직접 실행으로 성능을 챙기고 OS 개입으로 제어권을 잡는 가상화 기법이다.
- `Trap` / `Return-from-trap`: 유저 모드랑 커널 모드를 오가는 핵심 명령어다.
- `Trap Table`: 부팅할 때 OS가 깔아 두는 핸들러 주소 목록이다(보안의 핵심).
- `Context Switch`: 레지스터와 스택을 갈아 끼워 실행 중인 프로세스를 바꾸는 작업이다.
