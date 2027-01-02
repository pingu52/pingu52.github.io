---
title: "[OSTEP] 31. Semaphores"
published: 2026-02-05 15:00:00
image: ""
description: "락과 조건 변수를 하나로 대신할 수 있는 세마포어의 원리와 쓰임새다. 이진 세마포어부터 생산자/소비자, 읽기/쓰기 락, 식사하는 철학자 문제까지 세마포어로 푸는 법을 정리했다."
tags: [OS, Linux, OSTEP, Concurrency, Semaphore]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 31장(Semaphores) 정리 노트다.

앞 장들에서는 락(Lock)과 조건 변수(Condition Variable)를 따로 써서 병행성 문제를 풀었다. 근데 Edsger Dijkstra는 아예 이 둘을 하나로 합쳐 쓸 수 있는 동기화 원시(primitive)인 **세마포어(Semaphore)** 를 내놨다. 세마포어 하나만으로 상호 배제도 되고 순서 제어도 된다. 기본 동작부터 생산자/소비자나 식사하는 철학자 같은 고전 문제 풀이까지 차례로 짚어 본다.

---

## 1. 세마포어의 정의

세마포어는 정수 값 하나를 들고 있는 객체다. 이 값을 건드리는 연산도 딱 두 개뿐이다.

- `sem_wait()`  (P 연산)
- `sem_post()`  (V 연산)

POSIX 세마포어는 보통 이렇게 초기화해서 쓴다.

```c
#include <semaphore.h>

sem_t s;
sem_init(&s, 0, 1);  // 3번째 인자가 초기 값
```

두 번째 인자 `pshared`가 `0`이면 같은 프로세스 안의 스레드끼리 공유하고 `0`이 아니면 프로세스 간에 공유한다.

세마포어에서는 세 번째 인자인 초기 값이 사실상 용도를 결정한다. 뒤에 나오는 예제들을 보면 초기 값 하나 바꿨을 뿐인데 역할이 확 달라지는 걸 바로 알 수 있다.

### 1.1 두 가지 핵심 연산

1. `sem_wait()`
   - 세마포어 값을 1 줄인다.
   - 줄인 값이 0보다 작으면 더 못 나아가니까 호출한 스레드를 재운다(sleep).

2. `sem_post()`
   - 세마포어 값을 1 늘린다.
   - 자고 있는 스레드가 있으면 그중 하나를 깨운다(wake).

머릿속에 그려 두기 좋은 직관적인 모델은 이렇다.

- 내부 값 `S`가 0 이상이면 자원이 남아 있다는 뜻이다.
- `S < 0`이면 기다리는 스레드가 있다는 뜻이고 대략 `$|S|$`개쯤 된다.

$$S < 0 \Rightarrow \text{waiting threads} \approx |S|$$

실제 구현에서는 음수 값을 밖으로 안 드러낼 수도 있다. 그래도 의미를 이해하는 모델로는 꽤 쓸 만하다.

---

## 2. 이진 세마포어

세마포어를 그냥 락처럼 쓰고 싶다면? 초기 값을 1로 두면 된다.

```c
sem_t m;
sem_init(&m, 0, 1);  // 초기값 1

sem_wait(&m);        // 락 획득
// 임계 영역 (Critical Section)
sem_post(&m);        // 락 해제
```

이렇게 0과 1 사이를 오가며 동작하는 세마포어를 이진 세마포어(binary semaphore)라고 부른다.

흐름을 따라가 보면 단순하다.

- 스레드 A가 `wait`를 부르면 값이 `1 -> 0`으로 바뀌면서 바로 진입한다.
- 뒤이어 스레드 B가 `wait`를 부르면 값이 더 내려가면서 잠든다.
- 스레드 A가 일을 끝내고 `post`를 부르면 값이 올라가고 기다리던 스레드 하나가 깨어난다.

---

## 3. 순서 제어용 세마포어

조건 변수로 짰던 join 패턴도 세마포어로 그대로 옮길 수 있다. 이때는 초기 값을 0으로 잡는다.

```c
sem_t s;
sem_init(&s, 0, 0);  // 초기값 0

void *child(void *arg) {
    printf("child\n");
    sem_post(&s);    // 완료 신호
    return NULL;
}

int main() {
    pthread_t c;
    Pthread_create(&c, NULL, child, NULL);

    sem_wait(&s);    // 자식이 끝날 때까지 대기
    printf("parent: end\n");
    return 0;
}
```

여기서 지키려는 불변식은 딱 하나다.

- 부모가 출력하는 parent: end는 항상 child 출력 뒤에 나와야 한다.

실행 순서로 적으면 이렇다.

$$child \prec parent$$

근데 부모가 먼저 `wait`를 부르든 자식이 먼저 `post`를 부르든 결과는 똑같다. 초기 값을 0으로 두면 자식이 먼저 `post`를 치고 빠져도 값이 1로 남는다. 세마포어 자체가 완료 사실을 기억해 두는 셈이다.

---

## 4. 생산자/소비자 문제

유한 버퍼 문제(Bounded Buffer Problem)도 세마포어로 깔끔하게 풀린다. 보통 세마포어 세 개를 둔다.

- `empty`: 빈 슬롯 수, 초기값 `MAX`
- `full`: 채워진 슬롯 수, 초기값 `0`
- `mutex`: 버퍼 접근 상호 배제, 초기값 `1`

버퍼 상태는 항상 아래 불변식을 만족한다.

$$0 \le full \le MAX$$
$$0 \le empty \le MAX$$
$$full + empty = MAX$$

### 4.1 구현 예시

```c
void *producer(void *arg) {
    for (int i = 0; i < loops; i++) {
        sem_wait(&empty);   // 빈 공간 확보
        sem_wait(&mutex);   // 버퍼 상호 배제

        put(i);

        sem_post(&mutex);
        sem_post(&full);    // 채워짐 알림
    }
    return NULL;
}

void *consumer(void *arg) {
    for (int i = 0; i < loops; i++) {
        sem_wait(&full);    // 데이터 대기
        sem_wait(&mutex);   // 버퍼 상호 배제

        int tmp = get();

        sem_post(&mutex);
        sem_post(&empty);   // 빈 공간 알림

        printf("%d\n", tmp);
    }
    return NULL;
}
```

### 4.2 주의점: 교착 상태를 피하는 획득 순서

여기서 제일 중요한 규칙은 락(`mutex`)을 먼저 잡은 채로 조건(`empty/full`)을 기다리지 말아야 한다는 거다.

- 생산자가 `mutex`부터 잡은 채로 `empty`에서 잠들면 소비자는 `mutex`를 못 얻어서 `get()`을 부를 수 없다.
- 그대로 둘 다 꼼짝 못 하는 **교착 상태(deadlock)** 에 빠진다.

그래서 위 코드처럼 항상 이 순서를 지켜야 한다.

- 생산자: `empty -> mutex`
- 소비자: `full -> mutex`

---

## 5. 읽기/쓰기 락

읽기/쓰기 락은 여러 스레드가 동시에 읽는 건 허용하되 쓰기만 단독으로 돌게 만드는 구조다.

아이디어는 간단하다.

- 공유 카운터 `readers`로 지금 읽고 있는 스레드 수를 센다.
- 첫 번째 리더가 들어올 때 `writelock`을 잠가 writer 진입을 막는다.
- 마지막 리더가 빠져나갈 때 `writelock`을 풀어 준다.

```c
typedef struct _rwlock_t {
    sem_t lock;       // readers 변수 보호
    sem_t writelock;  // writer 제어
    int  readers;     // 현재 리더 수
} rwlock_t;

void rwlock_acquire_readlock(rwlock_t *rw) {
    sem_wait(&rw->lock);
    rw->readers++;
    if (rw->readers == 1)         // 첫 리더가 writer를 막음
        sem_wait(&rw->writelock);
    sem_post(&rw->lock);
}

void rwlock_release_readlock(rwlock_t *rw) {
    sem_wait(&rw->lock);
    rw->readers--;
    if (rw->readers == 0)         // 마지막 리더가 writer를 풀어줌
        sem_post(&rw->writelock);
    sem_post(&rw->lock);
}
```

읽기 비중이 높은 워크로드에서는 성능이 꽤 좋아진다. 다만 리더가 끊임없이 들어오면 writer가 영영 차례를 못 얻는 기아(starvation) 문제가 생길 수 있다.

---

## 6. 식사하는 철학자 문제

철학자 5명이 원탁에 앉아 있고 양옆 포크 두 개를 다 집어야 식사할 수 있다는 고전 문제다.

교착 상태는 아주 뻔한 타이밍에 터진다.

- 철학자 전원이 동시에 왼쪽 포크를 집는다.
- 각자 오른쪽 포크가 비기를 기다린다.
- 순환 대기(circular wait)가 만들어지면서 진행이 멈춘다.

### 6.1 해결책: 순환 대기 깨기

의외로 해법은 단순하다. 딱 한 명만 포크 집는 순서를 반대로 바꾸면 순환 대기가 깨진다. 마지막 철학자만 오른쪽 포크부터 집게 만든 코드다.

```c
void get_forks(int p) {
    if (p == 4) {
        sem_wait(&forks[right(p)]);
        sem_wait(&forks[left(p)]);
    } else {
        sem_wait(&forks[left(p)]);
        sem_wait(&forks[right(p)]);
    }
}
```

의존성 그래프에서 화살표 방향 하나만 뒤집어 사이클을 끊는 전형적인 방식이다.

---

## 7. 스레드 조절

세마포어 초기 값을 `N`으로 잡아 두면 특정 구역에 동시에 들어갈 수 있는 스레드 수를 `N`개로 딱 묶어 둘 수 있다. 이걸 throttling이라고 부른다.

- 메모리를 많이 먹는 작업이 한꺼번에 과도하게 몰리지 않게 막는다.
- 소켓이나 디스크 요청 같은 외부 자원이 폭주하지 않게 제어한다.

```c
sem_t throttle;
sem_init(&throttle, 0, N);

sem_wait(&throttle);
// 제한하고 싶은 구역
sem_post(&throttle);
```

---

## 8. 요약

세마포어 하나면 락과 조건 변수 역할을 다 해낼 수 있다.

- 제일 먼저 신경 써야 할 건 초기 값 설정이다.
  - 락: `1`
  - 순서 제어: `0`
  - 스레드 조절: `N`
- 생산자/소비자, 읽기/쓰기 락, 식사하는 철학자 같은 고전 문제도 비교적 간결하게 풀린다.
- 대신 획득 순서를 한 번만 꼬아도 교착 상태가 바로 터지고 필요 이상으로 스레드를 깨우면 성능도 떨어진다. 코드를 쓰기 전에 불변식과 획득 순서부터 먼저 잡아 두는 습관이 중요하다.

---

## 9. 용어 정리

- `Semaphore`: 정수 값 하나를 들고 있으며 `wait`와 `post` 연산으로만 다루는 동기화 객체다.
- `Binary Semaphore`: 값이 0과 1 중심으로 움직이며 락과 같은 역할을 하는 세마포어다.
- `Counting Semaphore`: 임의의 정수 값을 들고 자원의 개수를 세거나 동시 진입 수를 제한할 때 쓴다.
- `Producer/Consumer Problem`: 유한 버퍼를 사이에 두고 생산자와 소비자가 데이터를 주고받는 문제다.
- `Reader-Writer Lock`: 여러 읽기 작업은 동시에 허용하고 쓰기 작업만 배타적으로 처리하는 락이다.
- `Dining Philosophers Problem`: 한정된 자원을 두고 경쟁할 때 생길 수 있는 교착 상태를 다루는 고전 문제다.
- `Throttling`: 동시에 도는 스레드 수를 제한해서 시스템 자원을 보호하는 기법이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 31: Semaphores](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-sema.pdf)
