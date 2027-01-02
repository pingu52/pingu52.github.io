---
title: "[OSTEP] 15. 주소 변환의 원리 (Address Translation)"
published: 2026-01-22 15:00:00
image: "./images/15_2.png"
description: "메모리 가상화의 핵심인 주소 변환(Address Translation) 원리를 정리했다. 하드웨어 기반 동적 재배치(Base and Bounds)가 어떻게 돌아가는지, OS와 하드웨어가 각각 어떤 역할을 나눠 맡는지 다룬다."
tags: [OS, Linux, OSTEP, Memory, Virtualization, Mechanism]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 15장(Mechanism: Address Translation) 정리 노트다. 이제 메모리 가상화를 실제로 구현하는 메커니즘으로 들어간다.

CPU 가상화에서 LDE(Limited Direct Execution, 제한적 직접 실행)를 썼던 걸 떠올려 보면 감이 빠르다. 메모리 가상화도 접근 방식이 비슷하다. 평소에는 프로그램이 메모리에 직접 접근하게 내버려 두고 꼭 필요한 순간에만 OS와 하드웨어가 끼어들어 속도와 제어를 둘 다 챙긴다.

그 첫 단계가 하드웨어 기반 주소 변환(Hardware-based Address Translation), 흔히 동적 재배치(Dynamic Relocation)라고 부르는 방식이다.

---

## 1. 주소 변환 (Address Translation)

주소 변환의 아이디어 자체는 아주 단순하다.

:::note
프로그램이 메모리를 참조할 때마다 하드웨어가 가상 주소를 물리 주소로 바꿔 준다.
:::

프로그램은 자기가 `0`번지부터 시작하는 전용 메모리를 갖고 있다고 믿지만 실제로는 물리 메모리 어딘가(예: `32KB`)에 얹혀 있다. CPU는 명령어를 실행하거나 데이터를 읽고 쓸 때마다 매번 이 변환을 돌린다.

---

## 2. 동적 재배치: 베이스와 바운드 (Base and Bounds)

아래 두 그림을 나란히 보면 프로세스가 믿고 있는 주소와 실제 물리 주소의 차이가 바로 드러난다.

![Figure 15.1 Process Address Space](./images/15_1.png)
*Figure 15.1: 프로세스 입장에서 본 주소 공간. 코드는 0부터, 스택은 16KB에서 시작한다고 믿는다.*

근데 실제 물리 메모리에 올라간 모습은 딴판이다.

![Figure 15.2 Physical Memory with Relocated Process](./images/15_2.png)
*Figure 15.2: 실제 물리 메모리. OS가 이 프로세스를 32KB 지점에 옮겨 놓았다.*

이런 재배치(Relocation)를 빠르게 처리하려면 CPU 안에 특수 레지스터가 두 개 필요하다.

### 2.1 베이스 레지스터 (Base Register)

프로그램이 물리 메모리 어디에 올라가 있는지(시작 위치)를 담아 두는 레지스터다. 변환 공식도 덧셈 한 번으로 끝난다.

$\text{Physical Address} = \text{Virtual Address} + \text{Base}$

예를 들어 베이스가 `32KB`일 때 프로그램이 가상 주소 `128`을 요청하면 이렇게 계산된다.
`32768 + 128 = 32896` (물리 주소)

### 2.2 바운드 레지스터 (Bounds Register)

메모리 보호(Protection)를 담당하는 레지스터로 주소 공간의 크기(Limit)를 저장한다.
프로그램이 자기 범위를 벗어난 가상 주소(크기를 넘기거나 음수인 경우)에 접근하려고 하면 하드웨어가 변환을 멈추고 바로 예외(Exception)를 띄운다.

### 2.3 동작 예시

- 가상 주소 공간 크기: 4KB
- 물리 메모리 로드 위치: 16KB (Base)
- 가상 주소 `0` 접근 -> `16KB` (유효)
- 가상 주소 `3000` 접근 -> `19384` (16KB + 3000, 유효)
- 가상 주소 `4400` 접근 -> **Fault (Out of Bounds)**

프로그램이 도는 중에도 베이스 레지스터 값만 바꾸면 주소 공간을 다른 자리로 쉽게 옮길(Move) 수 있다. 그래서 이 방식을 동적 재배치(Dynamic Relocation)라고 부른다.

---

## 3. 하드웨어의 지원 (Hardware Support)

이 방식이 제대로 돌아가려면 하드웨어(CPU/MMU) 쪽에서도 몇 가지 기능이 받쳐 줘야 한다.

1. **특권 모드(Privileged Mode)**: 베이스·바운드 레지스터는 커널 모드에서만 고칠 수 있어야 한다. 일반 프로그램이 이걸 건드릴 수 있으면 메모리 보호가 그대로 깨진다.
2. **예외 발생(Exception Raising)**: 범위를 벗어난 메모리 접근이 들어오면 CPU가 실행을 멈추고 OS의 예외 핸들러를 불러야 한다.
3. **주소 변환 회로**: 명령어 인출, 로드, 스토어가 일어날 때마다 덧셈과 범위 비교를 아주 빠르게 처리해야 한다.

---

## 4. 운영체제의 역할 (OS Issues)

주소 변환 자체는 하드웨어가 맡지만 OS 쪽에서도 챙겨야 할 일이 꽤 있다.

### 4.1 프로세스 생성 시 (Creation)

새 프로세스를 올릴 빈 메모리 공간을 찾아야 한다. OS는 프리 리스트(Free List) 같은 자료구조로 비어 있는 물리 메모리 슬롯을 관리한다.

### 4.2 프로세스 종료 시 (Termination)

프로세스가 끝나면 쓰던 메모리를 거둬들여 다시 프리 리스트에 돌려놓아야 한다.

### 4.3 문맥 교환 시 (Context Switch)

베이스와 바운드 레지스터는 CPU에 하나씩밖에 없다.

- A 프로세스 실행 중단 -> A의 베이스/바운드 값을 PCB(Process Control Block)에 저장.
- B 프로세스 실행 재개 -> PCB에 들어 있던 B의 베이스/바운드 값을 CPU 레지스터로 복원.

### 4.4 예외 처리 (Exception Handling)

바운드 범위를 벗어난 접근이 들어왔을 때 실행할 핸들러(Handler)를 부팅할 때 미리 등록해 둬야 한다. 보통 이런 예외가 터지면 해당 프로세스를 바로 강제 종료(Kill)한다.

### 4.5 실행 흐름 상세 분석 (Timeline)

프로그램이 도는 동안 OS와 하드웨어가 주소 변환을 어떻게 나눠 맡는지 시간순으로 정리해 봤다.

| OS (커널 모드) | 하드웨어 | 프로그램 (유저 모드) |
| :--- | :--- | :--- |
| **프로세스 A 시작**<br>1. 프로세스 테이블 항목 할당<br>2. 메모리 할당<br>3. 베이스/바운드 레지스터 설정<br>4. 트랩 리턴 (return-from-trap) | | |
| | 1. A의 레지스터 복원<br>2. 유저 모드로 전환<br>3. A의 시작(PC)으로 점프 | |
| | **주소 변환 & 실행**<br>1. 가상 주소 변환<br>2. 명령어 인출(Fetch) | **프로세스 A 실행**<br>명령어 실행...<br>(A 실행 중) |
| | **타이머 인터럽트 발생**<br>1. 커널 모드로 전환<br>2. 인터럽트 핸들러로 점프 | |
| **컨텍스트 스위치 (A → B)**<br>1. A 중단, B 실행 결정<br>2. `switch()` 루틴 호출<br>3. A의 레지스터(베이스/바운드 포함) 저장<br>4. B의 레지스터(베이스/바운드 포함) 복원<br>5. 트랩 리턴 | | |
| | 1. B의 레지스터 복원<br>2. 유저 모드로 전환<br>3. B의 PC로 점프 | |
| | **명령어 인출 및 실행**<br>1. 가상 주소 변환<br>2. 주소 범위 체크 (유효)<br>3. 로드/스토어 수행 | **프로세스 B 실행**<br>잘못된 로드(Bad Load) 시도 |
| | **예외 발생 (Out-of-Bounds)**<br>1. 범위 초과 감지<br>2. 커널 모드로 전환<br>3. 트랩 핸들러로 점프 | |
| **예외 처리**<br>1. 프로세스 B 강제 종료 (Kill)<br>2. B의 메모리 반환<br>3. 프로세스 테이블에서 제거 | | |

---

## 5. 요약 (Summary)

베이스와 바운드 레지스터 두 개만 하드웨어에 얹어도 빠른 변환(효율성)과 범위 검사(보호)를 꽤 깔끔하게 챙길 수 있다.

근데 큰 약점이 하나 남는다. 바로 내부 단편화(Internal Fragmentation)다. 스택과 힙 사이에 비어 있는 공간(Free Space)까지 통째로 물리 메모리를 잡아먹으니 낭비가 심하다. 이 문제를 풀려고 다음 장에서 세그멘테이션(Segmentation)이 나온다.

---

## 6. 용어 정리

- `주소 변환(Address Translation)`: 가상 주소를 물리 주소로 바꾸는 하드웨어 메커니즘.
- `동적 재배치(Dynamic Relocation)`: 프로그램 실행 중에 베이스 레지스터로 주소 공간의 물리 위치를 잡는 기법.
- `베이스 레지스터(Base Register)`: 주소 변환 때 가상 주소에 더해지는 물리 시작 주소 값.
- `바운드 레지스터(Bounds Register)`: 메모리 보호를 위해 주소 공간의 크기(상한선)를 담아 두는 레지스터.
- `MMU(Memory Management Unit)`: 주소 변환과 접근 제어를 맡는 CPU 내부 하드웨어 장치.
- `프리 리스트(Free List)`: 비어 있는 물리 메모리 영역을 관리하는 OS 자료구조.
- `내부 단편화(Internal Fragmentation)`: 할당된 메모리 영역 안쪽에서 쓰이지 않고 버려지는 공간.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 15: Mechanism: Address Translation](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-mechanism.pdf)
