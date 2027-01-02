---
title: "[OSTEP] 38. RAID (Redundant Arrays of Inexpensive Disks)"
published: 2026-02-07 19:00:00
image: "./images/38_1.png"
description: "여러 디스크를 묶어 성능, 용량, 신뢰성을 함께 끌어올리는 RAID의 핵심 개념과 RAID 0, 1, 4, 5의 동작 원리와 트레이드오프를 정리한 노트다."
tags: [OS, Linux, OSTEP, Persistence, RAID, Storage]
category: "OS & Arch"
draft: false
---

디스크 하나는 느리다. 더 빠른 I/O, 더 큰 용량, 디스크 고장에도 데이터가 안 날아가는 신뢰성까지 원하면 단일 디스크만으로는 금방 한계가 드러난다.

이 문제를 푸는 대표적인 접근이 RAID다. 디스크 여러 개를 묶어 **하나의 큰 디스크처럼 보이게** 만들고 설계에 따라 성능·용량·신뢰성을 서로 다른 비율로 끌어올린다.

---

## 1. RAID를 바라보는 관점

위쪽(파일 시스템)에서 보면 RAID도 단일 디스크와 똑같다. 파일 시스템은 논리 블록 주소(LBA)로 읽기·쓰기를 요청하고 RAID가 내부에서 이를 여러 물리 I/O로 바꿔 처리한다.

RAID를 비교할 때는 먼저 세 축을 고정해 두는 편이 깔끔하다.

- **용량(Capacity)**: 디스크가 $N$개이고 각 디스크가 $B$ 블록이라면 실제 유효 용량은 몇 블록인가
- **신뢰성(Reliability)**: 디스크 몇 개의 fail-stop 고장까지 버틸 수 있는가
- **성능(Performance)**: 단일 요청 지연과 steady-state 처리량이 어느 정도인가

### 1.1 성능을 두 가지로 나누기

성능은 보통 둘로 나눠서 본다.

- **Latency**: 단일 논리 I/O 한 번이 끝날 때까지 걸리는 시간
- **Throughput**: 여러 요청이 계속 들어올 때의 총 처리량(대역폭)

워크로드도 단순하게 두 축으로 나누면 비교가 편하다.

- **Sequential**: 큰 연속 범위를 길게 읽고 쓰는 패턴
- **Random**: 작은 요청이 디스크의 여러 위치로 흩어지는 패턴

아래 계산은 OSTEP의 단순화 모델을 그대로 따른다. 단일 디스크가 sequential에서 $S\,[\mathrm{MB/s}]$, random에서 $R\,[\mathrm{MB/s}]$의 처리량을 낸다고 두고($S \gg R$) RAID 레벨별 steady-state 처리량을 $S$와 $R$의 선형 결합으로 구한다. 이 처리량 식에는 **충분한 큐 깊이**가 있어 디스크들을 병렬로 포화시킬 수 있다는 가정이 깔려 있다.

---

## 2. RAID 0: Striping

RAID 0은 중복이 없는 스트라이핑이다. 신뢰성은 아예 올리지 않고 성능과 용량만 최대로 뽑는다.

![Figure 38.1: RAID-0 Simple Striping](./images/38_1.png)

- **용량**: $N \cdot B$
- **신뢰성**: 없음(디스크 1개 고장이 곧 데이터 손실)
- **성능(처리량)**:
  - Sequential read/write: $N \cdot S$
  - Random read/write: $N \cdot R$
- **Latency**: 작은 단일 요청은 단일 디스크와 거의 동일(요청은 한 디스크로만 감)

### 2.1 Chunk size가 바뀌면 무엇이 달라지나

스트라이핑은 블록을 디스크에 round-robin으로 뿌리지만 실제 시스템은 보통 **chunk size**를 1블록보다 크게 잡는다.

![Figure 38.2: Striping With A Bigger Chunk Size](./images/38_2.png)

- chunk가 작으면 한 파일이 여러 디스크로 퍼져 단일 파일 병렬성이 좋아질 수 있다.
- chunk가 크면 단일 파일이 한 디스크에 머무는 구간이 늘어나 positioning 오버헤드를 줄일 수 있다.

결국 chunk size는 요청 크기, 동시성, 파일 크기 분포 같은 워크로드에 크게 좌우되는 성능 파라미터다.

---

## 3. RAID 1: Mirroring

RAID 1은 미러링이다. 각 블록의 복사본을 다른 디스크에 같이 저장해 두고 디스크 고장에 대비한다. 흔한 배치는 미러 쌍을 만들고 그 위에 스트라이핑을 얹는 RAID 10 형태다.

![Figure 38.3: Simple RAID-1 Mirroring](./images/38_3.png)

- **용량**: $\frac{N}{2} \cdot B$  (2-way 미러 기준)
- **신뢰성**: 최악의 경우 1개 고장을 확실히 허용, 고장 위치가 운 좋게 분산되면 최대 $\frac{N}{2}$개까지도 가능
- **성능(처리량)**:
  - Sequential read/write: $\frac{N}{2}\cdot S$
  - Random read: $N \cdot R$
  - Random write: $\frac{N}{2}\cdot R$

읽기는 두 복사본 중 아무거나 골라 읽을 수 있어 random read에서 특히 유리하다. 반면 쓰기는 두 복사본을 모두 갱신해야 한다. 그래도 두 디스크에 병렬로 쓸 수 있어서 단일 쓰기 지연은 단일 디스크보다 크게 늘지 않고 대략 느린 쪽에 맞춰지는 정도로 보면 된다.

### 3.1 Consistent-update problem

RAID 1처럼 다중 디스크를 함께 갱신하는 구성에서는 논리 쓰기 하나가 여러 디스크 쓰기로 나뉜다. 이때 크래시 타이밍이 나쁘면 문제가 생긴다.

- 한 디스크에는 새 데이터가 기록되고
- 다른 디스크에는 옛 데이터가 남아서

복사본끼리 내용이 어긋날 수 있다.

보통은 RAID 내부에 **write-ahead log**를 두고 다중 디스크 갱신을 트랜잭션처럼 처리한다. 하드웨어 RAID에서는 배터리 백업 캐시 같은 비휘발성 버퍼를 함께 쓰기도 한다.

---

## 4. RAID 4: Dedicated Parity

미러링은 용량 비용이 크다. RAID 4는 이 비용을 줄이려고 **패리티(Parity)** 를 쓴다.

![Figure 38.4: RAID-4 With Parity](./images/38_4.png)

한 stripe에 데이터 블록들을 배치하고 별도의 **패리티 디스크**에 패리티 블록을 둔다. 디스크 1개가 고장 나면 남은 블록들과 패리티로 복구할 수 있다.

- **용량**: $(N-1)\cdot B$
- **신뢰성**: 디스크 1개 고장까지 허용

### 4.1 XOR 패리티의 불변식

stripe의 데이터 블록을 $D_0,\dots,D_{N-2}$, 패리티를 $P$라고 두면 식은 이렇게 된다.

$$
P = D_0 \oplus D_1 \oplus \cdots \oplus D_{N-2}
\tag{1}
$$

블록 하나가 사라져도 같은 연산으로 그대로 복원된다.

### 4.2 Full-stripe write와 small write

큰 연속 쓰기에서는 stripe를 통째로 채우는 **full-stripe write**가 가능하다. 이때는 절차도 깔끔하다.

- 새 데이터들로 새 패리티를 계산하고
- 데이터와 패리티를 병렬로 한 번에 기록한다.

그래서 효율이 좋다.

![Figure 38.5: Full-stripe Writes In RAID-4](./images/38_5.png)

문제는 작은 랜덤 쓰기다. stripe의 일부만 덮어쓰면 패리티도 같이 갱신해야 하는데 대표적인 구현이 read-modify-write다.

- old data 읽기
- old parity 읽기
- new parity 계산
- new data 쓰기
- new parity 쓰기

패리티 갱신은 아래 식처럼 정리된다.

$$
P_{\mathrm{new}} =
\left(D_{\mathrm{old}} \oplus D_{\mathrm{new}}\right) \oplus P_{\mathrm{old}}
\tag{2}
$$

참고로 small write는 read-modify-write 말고도 같은 stripe의 나머지 데이터 블록들을 모두 읽어 새 패리티를 재구성하는 방식(reconstruct-write)도 쓸 수 있다. 어느 쪽이 유리한지는 디스크 수와 워크로드에 따라 갈린다.

### 4.3 RAID 4 성능 요약

- **Sequential read**: $(N-1)\cdot S$
- **Sequential write**: $(N-1)\cdot S$  (full-stripe write 가정)
- **Random read**: $(N-1)\cdot R$
- **Small random write**: 패리티 디스크가 병목

작은 블록을 임의 위치에 쓸 때마다 패리티 디스크가 패리티 블록을 읽고 다시 써야 한다. 이 디스크 하나가 버틸 수 있는 쓰기 횟수가 전체 처리량의 상한이다. 단순화 모델에서는 이렇게 요약한다.

$$
\mathrm{Throughput}_{\mathrm{RAID4,\,rand\,write}}
\approx
\frac{R}{2}
\tag{3}
$$

![Figure 38.6: Writes Contend On Parity Disk](./images/38_6.png)

---

## 5. RAID 5: Rotating Parity

RAID 4의 가장 큰 약점은 패리티 디스크 단일 병목이다. RAID 5는 패리티 블록을 디스크들에 **회전 배치**해 이 병목을 없앤다.

![Figure 38.7: RAID-5 With Rotated Parity](./images/38_7.png)

- **용량**: $(N-1)\cdot B$
- **신뢰성**: 디스크 1개 고장까지 허용

성능은 RAID 4와 대부분 같지만 small random write에서 병목이 크게 풀린다.

- **Sequential read/write**: $(N-1)\cdot S$
- **Random read**: $N\cdot R$
- **Small random write**: 4 I/O 비용은 남지만 디스크 전체에 분산돼 병렬성이 생긴다.

단순화 모델에서 RAID 5의 small random write 처리량은 이렇게 잡는다.

$$
\mathrm{Throughput}_{\mathrm{RAID5,\,rand\,write}}
\approx
\frac{N}{4}\,R
\tag{4}
$$

손실 계수 4는 각 논리 쓰기가 2 reads + 2 writes의 물리 I/O로 분해되는 비용을 반영한 값이다.

---

## 6. RAID 레벨 비교

아래 표는 $N$개 디스크, 디스크당 용량 $B$, 단일 디스크 처리량 $S$와 $R$, 단일 디스크 요청 지연 $T$라는 단순화 모델로 각 레벨을 비교한 결과다.

![Figure 38.8: RAID Capacity, Reliability, and Performance](./images/38_8.png)

| 구분 | RAID 0 | RAID 1 | RAID 4 | RAID 5 |
| :-- | :-- | :-- | :-- | :-- |
| 유효 용량 | $N\cdot B$ | $\frac{N}{2}\cdot B$ | $(N-1)\cdot B$ | $(N-1)\cdot B$ |
| 허용 고장 수 | 0 | 1 (최악) | 1 | 1 |
| Seq read | $N\cdot S$ | $\frac{N}{2}\cdot S$ | $(N-1)\cdot S$ | $(N-1)\cdot S$ |
| Seq write | $N\cdot S$ | $\frac{N}{2}\cdot S$ | $(N-1)\cdot S$ | $(N-1)\cdot S$ |
| Rand read | $N\cdot R$ | $N\cdot R$ | $(N-1)\cdot R$ | $N\cdot R$ |
| Rand write | $N\cdot R$ | $\frac{N}{2}\cdot R$ | $\frac{R}{2}$ | $\frac{N}{4}\cdot R$ |
| Latency read | $T$ | $T$ | $T$ | $T$ |
| Latency write | $T$ | $\approx T$ | $\approx 2T$ | $\approx 2T$ |

$\approx 2T$는 small write의 두 단계(읽기 단계 + 쓰기 단계)를 가정한 값이다. full-stripe write에서는 더 낮아질 수 있다.

---

## 7. 요약

- RAID는 여러 디스크를 묶어 성능, 용량, 신뢰성을 서로 다른 비율로 최적화하는 기술이다.
- RAID 0은 최고 성능과 용량을 주지만 신뢰성이 없다.
- RAID 1은 용량을 희생하는 대신 신뢰성과 random read 성능을 얻는다. 다만 다중 디스크 갱신에 따른 consistent-update 문제가 있다.
- RAID 4와 5는 패리티로 용량 효율을 높이지만 small write에서 read-modify-write 계열 비용을 치른다.
- RAID 4는 패리티 디스크 단일 병목이 치명적이고 RAID 5는 패리티 회전으로 병목을 완화해 실무에서 더 널리 쓰인다.

---

## 8. 용어 정리

- `RAID`: 여러 디스크를 하나처럼 묶어 성능, 용량, 신뢰성을 개선하는 저장장치 구성
- `Striping`: 블록을 디스크들에 분산 배치해 병렬성을 얻는 기법
- `Chunk`: 스트라이핑에서 한 디스크에 연속 배치되는 단위
- `Stripe`: 각 디스크의 한 chunk가 모여 이루는 묶음
- `Mirroring`: 동일 데이터 복사본을 다른 디스크에 저장하는 기법
- `Parity`: XOR 기반 복구 정보를 저장하는 기법
- `Full-stripe write`: 한 stripe를 통째로 덮어쓰는 쓰기
- `Read-modify-write`: 작은 쓰기에서 old data/old parity를 읽고 패리티를 갱신하는 방식
- `Consistent-update problem`: 다중 디스크 갱신 도중 크래시로 복사본 또는 패리티가 불일치해지는 문제

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 38: Redundant Arrays of Inexpensive Disks (RAIDs)](https://pages.cs.wisc.edu/~remzi/OSTEP/file-raid.pdf)
