---
title: "[OSTEP] 22. Beyond Physical Memory: Policies"
published: 2026-01-29 18:00:00
image: "./images/22_2.png"
description: "AMAT 관점에서 OPT, FIFO, Random, LRU, Clock 교체 정책을 비교하고 Dirty Page 처리와 Thrashing 대응까지 정리한 노트다."
tags: [OS, Linux, OSTEP, Memory, Paging, Algorithm]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 22장(Beyond Physical Memory: Policies) 정리 노트다.

21장에선 스왑 공간과 페이지 폴트로 물리 메모리 한계를 넘기는 메커니즘을 봤다. 이제 남는 건 **정책(Policy)** 쪽이다.

메모리가 꽉 차서 교체(Eviction)를 해야 할 때 어떤 페이지를 쫓아낼지가 성능을 크게 가른다.

---

## 1. 캐시 관리의 목표: AMAT 최소화

메인 메모리는 시스템 전체 페이지 중 일부만 얹어 두는 **캐시(Cache)** 로 볼 수 있다. 목표는 단순하다. 캐시 미스를 최대한 줄여서 **평균 메모리 접근 시간(AMAT)** 을 낮추는 거다.

$$AMAT = T_M + (P_{miss} \times T_D)$$

- $T_M$: 메모리 접근 비용 (약 100ns)
- $T_D$: 디스크 접근 비용 (약 10ms)
- $P_{miss}$: 캐시 미스 확률

문제는 $T_D$가 워낙 크다는 점이다. 미스율이 조금만 올라가도 전체 성능이 확 무너진다. $T_M$이 100ns이고 $T_D$가 10ms라고 치면 미스율($P_{miss}$)이 겨우 0.1%만 돼도 AMAT는 약 10µs까지 뛴다. 메모리만 쓸 때보다 약 100배 느려지는 셈이다.

---

## 2. 기준점: OPT 또는 MIN

Belady가 제안한 최적 정책(MIN 또는 OPT)은 **"가장 먼 미래에 다시 쓰일 페이지를 내보내는 방식"** 이다.

- **장점**: 미스 횟수를 가장 적게 만드는 이상적인 기준이다.
- **한계**: OS가 미래를 미리 알 수는 없으니 실제로는 구현 못 한다.
- **용도**: 현실적인 정책들이 최적에 얼마나 가까운지 재 보는 비교 기준(Baseline)으로 쓴다.

---

## 3. 단순한 정책: FIFO와 Random

### 3.1 FIFO (First-In, First-Out)

말 그대로 메모리에 제일 먼저 들어온 페이지부터 쫓아낸다.

- **장점**: 구현이 아주 단순하다.
- **단점**: 페이지가 얼마나 중요한지는 아예 안 따진다. 계속 쓰이는 페이지라도 먼저 들어왔다는 이유만으로 밀려날 수 있다.
- **특징**: **벨라디의 역설(Belady's Anomaly)** 이 나타날 수 있다. 캐시 크기를 키웠는데 오히려 히트율이 떨어지는 이상한 상황이 생길 수 있다.

![Figure 22.2 FIFO example](./images/22_2.png)
*Figure 22.2: FIFO 정책의 동작 예시. 자주 참조되는 페이지(0번)도 먼저 들어왔다는 이유로 교체될 수 있다.*

### 3.2 Random

메모리가 부족해지면 그냥 아무 페이지나 무작위로 골라 내보낸다.

- **장점**: 구현이 간단하고 특정 "꼬인 케이스(Corner-case)"에 걸리지 않는다.
- **단점**: 성능이 운에 달렸고 똑똑한 판단은 못 한다.

Random은 Looping 같은 일부 패턴에선 의외로 잘 버티기도 하지만 어떤 경우엔 최적치에 한참 못 미친다.

---

## 4. 과거를 이용하기: LRU와 지역성

미래를 알 수 없으니 대신 **과거(History)** 를 본다. 대부분 프로그램은 **지역성(Locality)** 을 띠기 마련이다.

- **시간 지역성 (Temporal Locality)**: 방금 접근한 데이터는 곧 또 찾을 가능성이 크다.
- **공간 지역성 (Spatial Locality)**: 어떤 주소에 접근했다면 그 근처 데이터도 함께 읽힐 가능성이 크다.

**LRU (Least Recently Used)** 는 가장 오래 안 쓴 페이지를 내보내는 정책이다. 시간 지역성을 잘 타서 보통은 꽤 괜찮은 성능을 낸다.

---

## 5. Workload로 보는 정책의 성격

짧은 트레이스 하나만 봐선 정책별 차이가 잘 안 드러난다. 대표적인 워크로드(Workload) 두 개로 비교해 보면 성격이 확 갈린다.

### 5.1 80-20 Workload

전체 참조의 80%가 특정 20%의 Hot Page에 몰리는 패턴이다. LRU는 자주 쓰는 Hot Page를 메모리에 오래 붙잡아 두는 편이라 FIFO나 Random보다 훨씬 유리하다.

![Figure 22.7 80-20 Workload](./images/22_7.png)

### 5.2 Looping Sequential Workload

0부터 49까지 페이지를 차례대로 계속 도는 패턴이다.

여기선 LRU와 FIFO가 둘 다 최악으로 무너진다. 페이지가 50개인데 캐시 크기가 49여도 가장 오래된 페이지(곧 다시 접근할 페이지)를 계속 쫓아내서 **히트율이 0%** 까지 떨어질 수 있다. 반면 Random은 이런 패턴에 갇히지 않아서 0보다는 나은 성능이 나온다.

![Figure 22.8 Looping Sequential Workload](./images/22_8.png)

---

## 6. 완전한 LRU는 비싸다

LRU가 이론상 좋긴 한데 막상 그대로 구현하려면 비용이 너무 크다. **모든 메모리 참조마다** 해당 페이지를 리스트 맨 앞으로 옮겨야 하니 하드웨어도 버겁고 성능 오버헤드도 감당이 안 된다.

그래서 현대 시스템은 완전한 LRU 대신 비슷한 효과를 내는 **근사(Approximation)** 방식을 택한다.

---

## 7. 시계 알고리즘 (Clock Algorithm): LRU 근사

여기서 쓰는 핵심 장치가 **Use Bit (Reference Bit)** 다.

1. 페이지가 참조될 때마다 하드웨어가 Use Bit를 1로 세팅한다.
2. OS는 페이지들을 원형 리스트(시계)로 묶어 두고 시계 바늘을 돌린다.
3. 교체가 필요해지면 바늘이 가리키는 페이지의 Use Bit를 확인한다.

- **1이면**: 최근에 한 번 쓰였다는 뜻이니 기회를 한 번 더 준다. 비트를 0으로 지우고 다음 페이지로 넘어간다.
- **0이면**: 최근에 안 쓰였다고 보고 바로 교체 대상(Victim)으로 잡는다.

바늘이 돌며 Use Bit를 주기적으로 비워 주니 LRU와 비슷하게 굴러가면서도 오버헤드가 훨씬 적다.

---

## 8. Dirty Page와 Thrashing

### 8.1 Dirty Page 고려

내용이 바뀐 **Dirty Page**를 내보내려면 디스크에 다시 써 넣어야(Write-back) 해서 비용이 크다. 반면 수정된 적 없는 **Clean Page**는 그냥 날려 버리면 끝이다.

그래서 OS는 **Modified Bit (Dirty Bit)** 까지 같이 보고 기왕이면 Unused & Clean 페이지부터 먼저 내보내려 한다.

### 8.2 Thrashing (스레싱)

돌고 있는 프로세스들이 필요로 하는 메모리(Working Set의 합)가 물리 메모리를 넘겨 버리면 시스템이 페이지 교체만 끝없이 반복하느라 정작 일을 못 한다. 이 상태가 **스레싱**이다.

이럴 땐 보통 두 가지로 대응한다.

- **입장 제어 (Admission Control)**: 일부 프로세스를 잠시 재우거나 실행을 미뤄서 나머지 프로세스라도 충분한 메모리를 쥐고 돌게 만든다.
- **OOM Killer**: 정말 답이 안 나오면 메모리를 많이 먹는 프로세스를 강제로 죽여 시스템을 살린다.

---

## 9. 교체 외 정책도 있다

교체 말고도 VM 시스템이 결정해야 할 정책이 몇 가지 더 있다.

- **Page Selection Policy**
- **Demand Paging**: 페이지에 실제로 접근하는 시점에 디스크에서 읽어 온다.
- **Prefetching**: 곧 쓰일 페이지를 미리 짐작해서 당겨 온다.
- **Write Policy**
- **Clustering**: 여러 번 쓸 내용을 모아 뒀다가 디스크에 한 번에 내려쓴다.

---

## 10. 요약: 효율적인 페이지 교체를 위한 설계 원칙

내보낼 페이지를 고르는 기준과 VM 설계 원칙을 다섯 가지로 추려 보면 이렇다.

1. **성능 기준은 AMAT다**: 디스크 I/O가 메모리보다 훨씬 느리니 미스율($P_{miss}$)이 아주 조금만 달라져도 전체 속도가 크게 흔들린다.
2. **미래를 모르니 과거를 쓴다**: 이상적인 OPT는 구현이 안 된다. 대신 지역성(Locality)을 믿고 최근 기록(History)을 보는 LRU를 택한다.
3. **완벽함보다 현실적인 효율**: 완전한 LRU는 관리 비용이 너무 크다. 현대 OS는 하드웨어 Use Bit를 쓰는 Clock 알고리즘으로 성능과 오버헤드 사이 타협점을 잡는다.
4. **Clean과 Dirty의 비용 차이**: 수정된 Dirty 페이지는 디스크 쓰기 비용이 따로 붙는다. Clean 페이지를 먼저 내보내 디스크 부담을 줄이는 쪽이 낫다.
5. **물리 메모리 한계는 알고리즘으로 못 푼다**: Thrashing이 터지면 교체 정책만 바꿔 봐야 소용없다. 이때는 입장 제어(Admission Control)로 동시 실행 프로세스 수를 줄이거나 최악엔 OOM Killer로 정리해야 한다.

---

## 11. 용어 정리

- `AMAT`: 평균 메모리 접근 시간 (Average Memory Access Time).
- `OPT / MIN`: 미래를 보고 가장 늦게 다시 쓰일 페이지를 내보내는 이상적 정책.
- `FIFO`: 먼저 들어온 페이지를 먼저 내보내는 정책.
- `Random`: 무작위로 교체 대상을 고르는 정책.
- `LRU`: 가장 오래 쓰이지 않은(Least Recently Used) 페이지를 내보내는 정책.
- `시간/공간 지역성`: 최근 접근한 데이터나 그 주변 데이터가 다시 쓰일 가능성이 높다는 성질.
- `Use Bit (Reference Bit)`: 페이지가 참조됐는지 표시하는 비트.
- `Clock Algorithm`: Use Bit로 LRU를 근사하는 알고리즘.
- `Dirty Bit (Modified Bit)`: 페이지 내용이 수정됐는지 표시하는 비트.
- `Thrashing`: 메모리가 부족해 페이지 교체만 반복되면서 성능이 급격히 떨어지는 현상.
- `Working Set`: 프로세스가 원활히 돌기 위해 필요한 활성 페이지 집합.
- `Admission Control`: 시스템 부하를 조절하려고 새 작업의 진입을 제한하는 기법.
- `OOM Killer`: 메모리가 바닥났을 때 프로세스를 강제 종료해 시스템을 살리는 리눅스 커널 기능.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 22: Beyond Physical Memory: Policies](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-beyondphys-policy.pdf)
