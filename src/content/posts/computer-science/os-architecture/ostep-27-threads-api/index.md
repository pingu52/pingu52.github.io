---
title: "[OSTEP] 27. Interlude: Thread API"
published: 2026-02-03 08:00:00
image: "./images/27_1.png"
description: "POSIX 스레드(Pthreads) API에서 스레드 생성·종료·락·조건 변수를 쓰는 법과 주의할 점을 정리했다."
tags: [OS, Linux, OSTEP, Concurrency, Pthreads, API]
category: "OS & Arch"
draft: false
---

앞 장에서 다룬 스레드를 실제 C 프로그램에서 쓰려면 POSIX Threads(Pthreads) 라이브러리를 꺼내 들게 된다. 스레드 생성과 종료 대기부터 락, 조건 변수까지 기본 API와 실수하기 쉬운 부분을 정리해 뒀다.

---

## 1. 스레드 생성 (Thread Creation)

스레드를 만들 때는 `pthread_create` 함수를 쓴다.

```c
#include <pthread.h>

int pthread_create(pthread_t *thread,
                   const pthread_attr_t *attr,
                   void *(*start_routine)(void *),
                   void *arg);
```

인자는 4개다.

1. `thread`: 새로 만든 스레드를 가리키는 `pthread_t` 포인터다.
2. `attr`: 우선순위나 스택 크기 같은 스레드 속성을 넘기는 자리다. 별다른 설정이 필요 없으면 그냥 `NULL`을 넣어 기본값을 쓴다.
3. `start_routine`: 스레드가 처음 실행할 함수다. `void *` 인자를 하나 받고 `void *`를 돌려주는 시그니처여야 한다.
4. `arg`: 그 함수에 넘겨줄 인자다.

근데 왜 굳이 `void *`를 쓸까?  
C에서 `void *`는 어떤 포인터 타입이든 담을 수 있다. 덕분에 인자든 반환값이든 타입에 묶이지 않고 포인터 형태로 넘길 수 있게 설계해 둔 거다. 물론 실제 코드에서는 부르는 쪽과 실행되는 함수가 같은 타입 규약을 맞춰 써야 안전하다.

---

## 2. 스레드 종료 대기 (Thread Completion)

스레드가 일을 끝낼 때까지 기다릴 때는 `pthread_join`을 부른다.

```c
int pthread_join(pthread_t thread, void **value_ptr);
```

1. `thread`: 끝나길 기다릴 대상 스레드다.
2. `value_ptr`: 스레드가 돌려준 값을 받아올 이중 포인터다. 반환값이 필요 없으면 그냥 `NULL`을 넘기면 된다.

**[주의] 스택 변수 반환 금지**  
스레드 함수 안에서 지역 변수(스택에 잡힌 변수)의 주소를 그대로 돌려주면 안 된다. 스레드가 끝나면 그 스택 프레임은 바로 무효가 된다. 받아 둔 포인터가 엉뚱한 메모리를 가리키게 되니 치명적인 버그로 직행한다. 값을 돌려주고 싶으면 `malloc`으로 힙에 할당하거나 아예 호출자가 들고 있는 메모리를 인자로 넘겨 거기에 결과를 쓰게 하는 편이 안전하다.

---

## 3. 락 (Locks)

임계 영역을 지키려면 상호 배제(Mutual Exclusion)를 해 주는 락이 필요하다. Pthreads에서는 이걸 `Mutex`라고 부른다.

### 초기화와 사용

락은 쓰기 전에 꼭 초기화부터 해야 한다.

```c
// 정적 초기화
pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;

// 동적 초기화 (실패 시 반환값 체크 필수)
#include <assert.h>

int rc = pthread_mutex_init(&lock, NULL);
assert(rc == 0);
```

쓰는 법은 단순하다. 임계 영역 앞에서 `lock`으로 잠그고 빠져나올 때 `unlock`으로 푼다.

```c
pthread_mutex_lock(&lock);
x = x + 1; // 임계 영역
pthread_mutex_unlock(&lock);
```

이미 다른 스레드가 락을 쥐고 있으면 `pthread_mutex_lock`을 부른 스레드는 락을 얻을 때까지 대기(Block)한다.

---

## 4. 조건 변수 (Condition Variables)

스레드끼리 신호(Signal)를 주고받아야 할 때가 있다. 어떤 조건이 맞을 때까지 기다려야 하는 상황이라면 조건 변수를 쓴다.

```c
int pthread_cond_wait(pthread_cond_t *cond, pthread_mutex_t *mutex);
int pthread_cond_signal(pthread_cond_t *cond);
```

### 올바른 사용 패턴

조건 변수는 꼭 **락(Mutex)과 같이** 써야 한다.

**대기하는 스레드 (Waiting Thread)**

```c
pthread_mutex_lock(&lock);
while (ready == 0) { // 반드시 while 루프 사용
    pthread_cond_wait(&cond, &lock);
}
pthread_mutex_unlock(&lock);
```

**신호를 보내는 스레드 (Signaling Thread)**

```c
pthread_mutex_lock(&lock);
ready = 1;
pthread_cond_signal(&cond);
pthread_mutex_unlock(&lock);
```

**핵심 포인트**

1. `pthread_cond_wait()`는 들고 있던 락을 원자적으로 풀면서 바로 잠든다. 다시 깨어날 때는 락을 잡은 상태로 돌아온다.
2. 대기 조건(`ready == 0`)은 `while` 루프 안에서 깨어날 때마다 다시 확인해야 한다. 깨어나 보니 조건이 아직 안 맞을 수도 있고 별다른 신호 없이 깨어나는 spurious wakeup도 생길 수 있다.

---

## 5. 컴파일 방법

Pthreads를 쓰는 코드는 컴파일할 때 `-pthread` 플래그를 붙여야 한다. 이 옵션 하나로 스레드 관련 컴파일 설정과 링크 설정이 같이 들어간다.

```bash
gcc -o main main.c -Wall -pthread
```

---

## 6. API 사용 가이드라인

책에서 강조하는 멀티 스레드 프로그래밍 조언 몇 가지다.

- **단순하게 유지하라 (Keep it simple)**: 락과 조건 변수가 얽히기 시작하면 버그도 같이 불어난다.
- **반환 값을 확인하라**: API 호출은 언제든 실패할 수 있으니 실패 경로를 빠뜨리지 말고 처리해야 한다.
- **스택 변수 주의**: 스레드 사이에서 로컬 변수(스택) 포인터를 오래 쥐고 있거나 밖으로 돌려주면 안 된다.
- **조건 변수 사용**: 단순 플래그를 바쁜 대기(spin)로 계속 찔러 보기보다 조건 변수로 재우고 깨우는 편이 안전하고 효율도 좋다.

---

## 7. 요약 (Summary)

운영체제가 내주는 스레드 API의 뼈대는 이 정도다.

- **생성 및 종료 대기**: `pthread_create`, `pthread_join`
- **락(Lock)**: `pthread_mutex_lock`, `pthread_mutex_unlock`으로 상호 배제 처리
- **조건 변수**: `pthread_cond_wait`, `pthread_cond_signal`로 대기와 순서 제어

겉보기엔 단순한 API지만 `while` 루프로 조건을 다시 확인한다거나 스택 포인터를 반환하지 않는 식의 디테일을 놓치면 치명적인 버그가 터진다. 다음 장부터는 이 도구들을 밑바닥에서 실제로 어떻게 구현하고 쓰는지 파고든다.

---

## 8. 용어 정리

- `POSIX Threads (Pthreads)`: UNIX 계열 시스템의 표준 스레드 API 라이브러리다.
- `Mutex (Mutual Exclusion)`: 임계 영역에 스레드 하나만 들어가도록 막아 주는 락 객체다.
- `Condition Variable`: 특정 조건이 맞을 때까지 스레드를 재워 두고(Wait) 조건이 만족되면 깨우는(Signal) 동기화 객체다.
- `Spurious Wakeup`: 조건 변수에서 기다리던 스레드가 별다른 신호 없이 깨어나는 현상이다. `while` 루프로 조건을 다시 검사해서 막아야 한다.
- `Thread-safe`: 멀티 스레드 환경에서 동시에 불려도 문제없이 돌아가는 코드나 라이브러리의 성질이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 27: Thread API](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-api.pdf)
