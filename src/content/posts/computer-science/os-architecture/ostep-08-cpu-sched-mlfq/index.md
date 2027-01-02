---
title: "[OSTEP] 08. 스케줄링: 멀티 레벨 피드백 큐(Multi-Level Feedback Queue(MLFQ))"
published: 2026-01-19 18:00:00
image: "./images/8_1.png"
description: "MLFQ(Multi-Level Feedback Queue) 정리 노트다. 작업 길이를 미리 모르는 상태에서 반환 시간과 응답 시간을 함께 잡는 구조와 기아(Starvation)·게이밍(Gaming) 문제를 풀어 가는 규칙을 다룬다."
tags: [OS, Linux, OSTEP, Scheduling, MLFQ]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 8장(Scheduling: The Multi-Level Feedback Queue)을 읽고 정리한 노트다.

앞 장에서 SJF·STCF는 짧은 작업부터 끝내 반환 시간을 줄이고 RR은 CPU를 번갈아 나눠 줘 응답 시간을 줄인다는 차이를 확인했다. 근데 실제 OS는 작업이 얼마나 오래 돌지 미리 알 수 없다. 이 조건에서 반환 시간과 응답 시간을 둘 다 챙기려면 어떤 작업을 먼저 골라야 할까?

---

## 1. 핵심 질문: 정보 없이 스케줄링하기

이상적인 스케줄러가 맞춰야 할 조건은 세 가지다.

1. 짧은 작업(Interactive Job)은 빨리 돌려서 응답 시간(Response Time)을 줄이고 싶다. (RR처럼)
2. 긴 작업(CPU-bound Job)은 완료 시점을 당겨 반환 시간(Turnaround Time)을 최적화하고 싶다. (SJF처럼)
3. 단, OS는 작업이 짧은지 긴지 미리 알 수 없다.

MLFQ(Multi-Level Feedback Queue)는 이 문제를 과거 행동(History)으로 푼다. 작업이 지금까지 CPU를 어떻게 썼는지 보고 앞으로 어떻게 굴러갈지 짐작하는 방식이다.

---

## 2. MLFQ의 기본 구조와 규칙

MLFQ는 이름 그대로 우선순위(Priority)가 다른 큐를 여러 개(Multi-Level Queue) 둔다.

![Figure 8.1 MLFQ Example](./images/8_1.png)
*Figure 8.1: MLFQ의 기본 구조*

### 기본 규칙 (Basic Rules)

- **Rule 1**: 우선순위가 높은 작업(A)이 낮은 작업(B)보다 먼저 실행된다. (`Pri(A) > Pri(B)`)
- **Rule 2**: 우선순위가 같으면 RR(Round Robin) 방식으로 번갈아 실행된다.

높은 우선순위 큐가 비어야 아래 큐 작업이 차례를 얻는 구조다. 그럼 각 작업의 우선순위는 어떻게 정할까?

### 우선순위 조정 (Priority Adjustment)

MLFQ는 새 작업이 들어오면 일단 "짧은 작업일 거다"라고 보고 최상위 우선순위를 준다. 그러다 실제로 돌려 봤는데 CPU를 오래 잡아먹으면 우선순위를 한 칸씩 깎는다.

![Figure 8.2 Long-running Job Over Time](./images/8_2.png)
*Figure 8.2: 긴 작업은 시간이 갈수록 아래 큐로 떨어진다*

- **Rule 3**: 작업이 시스템에 처음 들어오면 가장 높은 우선순위(Top Queue)에 둔다.
- **Rule 4 (초기 버전)**:
  - 할당된 타임 슬라이스(Time Slice)를 끝까지 다 쓰면 우선순위를 낮춘다(강등).
  - 타임 슬라이스를 다 쓰기 전에 I/O 등으로 CPU를 넘겨주면 우선순위를 그대로 유지한다.

![Figure 8.3 Along Came An Interactive Job](./images/8_3.png)
*Figure 8.3: 긴 작업(검은색) 실행 중 짧은 작업(회색)이 들어오면 높은 우선순위에서 빨리 처리된다 (SJF 근사)*

이렇게 두면 짧은 작업은 위쪽 큐에서 금방 끝나고 나가 버린다. 반대로 긴 작업은 조금씩 아래 큐로 밀려 내려간다. 작업 길이를 미리 몰라도 SJF를 꽤 비슷하게 흉내 내는 셈이다.

---

## 3. 문제점과 해결책

근데 이 기본 규칙만 굴리면 큰 문제가 두 가지 터진다.

### 3.1 문제 1: 기아 상태 (Starvation)

시스템에 짧은 대화형 작업(Interactive Job)이 계속 쏟아져 들어오면 어떻게 될까?
Rule 1 때문에 스케줄러는 매번 최상위 큐부터 작업을 꺼낸다. 위쪽 큐가 마르지 않으면 아래 큐에 내려간 긴 작업은 아예 CPU를 못 잡는 기아(Starvation) 상태에 빠진다.

#### 해결책: 주기적인 우선순위 상향 (Priority Boost)

일정 주기마다 모든 작업을 아예 최상위 큐로 끌어올려 버리면 풀린다.

![Figure 8.4 Priority Boost](./images/8_4.png)
*Figure 8.4: (좌) 부스트 없음 - 긴 작업(검은색) 기아 상태 / (우) 부스트 있음 - 주기적으로 실행된다*

- **Rule 5 (Priority Boost)**: 일정 시간 **S**가 지나면 시스템의 모든 작업을 최상위 큐로 옮긴다.

이 규칙 하나로 두 가지 문제가 같이 해결된다.

1. 긴 작업도 주기적으로 CPU를 잡을 기회를 얻는다 (기아 해결).
2. 원래 CPU 위주로 돌다가 중간에 대화형으로 성격이 바뀐 작업도 다시 높은 우선순위를 되찾을 수 있다.

### 3.2 문제 2: 스케줄러 속이기 (Gaming the Scheduler)

초기 Rule 4에는 뻔한 허점이 하나 있다.
*"타임 슬라이스를 다 쓰기 전에 양보하면 우선순위 유지"*

타임 슬라이스가 10ms인데 어떤 악의적인 프로그램이 딱 9.9ms만 쓰고 0.1ms짜리 I/O를 계속 걸면 어떻게 될까? CPU를 거의 독점하면서도 매번 타임 슬라이스를 다 안 쓴 셈이 돼 최상위 큐에 눌러앉아 있을 수 있다. 이런 꼼수를 게이밍(Gaming)이라 부른다.

#### 해결책: 더 나은 측정 (Better Accounting)

한 번의 타임 슬라이스만 볼 게 아니라 각 단계에서 쓴 CPU 시간을 누적해서 따져야 한다.

![Figure 8.5 Gaming Tolerance](./images/8_5.png)
*Figure 8.5: (좌) 게이밍 허용 - 꼼수 쓰는 작업(회색)이 CPU 독점 / (우) 게이밍 방지 - 총 사용량을 채우면 강등된다*

- **Rule 4 (개정판)**: 해당 단계에서 할당된 CPU 시간의 총합(Allotment)을 다 쓰면 I/O를 했든 안 했든 우선순위를 낮춘다.

이제 중간에 I/O를 끼워 넣어도 결국 할당량을 채우는 순간 아래 큐로 내려간다.

---

## 4. 튜닝과 파라미터 (Tuning and Parameters)

막상 MLFQ를 구현하려고 들면 직접 정해야 하는 상수(Parameter)가 꽤 많다.

- **큐의 개수**: 우선순위를 몇 단계로 나눌지 정해야 한다.
- **타임 슬라이스 크기**: 보통 상위 큐는 응답성이 중요해서 짧게(10ms) 주고 하위 큐는 처리량이 중요해서 길게(100ms) 잡는다.
- **부스트 주기 (S)**: 너무 길면 기아가 생기고 너무 짧으면 대화형 작업의 응답성이 떨어진다. 딱 떨어지는 정답이 없어서 따로 튜닝해야 한다. 책에서는 이런 값들을 "Voo-doo Constants(주술적 상수)"라고 부른다.

![Figure 8.6 Lower Priority Longer Quanta](./images/8_6.png)
*Figure 8.6: 하위 큐로 갈수록 타임 슬라이스를 길게 설정한 예*

Solaris 같은 실제 OS는 이 값들을 테이블 형태로 빼 둬서 관리자가 직접 튜닝할 수 있게 열어 둔다.

---

## 5. 요약 (Summary)

작업 길이를 미리 모르는 조건에서 MLFQ가 꺼낸 해법은 "과거를 보고 미래를 짐작한다(Learn from History)"는 단순한 원리다.

최종 MLFQ 규칙을 모으면 다섯 줄이다.

1. **Rule 1**: `Priority(A) > Priority(B)`이면 A를 실행한다.
2. **Rule 2**: `Priority(A) == Priority(B)`이면 RR로 실행한다.
3. **Rule 3**: 새 작업은 최상위 큐에 넣는다.
4. **Rule 4**: 한 단계에서 할당 시간(Allotment)을 다 쓰면 강등한다 (게이밍 방지).
5. **Rule 5**: 주기(S)마다 모든 작업을 최상위로 올린다 (부스트).

덕분에 MLFQ는 짧은 작업엔 빠른 응답성을 주고 긴 작업도 굶지 않고 진행되게 만들면서 현대 OS 스케줄러의 근간이 됐다.

---

## 6. 용어 정리

- `MLFQ (Multi-Level Feedback Queue)`: 우선순위 큐를 여러 개 두고 작업의 실행 패턴(CPU 사용량)을 보면서 큐를 옮겨 다니게 하는 스케줄링 기법이다.
- `피드백 (Feedback)`: 작업의 과거 실행 이력(짧게 쓰고 넘겼는지 오래 썼는지)을 보고 우선순위를 조정하는 방식이다.
- `기아 상태 (Starvation)`: 우선순위가 낮은 작업이 위쪽 우선순위 작업들에 밀려 오랫동안 CPU를 못 받는 현상이다.
- `우선순위 상향 (Priority Boost)`: 기아 상태를 막기 위해 주기적으로 모든 작업의 우선순위를 최상위로 끌어올리는 기법이다.
- `게이밍 (Gaming)`: 타임 슬라이스 직전에 CPU를 반납하는 식으로 스케줄러의 허점을 노려 CPU 시간을 부당하게 차지하는 행위다.
- `할당량 (Allotment)`: 특정 우선순위 단계에 머물 수 있는 CPU 사용 시간의 총량이다. 이걸 다 쓰면 아래 단계로 강등된다.
- `Voo-doo Constants`: 딱 맞는 값을 찾기 어렵고 환경마다 달라지는 튜닝 파라미터(부스트 주기, 타임 슬라이스 길이 등)를 가리키는 말이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 8: Scheduling: The Multi-Level Feedback Queue](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched-mlfq.pdf)
