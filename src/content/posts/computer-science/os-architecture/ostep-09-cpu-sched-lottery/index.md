---
title: "[OSTEP] 09. 비례 배분 스케줄링(Proportional Share): Lottery와 CFS"
published: 2026-01-20
image: "./images/9_1.png"
description: "공정성(Fairness)에 초점을 맞춘 비례 배분(Proportional Share) 스케줄러 정리 노트다. 추첨 스케줄링(Lottery Scheduling), 보폭 스케줄링(Stride Scheduling), CFS(Completely Fair Scheduler)의 동작 원리와 수식을 정리했다."
tags: [OS, Linux, OSTEP, Scheduling, Lottery, CFS]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 9장(Scheduling: Proportional Share)을 읽고 정리한 노트다.

앞 장의 MLFQ까지는 반환 시간과 응답 시간을 줄이는 데 초점이 있었다. 비례 배분(Proportional Share) 스케줄러는 아예 관점이 다르다. 각 작업이 정해진 몫만큼 CPU 시간을 제대로 받아 가고 있는지가 기준이다.

---

## 1. 추첨 스케줄링 (Lottery Scheduling)

비례 배분을 구현하는 제일 직관적이고 오래된 아이디어가 추첨(Lottery)이다. (Waldspurger & Weihl, 1994)

### 1.1 기본 개념: 티켓(Tickets)

티켓(Ticket)은 각 작업이 가져가야 할 자원의 몫(Share)을 뜻한다.

- 전체 티켓 100장 가운데 프로세스 A에 75장, B에 25장을 나눠 준다.
- 그럼 A는 75%, B는 25% 확률로 CPU를 잡는다.

스케줄러는 매 타임 슬라이스마다 복권 뽑듯 숫자를 하나 무작위로 고르고 그 티켓을 든 프로세스를 돌린다.

### 1.2 한계: 짧은 기간의 불공정성

확률에 기댄다는 게 약점이다. 추첨 횟수가 쌓일수록 실제 비율은 목표인 75:25에 가까워진다. 근데 실행 시간이 짧으면 추첨 자체를 몇 번 못 해서 한쪽이 CPU를 훨씬 많이 가져가는 일이 생길 수 있다.

![Figure 9.2 Lottery Fairness Study](./images/9_2.png)
*Figure 9.2: 작업 길이가 짧을수록(좌측) 공정성이 낮고 길수록(우측) 1에 수렴한다.*

---

## 2. 보폭 스케줄링 (Stride Scheduling)

"굳이 랜덤을 써서 불확실성을 떠안을 필요가 있나?"라는 의문에서 나온 결정론적(Deterministic) 방식이다.

### 2.1 보폭(Stride)과 패스(Pass)

프로세스마다 티켓 수에 반비례하는 보폭(Stride) 값을 둔다. 티켓이 많을수록 보폭이 작아진다.

$$Stride = \frac{\text{Large Constant}}{\text{Tickets}}$$

- **Pass**: 지금까지 프로세스가 이동한 거리(CPU 사용량)다.
- **알고리즘**: 지금 시점에 Pass 값이 제일 작은 프로세스를 골라 돌리고 끝나면 그 프로세스의 Pass에 Stride를 더한다.

![Figure 9.3 Stride Scheduling Trace](./images/9_3.png)
*Figure 9.3: 보폭 스케줄링의 정확한 실행 순서*

### 2.2 장단점

- **장점**: 매번 정확한 비율로 CPU를 나눠 준다. 실행 기간이 짧아도 공정성이 깨지지 않는다.
- **단점**: 전역 상태(Global State)를 따로 관리해야 한다. 새 프로세스가 중간에 끼어들 때 Pass 값을 얼마로 잡아야 할지(그냥 0으로 두면 CPU를 독점해 버린다) 같은 까다로운 문제가 따라붙는다.

---

## 3. 리눅스 CFS (Completely Fair Scheduler)

현대 리눅스의 기본 스케줄러인 CFS는 비례 배분을 아주 효율적으로 구현한 사례다. 티켓 대신 vruntime(가상 실행 시간)을 쓴다.

### 3.1 기본 동작: vruntime

- 모든 프로세스가 각자 `vruntime`을 갖는다.
- 프로세스가 도는 동안 `vruntime`이 실제 실행 시간만큼 올라간다.
- CFS는 매번 `vruntime`이 제일 작은 프로세스를 다음에 돌린다.

말 그대로 "제일 덜 돌아간 녀석"부터 골라 균형(Fairness)을 맞추는 구조다.

### 3.2 가중치와 타임 슬라이스 (Weight & Time Slice)

CFS는 우선순위(Unix `nice` 값)를 가중치(Weight)로 바꿔서 계산한다. 우선순위가 높은 프로세스일수록 타임 슬라이스를 더 많이 받아야 한다. 그래서 목표 응답 주기(`sched_latency`)를 각 프로세스의 가중치 비율대로 쪼개 나눠 준다.

$$time\_slice_k = \frac{weight_k}{\sum_{i=0}^{n-1} weight_i} \cdot sched\_latency$$

예를 들어 A의 가중치가 3, B의 가중치가 1이고 `sched_latency`가 48ms라면 각각 이만큼씩 받는다.

- A는 $$\frac{3}{4} \times 48 = 36ms$$
- B는 $$\frac{1}{4} \times 48 = 12ms$$

### 3.3 vruntime의 증가 속도

여기에 한 가지 장치가 더 있다. 가중치가 높은 프로세스는 `vruntime`이 천천히 올라가도록 조절한다. 그래야 스케줄러 눈에 "아직 덜 돌았네" 하고 걸려서 더 자주 뽑힌다.

$$vruntime_i = vruntime_i + \frac{weight_0}{weight_i} \cdot runtime_i$$

- `weight_0`: 기본 가중치 (nice 0일 때의 값, 보통 1024)
- `runtime_i`: 실제 CPU를 쓴 시간

분모에 있는 가중치(`weight_i`)가 클수록 더해지는 값이 작아지니까 `vruntime`도 그만큼 느리게 커진다.

### 3.4 효율적인 자료구조: Red-Black Tree

프로세스가 수없이 많을 때 `vruntime`이 제일 작은 녀석을 리스트에서 매번 뒤지면 느리다. 그래서 CFS는 레드-블랙 트리(Red-Black Tree)를 쓴다.

![Figure 9.5 CFS Red-Black Tree](./images/9_5.png)
*Figure 9.5: vruntime을 키(Key)로 정렬된 레드-블랙 트리 구조*

제일 왼쪽 노드(Min vruntime)를 꺼내는 데 $$O(1)$$, 다시 끼워 넣는 데 $$O(\log N)$$밖에 안 들어 효율이 높다.

---

## 4. 요약 (Summary)

비례 배분(Fair Share) 스케줄러 세 가지의 차이는 딱 이렇게 갈린다.

1. **Lottery Scheduling**: 무작위성(Randomness)과 티켓으로 단순하고 유연하게 몫을 나누지만 실행 기간이 짧으면 불공정해질 수 있다.
2. **Stride Scheduling**: 결정론적 방식이라 비율은 정확하게 맞지만 새 작업이 중간에 들어올 때 처리가 까다롭다.
3. **Linux CFS**: vruntime과 RB-Tree로 공정성·효율성·확장성을 함께 챙긴 현대 리눅스 스케줄러다. 가중치 공식으로 타임 슬라이스와 vruntime 증가 속도까지 정교하게 조절한다.

---

## 5. 용어 정리

- `비례 배분(Proportional Share)`: 반환·응답 시간 최적화보다 각 작업에 정해진 비율만큼 CPU를 나눠 주는 데 초점을 둔 스케줄링이다.
- `티켓(Ticket)`: 프로세스가 받아야 할 자원의 몫을 표현하는 추상 단위다.
- `보폭(Stride)`: 티켓 수의 역수다. 보폭 스케줄링에서 프로세스가 한 번 돌 때마다 Pass에 더해지는 값이다.
- `vruntime(Virtual Runtime)`: CFS에서 쓰는 가상 실행 시간이다. 우선순위(Weight)가 높을수록 실제 시간보다 느리게 올라간다.
- `sched_latency`: CFS가 모든 프로세스를 한 번씩 돌려 보는 목표 주기다.
- `Red-Black Tree`: CFS가 실행 대기 중인 프로세스들을 vruntime 순으로 정렬해 관리하는 균형 이진 탐색 트리 자료구조다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 9: Scheduling: Proportional Share](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched-lottery.pdf)
