---
title: "[OSTEP] 29. Lock-based Concurrent Data Structures"
published: 2026-02-04 16:00:00
image: ""
description: "락을 써서 스레드 안전(Thread-safe)하면서도 성능을 챙기는 자료구조 설계를 정리했다. 근사 카운터, 동시성 큐, 해시 테이블 구현 전략을 다룬다."
tags: [OS, Linux, OSTEP, Concurrency, DataStructure]
category: "OS & Arch"
draft: false
---

앞 장에서 락(Lock)의 원리와 구현을 훑었으니 이제 실제 자료구조에 얹어 볼 차례다. 그냥 락만 붙이면 스레드 안전(Thread-safe)은 챙길 수 있어도 속도가 뚝 떨어진다.

핵심 질문은 하나다. **락을 넣으면서도 병렬 성능을 어떻게 지킬 수 있을까?**

---

## 1. 병행 카운터 (Concurrent Counters)

일단 제일 단순한 카운터부터 뜯어본다.

### 1.1 단순한 방식: 거대한 락 하나

제일 만만한 방법은 카운터 전체를 큰 락 하나로 감싸는 거다.

```c
void increment(counter_t *c) {
    Pthread_mutex_lock(&c->lock);
    c->value++;
    Pthread_mutex_unlock(&c->lock);
}
```

정확성은 깔끔하게 맞지만 확장성(Scalability)이 형편없다. 코어 수가 늘어도 빨라지긴커녕 락 경쟁 때문에 오히려 확 느려질 수 있다.

### 1.2 해결책: 근사 카운터 (Approximate Counter, Sloppy Counter)

이 병목을 풀려고 나온 아이디어가 **근사 카운터(approximate counter)** 다. 논리적 카운터 하나를 둘로 쪼개서 관리한다.

- **로컬 카운터(Local Counters)**: CPU마다 따로 두는 카운터
- **글로벌 카운터(Global Counter)**: 전체 합을 모아 두는 공유 카운터
- 락도 두 종류로 나뉜다.
  - CPU별 로컬 락
  - 글로벌 락

돌아가는 방식은 단순하다.

1. 스레드는 지금 자신이 돌고 있는 CPU의 로컬 카운터만 올린다.  
   같은 CPU 위에서도 여러 스레드가 번갈아 돌 수 있으니 로컬 카운터도 로컬 락으로 보호한다.
2. 로컬 값이 임계값 `S`에 닿으면 그때 글로벌 락을 잡는다.  
   - 글로벌 카운터에 로컬 값을 보태고  
   - 로컬 값은 0으로 초기화한다.

여기서 트레이드오프가 바로 갈린다.

- `S`를 작게 잡으면 글로벌 값이 실제 값에 가까워지지만 글로벌 락을 자주 건드려 성능이 떨어진다.
- `S`를 크게 잡으면 대부분 로컬에서만 끝나서 빨라지는 대신 글로벌 값이 한참 늦게 따라온다.

글로벌 카운터 오차는 최대 대략 **CPU 개수 × S** 정도까지 벌어질 수 있다. 모든 로컬 락과 글로벌 락을 정해진 순서로 싹 잡으면 정확한 값을 읽을 수야 있지만 그러면 애써 챙긴 확장성이 다시 무너진다.

---

## 2. 병행 연결 리스트 (Concurrent Linked Lists)

다음은 연결 리스트다. 삭제 같은 연산은 빼고 삽입(insert)과 조회(lookup) 위주로 짚어 본다.

### 2.1 기본 접근: 단일 락

가장 기본은 리스트 전체에 락 하나를 거는 방식이다.

근데 여기서 의외로 제어 흐름 때문에 버그가 잘 난다. 단순하게 짜 놓으면 `malloc()` 실패 같은 드문 분기에서도 unlock을 꼭 챙겨야 하는데 이런 예외 경로에서 해제를 빼먹기 쉽다. 락을 쓰는 코드는 애초에 반환 경로를 단순하게 잡아 두는 습관이 필요하다.

### 2.2 개선: 락 범위 최소화 + 단일 반환 경로

실전에서 바로 써먹기 좋은 손질은 두 가지다.

- insert에서는 `malloc()`이 스레드 안전하다고 보고 락 바깥에서 먼저 호출해 임계 영역을 줄인다.
- lookup에서는 성공이든 실패든 같은 경로로 빠져나가게 묶어서 락 해제를 빠뜨릴 여지를 없앤다.

```c
// Insert: malloc은 락 밖에서, 공유 리스트 갱신만 락으로 보호
int List_Insert(list_t *L, int key) {
    node_t *new = malloc(sizeof(node_t));
    if (new == NULL) return -1;
    new->key = key;

    Pthread_mutex_lock(&L->lock);
    new->next = L->head;
    L->head = new;
    Pthread_mutex_unlock(&L->lock);
    return 0;
}

// Lookup: 단일 반환 경로로 정리
int List_Lookup(list_t *L, int key) {
    int rv = -1;
    Pthread_mutex_lock(&L->lock);
    node_t *curr = L->head;
    while (curr) {
        if (curr->key == key) { rv = 0; break; }
        curr = curr->next;
    }
    Pthread_mutex_unlock(&L->lock);
    return rv;
}
```

### 2.3 확장성 시도: Hand-over-hand locking

리스트 병렬성을 끌어올려 보겠다고 자주 거론되는 기법이 **hand-over-hand locking(lock coupling)** 이다. 노드마다 락을 따로 두고 순회할 때 다음 노드 락을 잡은 뒤 현재 노드 락을 푸는 식이다.

말만 들으면 여러 스레드가 동시에 훑고 지나갈 수 있을 것 같은데 막상 돌려 보면 노드마다 락을 잡고 푸는 비용이 너무 크다. 단일 락보다 오히려 느린 경우가 흔하다. 꼭 필요하다면 일정 노드마다 락을 거는 하이브리드 방식을 떠올려 볼 수도 있다.

---

## 3. 병행 큐 (Concurrent Queues)

큐도 큰 락 하나로 감쌀 수 있지만 락을 쪼개 동시성을 높인 설계가 훨씬 잘 알려져 있다.

### 3.1 마이클-스콧 큐의 핵심 아이디어

Michael and Scott이 제안한 큐는 딱 두 가지 장치로 승부를 본다.

1. **두 개의 락**  
   - `Enqueue`는 `Tail` 락만 잡는다.  
   - `Dequeue`는 `Head` 락만 잡는다.  
   - 서로 다른 락을 건드리니 삽입과 삭제가 동시에 돌아갈 수 있다.

2. **더미 노드(Dummy Node)**  
   - 초기화할 때 빈 노드를 하나 끼워 넣어 `head`와 `tail`이 같은 곳을 가리키게 둔다.  
   - 이 더미 노드 덕분에 경계 조건이 깔끔해지고 `head` 쪽 작업과 `tail` 쪽 작업을 떼어 놓을 수 있다.

```c
void Queue_Enqueue(queue_t *q, int value) {
    node_t *tmp = malloc(sizeof(node_t));
    tmp->value = value;
    tmp->next = NULL;

    Pthread_mutex_lock(&q->tail_lock);
    q->tail->next = tmp;
    q->tail = tmp;
    Pthread_mutex_unlock(&q->tail_lock);
}

int Queue_Dequeue(queue_t *q, int *value) {
    Pthread_mutex_lock(&q->head_lock);
    node_t *tmp = q->head;
    node_t *new_head = tmp->next;
    if (new_head == NULL) {
        Pthread_mutex_unlock(&q->head_lock);
        return -1; // empty
    }
    *value = new_head->value;
    q->head = new_head;
    Pthread_mutex_unlock(&q->head_lock);
    free(tmp); // 이전 더미 또는 소비된 헤드 정리
    return 0;
}
```

실무에서도 자주 쓰이는 구조지만 큐가 비었을 때 기다리거나 꽉 찼을 때 멈추는 동작까지 넣으려면 락만으로는 안 된다. 거기서 다음 장의 조건 변수가 이어진다.

---

## 4. 병행 해시 테이블 (Concurrent Hash Table)

해시 테이블은 생김새 자체가 락을 쪼개기 좋아서 병행성을 높이기 수월하다.

### 4.1 버킷별 락으로 분할

테이블 전체에 락 하나를 거는 대신 **버킷(각 연결 리스트)마다 락을 따로 둔다.**

```c
int Hash_Insert(hash_t *H, int key) {
    return List_Insert(&H->lists[key % BUCKETS], key);
}

int Hash_Lookup(hash_t *H, int key) {
    return List_Lookup(&H->lists[key % BUCKETS], key);
}
```

서로 다른 버킷으로 떨어지는 연산은 락이 겹치지 않아서 동시에 갱신이 몰려도 확장성이 잘 나온다.

다만 여기서 다룬 건 리사이즈를 안 하는 단순한 형태다. 리사이즈까지 지원하려면 재해싱과 버킷 교체, 그 과정 전체를 동기화하는 설계가 따로 붙어야 한다.

---

## 5. 요약 (Summary)

락을 쪼갤 때는 임계 구역 크기랑 락을 푸는 경로를 같이 봐야 한다.

- **락과 제어 흐름을 조심하라**  
  return이나 에러 경로, 예외 분기에서 unlock을 빼먹는 버그가 정말 흔하다. 가능하면 락을 잡고 푸는 지점을 줄이고 단일 반환 경로로 묶는 편이 낫다.

- **동시성이 많다고 항상 더 빠르지 않다**  
  hand-over-hand locking처럼 이론상 동시성은 늘었는데 락 오버헤드가 더 커지면 오히려 느려진다. 결국 둘 다 짜 보고 직접 재 보는 게 확실하다.

- **조기 최적화를 피하라**  
  우선 큰 락 하나로 맞게 돌아가게 만든 뒤 성능 병목이 실제로 보일 때만 잘게 쪼갠다.

자료구조별 패턴만 추려 두면 이렇다.

- **카운터**: 로컬 카운터 + 글로벌 카운터, 임계값 `S`로 정확성과 성능 조절
- **리스트**: 단일 락이 기본이고 실전에서는 임계 영역 축소와 제어 흐름 단순화가 핵심
- **큐**: head/tail 락 분리 + 더미 노드로 경계 조건 단순화
- **해시 테이블**: 버킷별 락 분할로 확장성 확보

다음 장에서는 큐나 버퍼가 비었을 때 스레드를 재우고 깨우는 **조건 변수(Condition Variable)** 로 넘어간다.

---

## 6. 용어 정리

- `Thread-safe`: 멀티 스레드 환경에서도 문제없이 돌아가는 성질이다.
- `Approximate Counter, Sloppy Counter`: 로컬 카운터를 따로 둬 락 경쟁을 줄이고 일정 주기로 글로벌 카운터에 합치는 기법이다.
- `Threshold S`: 로컬 값을 글로벌로 옮기는 기준치다. 정확성과 성능 사이의 트레이드오프를 결정한다.
- `Hand-over-hand locking, lock coupling`: 리스트를 순회할 때 다음 노드 락을 잡은 뒤 현재 노드 락을 푸는 방식이다.
- `Coarse-grained Lock`: 자료구조 전체를 큰 락 하나로 감싸는 방식이다. 짜기 쉽지만 병렬성이 낮다.
- `Fine-grained Lock`: 자료구조를 잘게 나눠 여러 락으로 보호하는 방식이다. 병렬성은 올라가지만 오버헤드와 복잡도가 같이 커질 수 있다.
- `Dummy Node`: 큐에서 경계 조건을 단순하게 만들려고 넣어 두는 초기 노드다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 29: Lock-based Concurrent Data Structures](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-locks-usage.pdf)
