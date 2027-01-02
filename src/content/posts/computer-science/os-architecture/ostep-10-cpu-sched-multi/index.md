---
title: "[OSTEP] 10. 멀티프로세서 스케줄링 (Multiprocessor Scheduling)"
published: 2026-01-21 14:00:00
image: "./images/10_1.png"
description: "싱글 코어에서 멀티 코어로 넘어오며 생기는 캐시 일관성·동기화 문제와 SQMS·MQMS 스케줄링 기법을 정리했다. 리눅스 스케줄러(O(1), CFS)에 깔린 아이디어까지 다룬다."
tags: [OS, Linux, OSTEP, Scheduling, Multiprocessor]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 10장(Multiprocessor Scheduling (Advanced))을 읽고 정리한 노트다.

앞 장까지는 CPU가 하나뿐인 환경을 전제로 SJF, RR, MLFQ, Lottery 같은 스케줄링을 다뤘다. 근데 요즘 싱글 코어 CPU를 쓰는 환경은 거의 없다.

CPU가 여러 개(Multicore)로 늘어나면 기존 스케줄러를 그대로 가져다 쓸 수 있을까? "코어가 많으니 그냥 일을 나눠 돌리면 되지"라고 넘기기엔 하드웨어 제약과 성능 문제가 꽤 복잡하게 얽혀 있다.

---

## 1. 배경: 멀티프로세서 환경의 하드웨어 이슈

멀티프로세서 스케줄링을 보려면 하드웨어 구조가 싱글 코어와 뭐가 달라졌는지부터 짚어야 한다. 핵심은 캐시(Cache)다.

### 1.1 캐시 일관성 (Cache Coherence)

![Figure 10.2 Two CPUs With Caches](./images/10_2.png)
*Figure 10.2: 두 개의 CPU가 메모리를 공유하지만 캐시는 따로 가진 구조*

CPU마다 자기만의 L1, L2 캐시가 붙어 있다. CPU 1이 메모리 주소 A의 값을 읽어 수정하면 CPU 1 캐시에는 최신 값이 들어가지만 메인 메모리와 CPU 2 캐시에는 옛날 값(Stale Data)이 그대로 남는다.

이 상태에서 CPU 2가 A를 읽으면 어긋난 값을 보게 된다. 그래서 하드웨어 쪽에서 버스 스누핑(Bus Snooping) 같은 방식으로 모든 캐시 값을 맞춰 주는 캐시 일관성을 유지한다.

### 1.2 동기화 (Synchronization)

OS 커널이나 앱이 작업 큐 같은 공유 데이터를 건드릴 때 여러 CPU가 동시에 들어가면 데이터가 깨질 수 있다. 이걸 막으려고 락(Lock)을 건다. 근데 CPU 수가 늘어날수록 락을 차지하려는 경쟁(Contention)이 심해져 성능이 떨어진다.

### 1.3 캐시 친화성 (Cache Affinity)

프로세스 A가 CPU 1에서 돌고 났다면 CPU 1 캐시에는 A가 쓰던 데이터가 잔뜩 올라와 있다(Warm Cache). 다음 차례에 A를 CPU 2로 옮겨 버리면 CPU 2는 메모리에서 데이터를 처음부터 다시 불러와야 해서 느려진다. 그래서 스케줄러는 되도록 같은 프로세스를 원래 돌던 CPU에 붙여 두려 하는데 이걸 캐시 친화성이라고 부른다.

---

## 2. 정책 1: SQMS (Single Queue Multiprocessor Scheduling)

제일 단순한 발상은 기존 싱글 코어 스케줄러를 그냥 재활용하는 거다. 모든 작업을 글로벌 큐(Single Queue) 하나에 넣어 두고 여러 CPU가 거기서 작업을 꺼내 돌린다.

### 장점

- **단순함**: MLFQ 같은 기존 싱글 프로세서용 스케줄러를 거의 그대로 갖다 쓸 수 있다.
- **로드 밸런싱(Load Balancing)**: 모든 CPU가 큐 하나를 같이 쓰니까 특정 CPU만 놀고 있는 일이 안 생긴다.

### 단점

1. **확장성(Scalability) 부족**: CPU가 전부 큐 하나에 달려드니 락 경쟁(Lock Contention)이 심해진다. 코어를 늘려도 성능이 그만큼 안 따라온다.
2. **캐시 친화성(Affinity) 나쁨**: 작업이 이 CPU 저 CPU로 계속 옮겨 다닌다(Ping-pong Effect). 캐시 효과를 전혀 못 본다.

![SQMS Cache Affinity Issue](./images/sqms_trace.png)
*SQMS의 문제점: 작업(A~E)들이 CPU를 고정하지 못하고 계속 옮겨 다닌다.*

*Affinity Mask 같은 기법으로 캐시 친화성 문제는 어느 정도 완화할 수 있지만 큐 하나를 공유하는 락 경쟁 자체는 남는다.*

---

## 3. 정책 2: MQMS (Multi-Queue Multiprocessor Scheduling)

SQMS의 확장성 문제를 풀려고 나온 방식이 MQMS다. CPU마다 자기만의 큐(Queue)를 따로 두고 작업이 들어오면 특정 CPU 큐에 배정한다.

### 장점

- **확장성(Scalability) 좋음**: 각 CPU가 자기 큐만 들여다보니 글로벌 락 경쟁이 없어진다.
- **캐시 친화성(Affinity) 좋음**: 작업이 한 번 들어간 큐에 머물며 같은 CPU에서 계속 돌아 캐시 효율이 좋다.

### 단점: 로드 불균형 (Load Imbalance)

대신 뚜렷한 약점이 하나 있다. 운이 나쁘면 어떤 CPU 큐는 텅 비어 있는데 다른 CPU 큐에만 작업이 몰릴 수 있다.

![MQMS Load Imbalance](./images/mqms_imbalance.png)
*MQMS의 문제점: CPU 1은 바쁜데(B, D) CPU 0은 할 일이 없어 놀고 있다.*

이 불균형을 풀기 위해 워크 스틸링(Work Stealing) 기법을 쓴다.

#### 해결책: 워크 스틸링 (Work Stealing)

놀고 있는 CPU가 바쁜 CPU 큐를 슬쩍 엿보고(peek) 작업이 많이 쌓여 있으면 일부를 가져오는 방식이다.

- 너무 자주 엿보면 -> 오버헤드가 커진다.
- 너무 안 엿보면 -> 로드 불균형이 오래 남는다.

결국 "얼마나 자주 훔쳐볼지" 정하는 게 튜닝의 핵심이다.

---

## 4. 리눅스의 접근 (Linux Schedulers)

현대 리눅스 스케줄러는 대부분 MQMS 구조 위에서 발전했다.

- **O(1) Scheduler**: CPU마다 우선순위 배열을 따로 둬 확장성을 챙기고 대화형 성능에 초점을 맞췄다.
- **CFS (Completely Fair Scheduler)**: 현재 리눅스 기본 스케줄러다. 역시 멀티 큐 구조를 쓰면서 vruntime으로 결정론적인 공정성을 맞춘다.
- **BFS**: 특이하게 단일 큐(SQMS)로 돌아가 데스크탑 환경의 복잡도를 낮추려 시도한 스케줄러다.

---

## 5. 요약 (Summary)

멀티프로세서 스케줄링에서는 확장성과 캐시 효율, 구현 단순성 사이에서 트레이드오프가 생긴다.

| 정책 | 구조 | 장점 | 단점 |
| :--- | :--- | :--- | :--- |
| **SQMS** | 단일 큐 공유 | 구현 단순, 자동 로드 밸런싱 | **락 경쟁(확장성 X)**, 캐시 친화성 낮음 |
| **MQMS** | CPU별 개별 큐 | **확장성 우수**, 캐시 친화성 높음 | **로드 불균형**, 워크 스틸링 구현 복잡 |

"완벽한 스케줄러는 없다"는 말은 멀티 코어에서도 그대로 통한다. 서버용인지 데스크탑용인지 시스템 성격에 맞춰 알맞은 트레이드오프를 골라야 한다.

---

## 6. 용어 정리

- `캐시 일관성(Cache Coherence)`: 여러 CPU 캐시에 올라간 같은 주소의 데이터가 항상 같은 값을 유지하게 맞추는 하드웨어 메커니즘이다.
- `버스 스누핑(Bus Snooping)`: 각 캐시가 버스를 지켜보며 메모리 변경 사항을 알아채는 기술이다.
- `캐시 친화성(Cache Affinity)`: 프로세스를 원래 돌던 CPU에서 계속 실행해 캐시 적중률(Hit Rate)을 높이려는 성질이다.
- `SQMS (Single Queue Multiprocessor Scheduling)`: 모든 작업을 글로벌 큐 하나에서 꺼내 쓰는 방식이다.
- `MQMS (Multi-Queue Multiprocessor Scheduling)`: CPU마다 별도 큐를 두고 작업을 나눠 관리하는 방식이다.
- `워크 스틸링(Work Stealing)`: MQMS에서 로드 불균형을 줄이려고 한가한 CPU가 바쁜 CPU의 작업을 빼 오는 기법이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 10: Multiprocessor Scheduling (Advanced)](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched-multi.pdf)
