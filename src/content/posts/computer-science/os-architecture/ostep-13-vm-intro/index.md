---
title: "[OSTEP] 13. 주소 공간의 개념 (The Abstraction: Address Spaces)"
published: 2026-01-21 18:00:00
image: "./images/13_1.png"
description: "초기 시스템과 멀티프로그래밍을 거쳐 '주소 공간(Address Space)' 추상화가 나온 배경과 구조, OS가 메모리 가상화에서 지켜야 하는 세 가지 목표를 정리했다."
tags: [OS, Linux, OSTEP, Virtualization, Memory]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 13장(The Abstraction: Address Spaces)을 읽고 정리한 노트다.

앞선 장까지는 CPU 가상화(스케줄링) 얘기였다. 이제부터는 OS의 또 다른 큰 축인 메모리 가상화(Memory Virtualization)로 넘어간다. 13장은 그 출발점이 되는 주소 공간(Address Space)이 왜 필요해졌고 어떻게 생겼는지, 메모리 가상화가 지켜야 할 목표가 뭔지 짚는다.

---

## 1. 초기 시스템과 멀티프로그래밍

### 1.1 초기 시스템 (Early Systems)

초기 컴퓨터 시스템은 메모리 구조가 아주 단순했다.
물리 메모리 앞부분(예: 0~64KB)에 운영체제(라이브러리 묶음)가 자리 잡고 나머지 공간에 프로그램 하나가 올라와서 물리 메모리를 그대로 썼다.

![Figure 13.1 Early Systems](./images/13_1.png)
*Figure 13.1: 초기 시스템의 메모리 구조. OS와 프로그램 하나만 올라가 있다.*

- 물리 메모리를 날것 그대로 썼다.
- 가상화? 추상화? 그런 건 아예 없었다.

### 1.2 멀티프로그래밍과 시분할 (Multiprogramming & Time Sharing)

시간이 지나면서 컴퓨터 자원을 더 알뜰하게 쓰려고 여러 프로세스를 동시에 메모리에 올려 두는 멀티프로그래밍(Multiprogramming)이 도입됐다. 이어서 사용자와 상호작용이 중요한 시분할 시스템(Time Sharing)으로 넘어가면서 여러 프로세스가 빠른 응답 속도로 번갈아 실행돼야 했다.

![Figure 13.2 Three Processes Sharing Memory](./images/13_2.png)
*Figure 13.2: 시분할 시스템. 물리 메모리에 여러 프로세스가 나뉘어 올라가 있다.*

근데 여기서 바로 문제가 생긴다.
여러 프로세스가 한 메모리에 같이 올라와 있는데 서로의 영역을 침범하지 않게 어떻게 막을까?

바로 보호(Protection) 문제다. 물리 메모리 하나에 여러 프로세스가 함께 들어앉게 되니 어떤 프로세스가 다른 프로세스의 메모리나 OS 영역을 멋대로 읽고 쓰지 못하게 막아야 했다.

---

## 2. 핵심 추상화: 주소 공간 (Address Space)

이 문제를 풀기 위해 OS가 꺼내 든 추상화가 **주소 공간(Address Space)**이다.

:::note
**주소 공간**: 실행 중인 프로그램 입장에서 자신이 혼자 쓰고 있다고 보는 메모리 영역
:::

실제 물리 메모리는 수많은 프로세스가 나눠 쓰고 있다. 그래도 OS는 각 프로세스에게 "네가 이 메모리를 통째로 쓰고 있다"는 환상을 심어 준다.

![Figure 13.3 An Example Address Space](./images/13_3.png)
*Figure 13.3: 일반적인 주소 공간의 구조 (Code, Heap, Stack)*

보통 주소 공간은 크게 세 영역으로 나뉜다.

1. **코드(Code)**: 명령어(Instruction)가 들어가는 영역이다. 크기가 고정(Static)이라 주소 공간 맨 위쪽에 자리 잡는다.
2. **힙(Heap)**: `malloc()` (C)이나 `new` (Java/C++)로 동적 할당받는 메모리다. 코드 바로 아래에서 시작해 아래쪽으로 커진다.
3. **스택(Stack)**: 함수 호출 체인, 지역 변수, 리턴 주소 등이 쌓이는 영역이다. 주소 공간 맨 아래에서 시작해 위쪽으로 자란다.

---

## 3. 메모리 가상화 (Virtualizing Memory)

메모리 가상화의 핵심은 단순하다.

:::note
**사용자 프로그램이 보는 모든 주소는 가상 주소(Virtual Address)다.**
:::

C 프로그램에서 포인터 값을 찍어 보면 그 프로세스의 가상 주소가 나온다.

1. 프로세스가 가상 주소(예: 0번지)에 접근하려고 한다.
2. OS와 하드웨어가 중간에 끼어들어 이 가상 주소를 실제 데이터가 들어 있는 물리 주소로 바꾼다.
3. 프로세스 입장에서는 메모리를 혼자 쓰는 것처럼 보이지만 뒤에서는 OS가 물리 메모리를 여러 프로세스에 쪼개서 관리하고 있다.

---

## 4. 메모리 가상화의 목표 (Goals)

OS가 메모리를 가상화할 때 챙겨야 할 목표는 크게 세 가지다.

### 4.1 투명성 (Transparency)

실행 중인 프로그램은 메모리가 가상화돼 있다는 사실 자체를 눈치채지 못해야 한다.
가상 메모리를 쓰고 있다는 걸 모른 채 전용 물리 메모리를 쓰는 것처럼 그대로 돌아가야 한다.

### 4.2 효율성 (Efficiency)

가상화 때문에 붙는 오버헤드를 최대한 줄여야 한다.

- **시간(Time)**: 주소 변환 때문에 프로그램 실행 속도가 크게 떨어지면 안 된다. (하드웨어 TLB 등의 지원 필요)
- **공간(Space)**: 가상화를 유지하려고 두는 자료구조(페이지 테이블 등)가 메모리를 너무 많이 잡아먹으면 안 된다.

### 4.3 보호 (Protection)

프로세스끼리 확실하게 격리(Isolation)돼야 한다.
한 프로세스가 다른 프로세스의 메모리나 OS 영역을 건드리지 못하게 막아야 한다. 그래야 프로그램 하나에서 오류가 나도 다른 프로세스나 시스템 전체는 안전하게 지켜진다.

---

## 5. 요약 (Summary)

OS는 주소 공간이라는 추상화로 프로그램에게 쓰기 편한 메모리 뷰를 내주면서 안쪽에서는 주소 변환(Address Translation)으로 물리 메모리를 효율적이고 안전하게 관리한다.

다음 장부터는 이 메모리 가상화를 실제로 구현하는 방법들(베이스/바운드 레지스터, 세그멘테이션, 페이징 등)을 하나씩 뜯어본다.

---

## 6. 용어 정리

- `주소 공간(Address Space)`: 실행 중인 프로그램이 바라보는 메모리의 추상화된 범위.
- `가상 주소(Virtual Address)`: 프로그램이 메모리를 참조할 때 쓰는 주소. CPU의 메모리 관리 장치가 OS 설정에 따라 물리 주소로 바꾼다.
- `물리 주소(Physical Address)`: 실제 하드웨어 메모리 상의 주소.
- `투명성(Transparency)`: 가상화 계층이 사용자나 프로그램에 드러나지 않고 조용히 동작하는 성질.
- `격리(Isolation)`: 프로세스가 서로의 메모리에 간섭하지 못하게 분리해 시스템 신뢰성을 지키는 원칙.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 13: The Abstraction: Address Spaces](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-intro.pdf)
- [Operating Systems: Three Easy Pieces - Dialogue on Memory Virtualization](https://pages.cs.wisc.edu/~remzi/OSTEP/dialogue-vm.pdf)
