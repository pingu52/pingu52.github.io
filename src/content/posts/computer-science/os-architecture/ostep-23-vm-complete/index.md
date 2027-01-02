---
title: "[OSTEP] 23. Complete Virtual Memory Systems (VAX/VMS & Linux)"
published: 2026-01-29 20:00:00
image: "./images/23_1.png"
description: "가상 메모리 이론이 실제 OS에서 어떻게 구현되는지 VAX/VMS와 Linux 사례로 비교해 정리한 노트다."
tags: [OS, Linux, OSTEP, Memory, VMS, CaseStudy]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 23장(Complete Virtual Memory Systems) 정리 노트다.

지금까지 가상 메모리 메커니즘과 교체 정책을 따로 떼어 봤다. 이제 이 조각들이 실제 OS 안에서 어떻게 한데 맞물려 돌아가는지 두 사례로 확인한다.

- **VAX/VMS**: 빡빡한 하드웨어 제약을 소프트웨어 설계로 풀어내며 오늘날 표준 기법들을 정립한 시스템
- **Linux**: 대용량 메모리와 현대 보안 요구에 맞춰 계속 확장해 온 시스템

---

## 1. VAX/VMS 가상 메모리 시스템

VAX는 32비트 주소 공간을 쓰는데 페이지 크기가 **512바이트**밖에 안 된다. 페이지가 작으면 단편화는 줄지만 페이지 테이블이 너무 커지고 디스크 I/O 효율도 떨어지기 쉽다. VMS는 이런 하드웨어 제약을 소프트웨어 설계로 받아 냈다.

### 1.1 하드웨어 관점에서의 Hybrid 구조

VAX는 페이징과 세그멘테이션을 섞은 하이브리드 구조다.

- 가상 주소는 VPN과 Offset으로 나뉘고 VPN의 상위 비트로 어느 세그먼트에 속하는지 가른다.
- 프로세스 공간은 P0, P1 두 세그먼트로 나뉘고 각자 따로 페이지 테이블을 둔다.
- 세그먼트별 페이지 테이블은 Base/Bounds 레지스터로 관리한다.

### 1.2 주소 공간 구조와 Figure 23.1

VMS는 주소 공간을 크게 세 영역으로 나눈다.

- **P0 (User Code/Heap)**: 사용자 코드와 힙이 들어가고 힙은 아래 방향으로 커진다.
- **P1 (User Stack)**: 사용자 스택이 들어가고 스택은 위 방향으로 커진다.
- **S (System)**: 커널 코드와 데이터가 자리하며 모든 프로세스가 공유한다.

눈에 띄는 설계가 하나 있다. VMS는 **0번 페이지를 접근 불가(Invalid)** 로 막아 둬서 Null 포인터 역참조가 나면 바로 잡히게 만든다. 실제 주소 공간에는 사용자 영역 말고도 Trap Tables나 Kernel Heap 같은 영역이 같이 올라간다.

![Figure 23.1 VAX VMS address space](./images/23_1.png)
*Figure 23.1: VAX/VMS 주소 공간 예시. 0번 페이지 Invalid, User 영역, Trap Tables, Kernel 영역이 함께 구성된다.*

### 1.3 페이지 테이블 자체의 가상화

VMS는 아예 **사용자 페이지 테이블 자체를 커널 가상 메모리(S 영역)** 안에 올려 둔다.

- 프로세스마다 P0, P1 페이지 테이블이 따로 있다.
- 커널 가상 메모리에서 할당되니 메모리가 심하게 부족해지면 **페이지 테이블 페이지도 스왑 아웃**될 수 있다.
- 페이지 테이블이 물리 메모리를 잔뜩 잡아먹는 문제를 VM 시스템 자체로 끌고 들어와 풀어낸 셈이다.

주소 변환 과정은 한 단계 더 복잡해지지만 하드웨어 관리 TLB가 대부분 비용을 가려 준다.

### 1.4 교체 정책과 I/O 최적화

VAX PTE에는 Valid, Protection, Dirty, OS Reserved, PFN 같은 필드가 들어간다. 근데 **Reference Bit이 없다**. 하드웨어가 안 주니 VMS는 소프트웨어로 돌아서 해결한다.

- **Reference Bit 에뮬레이션**: 페이지를 일부러 접근 불가(Invalid)로 걸어 둔다. 접근 시 트랩이 걸리면 OS가 OS Reserved 필드에 참조 기록을 남긴 뒤 원래 보호 비트를 되돌려 놓는다.
- **프로세스별 Resident Set 관리**: 특정 프로세스가 메모리를 독차지하지 못하게 프로세스별 상주 페이지 수를 제한한다.
- **Segmented FIFO 계열**: 쫓겨난 페이지를 바로 덮어쓰지 않고 Global List(Clean/Dirty)에 잠시 둔다. 그사이 다시 참조되면 디스크 안 갔다 오고 바로 되살릴 수 있어 처리 비용이 줄어든다.
- **Clustering**: 작은 페이지를 하나씩 쓰면 I/O 비효율이 크니 여러 페이지를 묶어 한 번에 디스크에 기록한다.

### 1.5 지연 최적화 (Lazy Optimization)

요즘 OS에선 당연해진 지연 최적화 기법들도 VMS가 일찌감치 적극 도입했다.

- **Demand Zeroing**: 힙을 늘릴 때 바로 프레임을 할당해서 0으로 밀지 않는다. 실제로 그 주소에 접근하는 순간 페이지 폴트를 내서 그때 할당하고 초기화한다.
- **Copy-On-Write (COW)**: `fork`할 때 페이지를 통째로 복사하지 않고 우선 읽기 전용으로 공유한다. 나중에 실제로 쓰기가 일어나는 시점에 폴트가 나면 그때 새 페이지를 할당해 복사한다.

---

## 2. Linux 가상 메모리 시스템

Linux는 VMS 시절에 잡힌 아이디어들을 이어받으면서 대용량 메모리와 현대 워크로드에 맞게 기능을 넓혀 왔다.

### 2.1 주소 공간 분할과 Figure 23.2

32비트 Linux는 주소 공간을 사용자 영역과 커널 영역으로 나눈다. 전형적인 분할 기준은 `0xC0000000`이다.

- `0x00000000` ~ `0xBFFFFFFF`: 사용자 가상 주소
- `0xC0000000` ~ `0xFFFFFFFF`: 커널 가상 주소

커널 가상 주소는 성격에 따라 다시 둘로 갈린다.

- **Kernel Logical Address**: `kmalloc`으로 확보하며 물리 메모리 일부와 Direct Mapping 관계를 맺는다. 스왑은 불가능하고 DMA에 필수적이다.
- **Kernel Virtual Address**: `vmalloc`으로 잡는 영역이다. 가상 주소 상에선 연속이지만 실제 물리 메모리는 떨어져 있을 수 있다.

![Figure 23.2 Linux address space](./images/23_2.png)
*Figure 23.2: Linux 주소 공간 예시. User 영역과 Kernel 영역이 분할되고 Kernel 내부에 Logical과 Virtual이 공존한다.*

### 2.2 Page Cache와 Active/Inactive 리스트

Linux는 파일 I/O 속도를 끌어올리려고 **Page Cache**를 적극 쓰고 교체 정책은 LRU를 근사하는 쪽으로 설계했다.

- **Inactive List**: 아직 재참조가 확인되지 않은 페이지가 머무는 곳이다. 교체 후보로 먼저 올라간다.
- **Active List**: 다시 참조된 게 확인돼 승격된 페이지가 머무는 곳이다.

리스트를 둘로 나눠 두면 큰 파일을 딱 한 번만 훑고 지나가는 작업(Sequential Scan)이 메모리 캐시를 죄다 밀어내는 문제를 줄이는 데 도움이 된다.

### 2.3 Huge Pages

시스템 메모리가 커질수록 TLB 엔트리 수는 턱없이 부족해진다. 그래서 Linux는 **Huge Page (2MB, 1GB)** 를 지원해 TLB 미스를 줄인다.

- 페이지 크기를 키우면 TLB가 덮는 범위(커버리지)가 넓어져 성능이 올라갈 수 있다.
- 대신 내부 단편화나 관리 비용이 커질 수 있다는 트레이드오프가 붙는다.

### 2.4 메모리 매핑과 Demand Paging

Linux는 실행 파일이나 공유 라이브러리처럼 꽤 많은 데이터를 **Memory Mapped File** 형태로 주소 공간에 매핑해 둔다.

- 매핑해 둔 구간이라도 한꺼번에 읽지 않고 실제로 접근할 때 페이지 폴트로 필요한 부분만 메모리에 올린다.
- 주소 공간 배치와 지연 적재가 한 흐름으로 자연스럽게 맞물린다.

### 2.5 보안 기능: NX, ASLR, KPTI

요즘 VM 시스템에선 보안도 빼놓을 수 없다.

- **NX Bit**: 스택이나 힙 영역에서 코드가 실행되지 않게 막아 버퍼 오버플로우 공격을 완화한다.
- **ASLR**: 코드·힙·스택 배치를 매번 무작위로 흔들어 공격자가 주소를 찍기 어렵게 만든다.
- **KPTI**: 멜트다운(Meltdown) 같은 CPU 취약점에 대응해 커널 페이지 테이블을 사용자 공간에서 떼어 격리한다.

---

## 3. 요약

- **VAX/VMS**: 작은 페이지 크기와 Reference Bit 부재 같은 하드웨어 제약을 소프트웨어 설계로 풀어냈다. 0번 페이지 Invalid, 커널 매핑, 페이지 테이블 가상화, 지연 최적화, Clustering이 핵심 축이다.
- **Linux**: 주소 공간 분할과 커널 매핑 위에서 Page Cache와 LRU 근사 교체 정책을 돌리고 Huge Pages로 대용량 메모리에 대응한다. 여기에 NX, ASLR, KPTI 같은 보안 기법까지 VM에 깊게 엮여 있다.

---

## 4. 용어 정리

- `Demand Zeroing`: 요청 시 바로 초기화하지 않고 실제 접근 시점에 폴트로 할당과 초기화를 처리하는 기법.
- `Copy-On-Write (COW)`: 우선 공유하다가 쓰기가 일어나는 시점에 복사하는 기법.
- `Resident Set`: 프로세스가 물리 메모리에 올려 두고 유지하는 페이지 집합.
- `Clustering`: 디스크 I/O 효율을 높이려고 여러 페이지를 묶어 한 번에 처리하는 기법.
- `Page Cache`: 파일 데이터를 메모리에 캐시해 두고 재사용하는 컴포넌트.
- `Kernel Logical Address`: Direct Mapping으로 연결된 연속적인 커널 주소 영역.
- `Kernel Virtual Address`: `vmalloc`으로 할당하는 가상 연속 커널 주소 영역.
- `NX Bit`: 실행 금지 비트.
- `ASLR`: 주소 공간 배치 무작위화.
- `KPTI`: 커널 페이지 테이블 격리.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 23: Complete Virtual Memory Systems](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-complete.pdf)
