---
title: "[OSTEP] 30. Condition Variables"
published: 2026-02-04 22:00:00
image: ""
description: "락만으로 풀기 어려운 스레드 대기 문제를 다루는 조건 변수의 개념과 wait, signal, broadcast 사용법을 정리했다."
tags: [OS, Linux, OSTEP, Concurrency, Synchronization]
category: "OS & Arch"
draft: false
---

앞 장들에서는 락(Lock)으로 상호 배제(Mutual Exclusion)를 지키는 쪽에 집중했다. 근데 스레드가 어떤 조건(predicate)이 참이 될 때까지 기다려야 하는 상황이면 락만으로는 부족하다. 조건이 안 맞을 때 스레드를 재우고(sleep) 조건이 채워지면 깨우는(wake) 장치가 따로 필요하다.

그 역할을 맡는 게 **조건 변수(Condition Variable)** 다. 대기(wait)와 신호(signal)를 어떻게 맞물려 써야 안전한지 정리해 뒀다.

---

## 1. 조건 변수의 개념

스레드가 다음 단계로 넘어가기 전에 어떤 조건이 맞는지 먼저 확인해야 할 때가 많다. 부모 스레드가 자식 스레드 작업이 끝나길 기다리는 join이 대표적이다. 여기서 공유 변수를 계속 쳐다보며 스핀(spin)으로 버티면 CPU 시간만 태우고 설계를 조금만 삐끗해도 영원히 못 빠져나오는 버그가 난다.

조건 변수를 쓰면 이 흐름이 깔끔해진다.

- **wait()**: 조건이 안 맞으면 스레드가 스스로 잠들어(condition wait queue로) 기다린다.
- **signal() / broadcast()**: 다른 스레드가 상태를 바꾼 뒤 기다리던 스레드 하나(`signal`) 또는 전부(`broadcast`)를 깨운다.

여기서 헷갈리지 말아야 할 포인트가 있다.

- 조건 변수 자체는 조건이 맞길 기다리는 스레드들을 모아 두는 큐 역할이다.
- 진짜 조건은 `done == 1`, `count > 0`, `bytesLeft >= size` 같은 **공유 상태 변수 + 불리언 표현식**이다.

### 1.1 주요 인터페이스

POSIX 스레드(Pthreads)에서 자주 쓰는 함수는 세 가지다.

```c
int pthread_cond_wait(pthread_cond_t *c, pthread_mutex_t *m);
int pthread_cond_signal(pthread_cond_t *c);
int pthread_cond_broadcast(pthread_cond_t *c);
```

눈여겨볼 부분은 `pthread_cond_wait()`가 **mutex를 같이 받는다**는 점이다.

- `wait()`는 mutex가 잠긴 상태에서 불러야 한다.
- 안쪽에서 **mutex 해제 + 대기열 진입 + 잠들기**를 한 덩어리로 처리한다.
- 깨어날 때는 mutex를 다시 잡은 상태로 돌아온다.

덕분에 잠들기 직전에 신호를 놓쳐 버리는 경쟁 상태를 피할 수 있다.

---

## 2. 부모-자식 스레드 대기 (Join 문제)

물론 `pthread_join()`이 이미 따로 있긴 하다. 그래도 조건 변수로 join을 직접 짜 보면 올바른 사용 패턴이 머리에 딱 들어온다.

### 2.1 올바른 구현 패턴

조건 변수를 쓸 때는 항상 이 3개가 한 세트로 따라다닌다.

- **상태 변수(state variable)**: `done` 같은 실제 조건 값
- **mutex**: 상태 변수 접근을 지키는 락
- **condition variable**: 조건이 맞을 때까지 재우고 깨우는 큐

부모 스레드(대기):

```c
Pthread_mutex_lock(&m);
while (done == 0)
    Pthread_cond_wait(&c, &m);
Pthread_mutex_unlock(&m);
```

자식 스레드(상태 변경 + 신호):

```c
Pthread_mutex_lock(&m);
done = 1;
Pthread_cond_signal(&c);
Pthread_mutex_unlock(&m);
```

### 2.2 핵심 규칙

1. **상태 변수는 필수**
   - `signal()`만 던져서는 안 된다.
   - 자식이 먼저 `signal()`을 불렀을 때 기다리던 스레드가 없으면 신호는 그냥 흩어진다. 그 뒤 늦게 `wait()`를 부른 부모는 영영 못 깨어날 수 있다. 상태 변수가 이미 끝났다는 사실(`done`)을 남겨 두어야 한다.

2. **락은 필수**
   - 부모가 `done == 0`을 보고 막 `wait()`로 들어가려는 찰나에 자식이 끼어들어 `done = 1; signal()`을 실행해 버리면 부모는 신호를 놓친 채 그대로 잠들 수 있다.
   - `wait()`가 락 해제와 잠들기를 한 번에 묶어 주고 상태 변수 접근도 락으로 감싸기 때문에 이 레이스를 막을 수 있다.

3. **조건 확인은 while**
   - 깨어났다고 조건이 무조건 참은 아니다.
   - 반드시 `while` 루프로 감싸서 조건을 다시 확인해야 한다.

실전 팁을 하나 덧붙이면 `signal()`도 가급적 락을 잡은 채 부르는 편이 안전하다. 상태 변수를 바꾼 뒤 같은 락 안에서 `signal()`까지 호출하면 상태 변화와 신호의 짝이 코드에서 바로 보이고 실수도 줄어든다.

---

## 3. 생산자/소비자 문제 (Producer/Consumer, Bounded Buffer)

생산자 여럿이 버퍼에 데이터를 넣고 소비자 여럿이 꺼내 가는 대표적인 동기화 문제다. 버퍼가 비었거나 꽉 찼을 때 알아서 잠들어야 하니 락만으로는 풀리지 않는다.

### 3.1 Mesa semantics와 while 루프

대부분의 시스템에서 `signal()`은 상태가 바뀌었을지도 모른다는 **힌트** 정도다. 깨어난 스레드가 바로 CPU를 잡는다는 보장도 없고 막상 실행될 때 조건이 여전히 참이라는 보장도 없다(Mesa semantics).

그래서 무조건 이렇게 쓰는 게 안전하다.

```c
while (count == 0)                 // if가 아니라 while
    Pthread_cond_wait(&fill, &mutex);
```

게다가 구현이나 스케줄링 상황에 따라 신호 없이 깨어나는 **spurious wakeup**도 생길 수 있다. 방어 차원에서도 `while` 재확인은 필수다.

### 3.2 단일 조건 변수로는 부족한 이유

버퍼가 비어 있는 상태와 가득 찬 상태는 아예 다른 조건이다. 이걸 조건 변수 하나로 뭉뚱그려 놓으면 소비자가 `signal()`을 보냈을 때 엉뚱하게 다른 소비자를 깨워 버리는 일이 벌어진다. 깨어난 소비자는 꺼낼 게 없어 다시 잠들고 운이 나쁘면 스레드 전부가 잠들어 꼼짝 못 하는 상태에 빠질 수 있다.

### 3.3 해결책: 두 개의 조건 변수

그래서 보통 조건 변수를 2개로 나눈다.

- `empty`: 생산자가 기다리는 조건(버퍼에 빈 칸이 생길 때)
- `fill`: 소비자가 기다리는 조건(버퍼에 데이터가 들어올 때)

단일 슬롯(1-entry) 버퍼를 제대로 짜면 이런 모양이 된다.

```c
// Producer
Pthread_mutex_lock(&mutex);
while (count == 1)                 // 가득 찼으면 대기
    Pthread_cond_wait(&empty, &mutex);

put(i);                            // count, buffer 상태 변경
Pthread_cond_signal(&fill);        // 소비자 깨우기
Pthread_mutex_unlock(&mutex);
```

```c
// Consumer
Pthread_mutex_lock(&mutex);
while (count == 0)                 // 비었으면 대기
    Pthread_cond_wait(&fill, &mutex);

tmp = get();                       // count, buffer 상태 변경
Pthread_cond_signal(&empty);       // 생산자 깨우기
Pthread_mutex_unlock(&mutex);
```

슬롯이 여러 개(`MAX`)인 버퍼로 넓히더라도 조건만 `count == MAX`와 `count == 0`으로 바꾸면 그대로 통한다.

---

## 4. 포함 조건 (Covering Conditions)

근데 누구를 깨워야 할지 딱 집어내기 애매한 경우도 있다. 메모리 할당기에 이런 대기가 걸려 있는 상황을 생각해 볼 수 있다.

- A: `allocate(100)` 대기
- B: `allocate(10)` 대기
- C: `free(50)` 호출 후 `signal()` 한 번

여기서 `signal()`이 하필 A를 깨우면 A는 조건이 안 맞아 다시 잠든다. 정작 진행할 수 있는 B는 계속 잠든 채로 남을 수 있다.

### 4.1 해결책: broadcast

이럴 때는 `signal()` 대신 `pthread_cond_broadcast()`를 쓴다.

- `broadcast`는 기다리고 있는 스레드를 전부 깨운다.
- 깨어난 스레드들은 각자 락을 잡고 조건을 다시 확인한다.
- 조건이 맞는 스레드만 넘어가고 나머지는 다시 잠든다.

이런 방식을 포함 조건(covering condition)이라고 부른다. 쓸데없이 깨어나는 스레드가 생길 수는 있지만 누구를 깨워야 할지 알기 어려운 상황에서는 가장 안전하고 확실한 해법이다.

---

## 5. 요약

병행 프로그래밍에서 조건 변수는 락과 세트로 늘 따라다니는 도구다.

1. 조건 변수는 조건을 기다리는 스레드를 재우고 깨우는 큐다. 실제 조건은 상태 변수와 불리언 표현식으로 만든다.
2. `wait()`와 `signal()`은 상태 변수를 보호하는 같은 mutex로 묶어 써야 안전하다.
3. `wait()`는 무조건 `while`로 감싸서 조건을 다시 확인한다(Mesa semantics + spurious wakeup).
4. 생산자/소비자 문제에서는 `empty`와 `fill`처럼 서로 다른 조건을 별도 CV로 나눠야 꼬이지 않는다.
5. 누구를 깨워야 할지 애매한 포함 조건 상황에서는 `broadcast`가 가장 단순하고 안전한 선택이다.

---

## 6. 용어 정리

- `Condition Variable (조건 변수)`: 스레드가 특정 조건이 참이 될 때까지 잠들어(sleep) 기다리게 해 주는 동기화 객체다.
- `Wait`: 락을 풀고 스레드를 재우는 연산이다. 깨어날 때 다시 락을 잡는다.
- `Signal`: 대기 중인 스레드 중 하나를 깨우는 연산이다.
- `Broadcast`: 대기 중인 스레드를 전부 깨우는 연산이다.
- `Mesa Semantics`: `signal`은 힌트에 가까워서 깨어난 스레드가 실제로 돌 때 조건이 여전히 참이라는 보장이 없다는 뜻이다.
- `Spurious Wakeup (허위 기상)`: 신호가 없었는데도 스레드가 깨어나는 현상이다. `while` 루프로 막아야 한다.
- `Covering Condition (포함 조건)`: 어떤 스레드를 깨워야 할지 모를 때 모든 스레드를 다 깨워 스스로 조건을 확인하게 하는 기법이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 30: Condition Variables](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-cv.pdf)
