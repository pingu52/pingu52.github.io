---
title: "[OSTEP] 07. 스케줄링: 개요(Scheduling: Introduction)"
published: 2026-01-19
image: ""
description: "CPU 스케줄링 정책의 기초. FIFO, SJF, STCF, RR 알고리즘이 어떻게 바뀌어 왔는지와 Turnaround Time vs Response Time 트레이드오프를 정리했다."
tags: [OS, OSTEP, Scheduling, FIFO, SJF, RR]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 7장(Scheduling: Introduction)을 읽고 정리한 노트다.

앞 장(LDE)에서는 CPU를 어떻게(Mechanism) 가상화하는지 다뤘다. 7장부터는 어떤 작업을 먼저 돌릴지 정하는 스케줄링 정책(Policy)으로 넘어간다. 제일 단순한 FIFO에서 출발해 비현실적인 가정을 하나씩 풀면서 라운드 로빈(RR)까지 짚어 나가는 흐름이다.

---

## 1. 워크로드 가정 (Workload Assumptions)

우선 현실과 거리가 먼 이상적인 조건 다섯 가지를 깔아 두고 뒤에서 하나씩 풀어 나간다.

1. 모든 작업은 실행 시간이 같다.
2. 모든 작업은 동시에 도착한다.
3. 작업은 끝날 때까지 멈추지 않는다 (비선점, Non-preemptive).
4. 모든 작업은 CPU만 쓴다 (I/O 없음).
5. 각 작업의 실행 시간을 미리 알고 있다.

---

## 2. 평가 기준 (Scheduling Metrics)

스케줄러가 잘 도는지 뭘로 재야 할까? 책에서는 성격이 반대인 지표 두 개를 꺼낸다.

### 2.1 반환 시간 (Turnaround Time)

- 작업이 시스템에 들어온 시점부터 완전히 끝날 때까지 걸린 시간이다.
- 성능(Performance) 위주로 볼 때 쓰는 지표다.
- $$T_{turnaround} = T_{completion} - T_{arrival}$$

### 2.2 응답 시간 (Response Time)

- 작업이 도착한 뒤 처음으로 CPU를 받아 실행될 때까지 걸린 시간이다.
- 터미널이나 UI 같은 대화형 시스템에서 반응성(Interactivity)을 재는 지표다.
- $$T_{response} = T_{firstrun} - T_{arrival}$$

---

## 3. 알고리즘의 진화

### 3.1 FIFO (First In, First Out)

제일 단순한 선착순 방식이다.

- **장점**: 구조가 단순해서 구현하기 쉽다.
- **문제점**: Convoy Effect (호위 효과)
  - 100초 걸리는 작업 A가 먼저 들어오고 바로 뒤에 10초짜리 B, C가 붙으면?
  - B와 C는 A가 끝날 때까지 꼼짝없이 기다려야 해서 평균 반환 시간이 확 나빠진다.
  - 마트 계산대에서 카트를 꽉 채운 손님 뒤에 우유 하나 든 사람이 줄 선 그림과 같다.

### 3.2 SJF (Shortest Job First)

"제일 짧은 작업부터 먼저 돌리자"는 접근이다. 여기서 가정 1(실행 시간이 같음)을 푼다.

- **해결**: A(100초), B(10초), C(10초)가 동시에 들어오면 SJF는 B -> C -> A 순서로 돌린다. Convoy Effect가 없어지고 평균 반환 시간도 가장 짧아진다.
- **문제점**: 늦은 도착 (Late Arrival)
  - 근데 A(100초)가 $t=0$에 들어와 이미 돌고 있는데 $t=10$에 B(10초)가 도착하면?
  - SJF는 비선점(Non-preemptive)이라 A가 끝날 때까지 B가 그냥 기다려야 한다. 결국 Convoy Effect가 그대로 다시 생긴다.

### 3.3 STCF (Shortest Time-to-Completion First)

SJF에 선점(Preemption)을 얹은 방식이다. 가정 3(중간에 멈추지 않음)을 푼다.
새 작업이 들어올 때마다 지금 돌고 있는 작업의 남은 시간과 새 작업의 실행 시간을 비교해 더 짧은 쪽을 고른다.

- **해결**: A가 돌고 있더라도 B가 들어오면 남은 시간이 더 짧은 B 쪽으로 문맥 교환(Context Switch)해 B부터 끝낸다.
- **성과**: 반환 시간(Turnaround Time)만 놓고 보면 거의 최적(Optimal)에 가깝다.
- **새로운 문제점**: 대신 응답 시간(Response Time)이 최악이다.
  - 작업 3개가 동시에 들어오면 세 번째 작업은 앞의 둘이 다 끝날 때까지 한 번도 CPU를 못 잡는다. 타자를 치는데 글자가 10초 뒤에 뜬다면 아무도 그 컴퓨터를 쓰지 않을 거다.

### 3.4 Round Robin (RR)

응답 시간을 잡으려고 타임 슬라이스(Time Slice)를 꺼내 든다. 한 작업이 정해진 시간(Quantum)만큼 쓰고 나면 바로 다음 작업으로 넘기는 방식이다.

- **특징**: 타임 슬라이스가 10ms라면 A(10ms) -> B(10ms) -> C(10ms) -> A... 순으로 돌아간다.
- **장점**: 모든 작업이 짧게라도 CPU를 받아서 뒤에 있는 작업도 첫 실행까지 오래 안 기다린다.
- **단점**: 대신 반환 시간은 최악이 된다.
  - A, B, C가 각각 5초씩 걸린다면 RR은 셋을 조금씩 번갈아 돌려서 거의 15초가 돼서야 다 같이 끝난다. 반환 시간만 따지면 하나씩 끝내는 편이 훨씬 낫다.
- **Trade-off**: 타임 슬라이스를 너무 짧게 잡으면 문맥 교환(Context Switch) 비용이 커지고 너무 길게 잡으면 응답성이 떨어진다.

---

## 4. 현실적인 고려: I/O 작업 (Incorporating I/O)

지금까지는 CPU만 쓴다고 가정(가정 4)했지만 실제 프로그램은 디스크 I/O를 자주 한다. 프로세스 A가 CPU를 10ms만 쓰고 10초 동안 디스크를 읽는데 그 시간 내내 CPU를 놀리면 낭비다.

- **해결**: A가 I/O를 요청하면 A를 Blocked 상태로 보내고 그동안 B를 돌린다.
- **I/O 완료 시**: 인터럽트가 들어오면 A를 다시 Ready 상태로 되돌린다.
- 이렇게 CPU 작업과 I/O를 겹쳐(Overlap) 돌려 자원 효율을 높인다.

---

## 요약 (Summary)

반환 시간과 응답 시간이라는 상반된 기준에 맞춰 네 알고리즘의 차이를 표로 묶어 봤다.

| 알고리즘 | 특징 | 장점 | 단점 |
| :--- | :--- | :--- | :--- |
| **FIFO** | 선착순 | 단순함 | Convoy Effect (긴 작업 뒤에 짧은 작업) |
| **SJF** | 짧은 작업 먼저 | 반환 시간 좋음 | 늦게 도착하면 소용 없음 (비선점) |
| **STCF** | 남은 시간 짧은 것 먼저 (선점) | **반환 시간 최적** | **응답 시간 나쁨** (기다림) |
| **RR** | 타임 슬라이싱 | **응답 시간 최적** | **반환 시간 나쁨** (다 같이 늦게 끝남) |

짧은 작업부터 끝내면 평균 반환 시간이 줄고 작업마다 CPU를 번갈아 주면 첫 응답이 빨라진다. 둘을 동시에 잡기가 쉽지 않다.

근데 아직 못 푼 마지막 가정(가정 5)이 하나 남았다. "OS는 작업의 길이를 미리 알 수 없다." 미래를 모르는 상태에서 STCF처럼 반환 시간을 줄이면서 RR처럼 응답성도 챙기려면 어떻게 해야 할까? 다음 장에서 나오는 MLFQ(Multi-Level Feedback Queue)는 작업이 그동안 CPU를 어떻게 써 왔는지 이력을 보고 우선순위를 조절한다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 7: Scheduling: Introduction](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched.pdf)
