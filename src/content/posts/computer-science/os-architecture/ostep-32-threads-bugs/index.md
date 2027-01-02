---
title: "[OSTEP] 32. Common Concurrency Problems"
published: 2026-02-05 17:00:00
image: "./images/32_7.png"
description: "실제 애플리케이션에서 자주 터지는 병행성 버그 유형(원자성 위반, 순서 위반)과 교착 상태(Deadlock)의 조건, 그리고 네 가지 예방 전략을 정리했다."
tags: [OS, Linux, OSTEP, Concurrency, Deadlock, Debugging]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 32장(Common Concurrency Problems) 정리 노트다.

병행 프로그래밍이 어렵다는 건 누구나 안다. 근데 막상 실제 현장에서 어떤 버그가 자주 터지는지 체계적으로 뜯어본 자료는 생각보다 드물다.

OSTEP 32장은 Lu 등이 MySQL, Apache, Mozilla, OpenOffice 같은 오픈소스 앱의 실제 버그를 분석한 연구를 인용하면서 병행성 버그를 크게 두 갈래로 나눈다.

- **비교착(Non-deadlock) 버그**: 교착 상태가 아닌 대부분의 병행성 버그
- **교착(Deadlock) 버그**: 락이나 자원 대기가 사이클을 이루면서 영원히 멈춰 버리는 버그

전체 병행성 버그 중에서는 비교착 버그가 더 큰 비중을 차지했다.

---

## 1. 비교착 버그 (Non-deadlock Bugs)

Lu의 연구에서 비교착 버그는 대표적으로 원자성 위반(Atomicity Violation)과 순서 위반(Order Violation) 두 패턴이 많이 나왔다.

### 1.1 원자성 위반 (Atomicity Violation)

원자성 위반은 한 덩어리로 실행돼야 할 코드 구간 사이에 다른 스레드가 끼어들면서(interleaving) 가정 자체가 깨지는 버그다. 전형적인 꼴이 검사 후 사용(check-then-use) 패턴이다.

문제 코드(MySQL 예시):

```c
// Thread 1
if (thd->proc_info) {
    // 이 사이에 다른 스레드가 끼어들 수 있음
    fputs(thd->proc_info, ...);
}

// Thread 2
thd->proc_info = NULL;
```

Thread 1이 `proc_info != NULL`을 막 확인한 직후에 Thread 2가 `proc_info = NULL`로 덮어 버리면? Thread 1은 `fputs()`에서 NULL 포인터를 역참조하다 크래시가 날 수 있다.

해법은 의외로 단순하다. 검사와 사용을 하나의 임계 영역으로 묶어서 직렬화(serialize)하면 된다.

```c
pthread_mutex_t proc_info_lock = PTHREAD_MUTEX_INITIALIZER;

// Thread 1
pthread_mutex_lock(&proc_info_lock);
if (thd->proc_info) {
    fputs(thd->proc_info, ...);
}
pthread_mutex_unlock(&proc_info_lock);

// Thread 2
pthread_mutex_lock(&proc_info_lock);
thd->proc_info = NULL;
pthread_mutex_unlock(&proc_info_lock);
```

실전에서 원자성 위반을 볼 때 짚어 둬야 할 포인트는 두 가지다.

- 변수 하나짜리 코드라도 검사 → 사용이 떨어져 있으면 그 틈이 바로 취약 지점이 된다.
- 보통 락을 추가해서 풀지만 그 변수를 건드리는 모든 경로가 똑같은 락 규약을 지켜야 의미가 있다.

### 1.2 순서 위반 (Order Violation)

순서 위반은 두 스레드 사이에 당연히 먼저 끝나야 할 작업의 순서가 강제되지 않아서 터진다. 예를 들어 Thread 2는 Thread 1이 초기화를 끝냈다고 믿고 돌아가는데 스케줄링이 꼬이면 그 전제가 그대로 깨진다.

문제 코드:

```c
// Thread 1
void init() {
    mThread = PR_CreateThread(mMain, ...);
}

// Thread 2
void mMain(...) {
    mState = mThread->State; // mThread가 아직 NULL이면 크래시
}
```

이럴 땐 초기화 완료 순서를 동기화로 딱 못 박아 둬야 한다. 조건 변수나 세마포어를 쓰는 게 정석이다.

```c
pthread_mutex_t mtLock = PTHREAD_MUTEX_INITIALIZER;
pthread_cond_t  mtCond = PTHREAD_COND_INITIALIZER;
int mtInit = 0;

// Thread 1
void init() {
    mThread = PR_CreateThread(mMain, ...);

    pthread_mutex_lock(&mtLock);
    mtInit = 1;
    pthread_cond_signal(&mtCond);
    pthread_mutex_unlock(&mtLock);
}

// Thread 2
void mMain(...) {
    pthread_mutex_lock(&mtLock);
    while (mtInit == 0)
        pthread_cond_wait(&mtCond, &mtLock);
    pthread_mutex_unlock(&mtLock);

    mState = mThread->State;
}
```

여기서도 핵심 패턴은 명확하다.

- 순서 위반은 상태 변수(state)와 wait/signal 조합으로 푼다.
- 조건 검사는 꼭 `while`로 다시 확인해야 한다(Mesa semantics + spurious wakeup).

---

## 2. 교착 상태 (Deadlock)

교착 상태는 스레드들이 서로 상대가 쥔 자원을 기다리면서 영원히 못 나아가는 상태다. 제일 단순한 형태는 락 두 개를 서로 반대 순서로 잡는 패턴이다.

![Figure 32.6 - Simple deadlock example (deadlock.c)](./images/32_6.png)

*Figure 32.6: 두 스레드가 `L1`, `L2`를 교차 순서로 잡으면 교착 상태가 생길 수 있다.*

Figure 32.6을 코드로 옮기면 이렇게 생긴다.

```c
// Thread 1
pthread_mutex_lock(L1);
pthread_mutex_lock(L2);

// Thread 2
pthread_mutex_lock(L2);
pthread_mutex_lock(L1);
```

어떤 실행에서는 운 좋게 스쳐 지나가기도 한다. 근데 특정 인터리빙에 걸리면 둘 다 두 번째 락 앞에서 멈춰 교착에 빠진다. 의존성 그래프로 그려 보면 상황이 훨씬 또렷해진다.

![Figure 32.7 - Deadlock dependency graph](./images/32_7.png)

*Figure 32.7: 의존성 그래프에서 락/자원 대기 관계가 사이클을 만들면 교착 상태가 생긴다.*

의존성 그래프를 $G=(V,E)$ 로 두고 간선 $a \rightarrow b$ 를 a가 b의 락이나 자원을 기다리는 관계로 정의해 보면 교착 상태는 $G$ 안에 사이클(cycle)이 생길 때 나타난다고 볼 수 있다.

### 2.1 교착 상태의 필요조건 (Coffman Conditions)

교착 상태는 아래 네 조건이 한꺼번에 맞물릴 때 터진다.

1. **상호 배제(Mutual Exclusion)**: 자원을 배타적으로 점유한다.
2. **점유 및 대기(Hold-and-Wait)**: 자원을 쥔 채로 다른 자원을 기다린다.
3. **비선점(No Preemption)**: 남이 가진 자원을 강제로 못 뺏는다.
4. **순환 대기(Circular Wait)**: 기다리는 관계가 사이클을 이룬다.

논리식으로 줄이면 딱 한 줄이다.

$$
Deadlock \iff ME \land HW \land NP \land CW
$$

다시 말해 네 조건 중 **하나라도 깨면** 교착 상태는 애초에 안 생긴다.

---

## 3. 교착 상태 예방 (Deadlock Prevention)

예방 전략은 모두 똑같은 원리에서 출발한다. Coffman 조건 네 개 중 하나를 일부러 깨는 거다.

### 3.1 순환 대기 예방: 락 순서 정하기 (Lock Ordering)

현장에서 제일 실용적이고 자주 쓰는 방법은 락 획득 순서를 정해 두는 거다.

- 무조건 `L1 → L2` 순서로만 잡게 만들면 사이클이 생길 여지가 없다.
- 시스템이 복잡해지면 전체 순서(total ordering) 대신 부분 순서(partial ordering)를 설계하기도 한다.

근데 락 여러 개를 인자로 받는 함수는 호출하는 쪽에서 순서를 뒤집어 넘길 수 있어 까다롭다. 이럴 땐 락 주소값으로 순서를 강제하는 요령이 꽤 쓸 만하다.

```c
void do_something(pthread_mutex_t *m1, pthread_mutex_t *m2) {
    if (m1 == m2) return; // 동일 락이면 특별 처리

    if (m1 > m2) { // 주소 큰 것부터(또는 반대로) 일관되게
        pthread_mutex_lock(m1);
        pthread_mutex_lock(m2);
    } else {
        pthread_mutex_lock(m2);
        pthread_mutex_lock(m1);
    }

    // ... critical section ...

    pthread_mutex_unlock(m1);
    pthread_mutex_unlock(m2);
}
```

락 순서는 결국 사람이 지켜야 하는 규약이다. 어디 한 군데서라도 어긋나면 교착이 다시 열리니까 코드베이스가 커질수록 문서화하고 리뷰에서 꼼꼼히 챙기는 게 중요해진다.

### 3.2 점유 및 대기 예방: 한 번에 모두 획득하기

점유 및 대기 조건을 깨려면 필요한 락을 한 번에 원자적으로 다 잡으면 된다. 전역 prevention 락으로 락 획득 구간 전체를 감싸는 방식이 대표적이다.

```c
pthread_mutex_lock(&prevention);
pthread_mutex_lock(L1);
pthread_mutex_lock(L2);
// ...
pthread_mutex_unlock(&prevention);
```

다만 단점이 뚜렷하다.

- 병행성이 확 떨어진다.
- 어떤 락이 필요한지 미리 다 알아야 해서 캡슐화나 모듈성과 부딪힌다.

### 3.3 비선점 예방: trylock으로 후퇴(back off)하기

`pthread_mutex_trylock()`을 쓰면 두 번째 락을 못 잡았을 때 이미 쥔 락을 그냥 풀고 다시 시도할 수 있다.

```c
top:
pthread_mutex_lock(L1);
if (pthread_mutex_trylock(L2) != 0) {
    pthread_mutex_unlock(L1);
    // livelock 완화를 위해 랜덤/지수 backoff를 두는 것이 일반적
    goto top;
}
```

교착은 피할 수 있지만 양쪽이 계속 서로 양보만 하다 제자리걸음하는 라이브락(livelock)에 빠질 수 있다. 실무에서는 랜덤 딜레이나 exponential backoff를 같이 붙여서 완화한다.

### 3.4 상호 배제 예방: 락 없는(lock-free) 접근

제일 근본적인 방법은 락 자체를 없애서 상호 배제 조건이 성립하지 않게 만드는 거다. CAS를 쓰는 lock-free 설계가 대표적이다.

CAS 정의:

```c
int CompareAndSwap(int *addr, int expected, int newv) {
    if (*addr == expected) {
        *addr = newv;
        return 1; // success
    }
    return 0; // failure
}
```

CAS로 짠 원자적 증가 코드:

```c
void AtomicIncrement(int *value, int amount) {
    int old, newv;
    do {
        old  = *value;
        newv = old + amount;
    } while (CompareAndSwap(value, old, newv) == 0);
}
```

락이 없으니 교착은 원천 차단된다. 대신 구현 난이도가 확 올라가고 livelock이나 기아 같은 다른 진행 실패 가능성은 여전히 남는다. 실제로 쓸 만한 자료구조를 lock-free로 완성하려면 따져야 할 게 훨씬 많다.

---

## 4. 회피와 탐지 (Avoidance and Detection)

### 4.1 회피 (Avoidance)

각 스레드가 어떤 락을 필요로 하는지 미리 다 알고 있다면 스케줄러가 교착 안 나게 실행 순서를 배치할 수 있다. 은행원 알고리즘 계열이 여기 들어간다.

근데 범용 OS나 일반 앱에서는 전역적인 락 요구량(lock demand)을 미리 정확히 알기가 어려워서 실용성이 떨어진다. 게다가 회피를 넣으면 병행성이 줄어들어 성능 손해로 이어지는 경우도 적지 않다.

### 4.2 탐지와 복구 (Detect and Recover)

아예 교착을 원천 봉쇄하지 않고 일단 허용한 뒤 주기적으로 찾아내는 방식도 있다.

- 자원(락) 대기 그래프를 그려 놓고 사이클이 있는지 검사한다.
- 사이클이 잡히면 스레드나 트랜잭션을 끊거나 재시작해서 복구한다.

데이터베이스 시스템이 대표적이다. 교착이 자주 안 터지고 복구 비용을 감당할 수 있는 환경이라면 꽤 현실적인 선택지다.

---

## 5. 요약 (Summary)

- 비교착 버그는 실무에서 흔하고 그중에서도 원자성 위반과 순서 위반 패턴 비중이 크다.
  - 원자성 위반: check-then-use 구간을 락으로 묶어 직렬화한다.
  - 순서 위반: 상태 변수와 조건 변수/세마포어로 실행 순서를 강제한다.
- 교착은 네 조건이 동시에 맞물릴 때 터지며
  $$
  Deadlock \iff ME \land HW \land NP \land CW
  $$
  이 중 하나만 깨도 예방할 수 있다.
- 현실에서 제일 손에 잡히는 방어선은 역시 락 순서 규약(lock ordering)을 세우고 지키는 거다.
- lock-free나 새로운 병행 모델은 가능성은 크지만 보통 복잡도가 높아 널리 쓰기는 어렵다.

병행 프로그램을 처음부터 완벽하게 짜기는 쉽지 않다. 우선 단순한 동기화로 정확성부터 잡고 원자성·순서 위반이 나기 쉬운 구간을 패턴별로 점검하면서 락 순서 규약으로 교착 가능성을 줄여 가는 쪽이 가장 현실적이다.

---

## 6. 용어 정리

- `Non-deadlock bug (비교착 버그)`: 교착 상태가 아닌 병행성 버그다. 원자성 위반과 순서 위반이 대표적이다.
- `Atomicity Violation (원자성 위반)`: 원자적으로 돌아가야 할 코드 구간이 인터리빙으로 깨지는 버그다.
- `Order Violation (순서 위반)`: 스레드 사이에 필요한 실행 순서가 강제되지 않아 생기는 버그다.
- `Deadlock (교착 상태)`: 둘 이상의 스레드가 서로 상대의 자원을 기다리며 무한 대기에 빠지는 상태다.
- `Coffman Conditions`: 교착이 생기기 위한 네 가지 필요조건(상호 배제, 점유 및 대기, 비선점, 순환 대기)이다.
- `Livelock (라이브락)`: 스레드들이 실행은 계속하는데 충돌 회피만 반복하느라 실제 진전이 없는 상태다.
- `Lock-free / Wait-free`: 락 없이(또는 모든 연산이 유한 단계 안에 끝나도록) 동기화를 달성하는 설계 철학이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 32: Common Concurrency Problems](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-bugs.pdf)
- Lu et al., Learning from Mistakes: A Comprehensive Study on Real World Concurrency Bug Characteristics, ASPLOS 2008
- Coffman et al., System Deadlocks, ACM Computing Surveys, 1971
