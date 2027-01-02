---
title: "[OSTEP] 20. Paging: Smaller Tables"
published: 2026-01-26 19:00:00
image: "./images/20_3.png"
description: "Linear Page Table의 과도한 메모리 사용량을 줄이는 기법들을 정리한 OSTEP 20장 노트다. Bigger Pages, Hybrid(Paging+Segmentation), Multi-level Page Table, Inverted Page Table, Page Table Swapping까지 차례로 다룬다."
tags: [OS, Linux, OSTEP, Memory, Paging, Optimization]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 20장(Paging: Smaller Tables)을 읽고 정리한 노트다.

앞선 장에서 페이징 동작과 TLB 가속으로 시간(Time) 문제를 어느 정도 잡았다. 근데 아직 큰 숙제가 하나 남아 있다. 바로 **Page Table의 공간(Space) 비용**이다. Page Table은 프로세스마다 하나씩 들고 있어야 하니 메모리 소모가 만만치 않다.

32-bit 주소 공간에 4KB Page, 4-byte PTE를 쓴다고 가정해 계산해 보면 바로 감이 온다.

- 가상 페이지 수: $2^{32} / 2^{12} = 2^{20}$ (약 100만 개)
- Page Table 크기: $2^{20} \times 4\text{B} = 4\text{MB}$
- 프로세스 100개면: **$400\text{MB}$** 가 Page Table로만 빠질 수 있다.

---

## 1. 간단한 해결책: Bigger Pages

제일 먼저 떠오르는 방법은 그냥 **Page Size를 키워서** 페이지 수(=PTE 수)를 줄이는 거다.

32-bit 주소 공간에서 Page Size를 $4\text{KB} \rightarrow 16\text{KB}$로 키우면 숫자가 이렇게 바뀐다.

- Offset: $12\text{bit} \rightarrow 14\text{bit}$
- VPN: $20\text{bit} \rightarrow 18\text{bit}$
- PTE 개수: $2^{20} \rightarrow 2^{18}$
- Page Table: $4\text{MB} \rightarrow 1\text{MB}$

Page Size를 4배 키우면 Page Table 크기도 딱 4배 줄어든다.

### 단점: Internal Fragmentation

근데 페이지가 커질수록 프로세스가 실제로 안 쓰는 공간이 페이지 안에 남으면서 **내부 단편화(Internal Fragmentation)** 가 커진다. 그래서 대부분의 시스템은 기본 페이지를 $4\text{KB}$나 $8\text{KB}$처럼 작게 두고 필요할 때만 큰 페이지를 쓰는 쪽으로 타협한다.

---

## 2. Hybrid 접근법: Paging + Segmentation

애초에 Linear Page Table이 이렇게 큰 이유는 안 쓰는 가상 주소 영역까지 PTE를 전부 만들어 들고 있어서다. 보통 프로세스 주소 공간은 Code, Heap, Stack만 군데군데 쓰고 가운데에 큰 Hole(빈 공간)이 비어 있는 경우가 많다.

![Figure 20.1 16KB Address Space with 1KB Pages](./images/20_1.png)
*Figure 20.1: 대부분이 비어 있는(Sparse) 주소 공간의 예시. 이 빈 공간을 위해 Page Table을 다 들고 있는 건 낭비다.*

여기서 나온 아이디어가 **"세그먼트별로 Page Table을 따로 두자"** 다.

- Code segment용 Page Table
- Heap segment용 Page Table
- Stack segment용 Page Table

이때 Segmentation의 Base/Bounds 개념을 그대로 재활용한다.

- **Base**: 해당 세그먼트 Page Table의 시작 물리 주소
- **Bounds**: 해당 Page Table의 끝(=유효한 페이지 개수)

### 장점

- Hole 구간을 위한 PTE를 아예 안 만드니 희소(Sparse) 주소 공간에서 공간 낭비를 크게 줄인다.

### 단점: External Fragmentation(다시 등장)

이 방식은 PTE 개수에 따라 Page Table이 차지하는 메모리 크기가 제각각 달라진다. 물리 메모리에서 딱 맞는 빈 공간을 찾아 끼워 넣어야 하는 문제가 또 생겨 External Fragmentation 성격의 복잡성이 다시 돌아온다.

게다가 문맥 교환할 때 세그먼트별 Base/Bounds도 같이 갈아 끼워야 해서 구현과 관리 부담이 커진다.

---

## 3. Multi-level Page Tables

Hybrid가 Segmentation을 다시 끌어온 타협이라면 Multi-level은 아예 **Page Table 자체를 Paging하자**는 접근이다.

![Figure 20.2 A Page Table for 16KB Address Space](./images/20_2.png)
*Figure 20.2: 대부분이 Invalid인 Linear Page Table. 쓰지도 않는 공간이 너무 많이 잡혀 있다.*

핵심 구조는 세 줄로 정리된다.

1. Linear Page Table을 페이지 크기 단위로 잘게 조각낸다.
2. 어떤 조각(Page Table Page) 안에 유효한 PTE가 하나도 없으면 그 조각은 아예 할당하지 않는다.
3. 대신 어느 조각이 실제로 올라와 있는지 추적할 상위 구조인 **Page Directory**를 둔다.

### 3.1 시각화: Linear vs Multi-level

Multi-level이 무슨 일을 하는지 한눈에 보여 주는 그림이 Figure 20.3이다.

- **Linear**: 주소 공간 중간이 텅 비어 있어도 거기에 해당하는 Page Table Page까지 전부 메모리에 올려 둬야 한다.
- **Multi-level**: Page Directory가 실제로 쓰는 조각만 Valid로 표시하고 나머지 조각은 Not Allocated 상태로 비워 둔다.

![Figure 20.3 Linear vs Multi-level](./images/20_3.png)
*Figure 20.3: Linear(좌) vs Multi-level(우). 중간 Page Table Page를 아예 없애고 Page Directory로 필요한 조각만 추적한다.*

### 3.2 Page Directory / PDE의 의미

- Page Directory에는 Page Table의 각 조각(Page Table Page)마다 엔트리가 하나씩 들어간다.
- 이 엔트리가 **PDE(Page Directory Entry)** 다.

PDE에는 최소한 두 가지가 들어간다.

- **Valid Bit**
- **PFN** (해당 Page Table Page가 올라간 물리 프레임 번호)

근데 PDE의 Valid는 PTE의 Valid와 의미가 살짝 다르다.

- **PDE Valid**: 이 PDE가 가리키는 Page Table Page 안에 Valid PTE가 최소 1개라도 있다는 뜻이다.
- **PDE Invalid**: 그 조각 자체가 없으며 PFN 등 나머지 필드는 정의되지 않는다.

### 3.3 장단점 (Time–Space Trade-off)

#### 장점(Space)

- 실제로 쓰는 주소 공간에 비례해서만 Page Table 공간을 할당하니 Sparse Address Space에 강하다.
- 조각을 페이지 단위로 관리해서 OS가 Page Table을 늘릴 때도 그냥 빈 페이지 하나 잡아 붙이면 된다.
- 연속된 큰 물리 메모리 덩어리를 찾을 필요도 없어진다.

#### 단점(Time)

- 2-level 기준으로 TLB Miss가 나면 Page Walk 과정에서 추가 메모리 접근이 2번 필요하다.
    1. Page Directory 접근
    2. Page Table 접근

---

## 4. Multi-level을 손으로 따라가기: Detailed Example

OSTEP는 Multi-level 인덱싱이 실제로 어떻게 돌아가는지 작은 예제로 풀어 둔다.

**가정:**

- 주소 공간: $16\text{KB}$
- 페이지 크기: $64\text{B}$
- 가상 주소: $14\text{bit}$ (VPN $8\text{bit}$ + Offset $6\text{bit}$)
- PTE 크기: $4\text{B}$

Linear Page Table이면 $2^8 = 256$ 엔트리가 생기고 크기는 $256 \times 4\text{B} = 1\text{KB}$가 된다. 페이지 하나가 $64\text{B}$니 이 $1\text{KB}$ Page Table은 $1024 / 64 = 16$개의 Page Table Page로 쪼개진다. 각 Page Table Page에는 $64 / 4 = 16$개의 PTE가 들어간다.

### 4.1 주소공간 예시 (Figure 20.4)

![Figure 20.4 Address Space Example](./images/20_4.png)
*Figure 20.4: 16KB 주소공간 + 64B 페이지 예시.*

### 4.2 Page Directory와 조각난 Page Table (Figure 20.5)

Figure 20.5는 Page Directory가 어느 Page Table Page(PFN 100, 101 등)를 가리키는지, 또 그 조각 안에 어떤 PTE가 들어 있는지 3단(Directory / PT page / PT page)으로 보여 준다.

![Figure 20.5 Page Directory and Pieces of Page Table](./images/20_5.png)
*Figure 20.5: Page Directory(좌)와 Page Table 조각(중/우). Linear의 16페이지 대신 3페이지만 할당하는 예시다.*

**핵심:**

- Linear였다면 Page Table Page 16개를 전부 잡아야 한다.
- Multi-level에서는 Page Directory 1페이지와 실제로 쓰는 PT 조각 2페이지, 총 **3페이지만** 할당하면 된다.

### 4.3 주소 변환 예시 (계산)

OSTEP는 예시 주소 `0x3F80`(VPN 254의 0th byte)을 직접 변환해 보여 준다.

이 예제에서는 VPN $8\text{bit}$를 상위 $4\text{bit}$와 하위 $4\text{bit}$로 반반 나눠 쓴다.

- 상위 $4\text{bit}$: **Page Directory Index**
- 하위 $4\text{bit}$: **Page Table Index**

변환은 세 단계로 진행된다.

1. **PD Index 추출**: `1111` ($15$) → Directory의 마지막 엔트리를 확인한다.
2. **PT Index 추출**: `1110` ($14$) → 해당 PT Page의 14번째 엔트리를 확인한다.
3. **물리 주소 계산**: 결과 PTE가 $\text{PFN} = 55$라면 PFN을 시프트해 오프셋과 더한다.
    - $\text{PhysAddr} = (55 \ll 6) + \text{Offset}$
    - Offset이 0이면 최종 주소는 `0x0DC0`

#### 제어 흐름 (Control Flow)

이 주소 변환 흐름을 코드로 옮겨 보면 Linear 방식보다 메모리 접근이 한 번 더 붙는(Directory → Table) 구조가 바로 보인다.

```c
// 1. 가상 주소 분해
VPN = (VirtualAddress & VPN_MASK) >> SHIFT
(PDIndex, PTIndex) = Split(VPN)

// 2. Page Directory 접근 (첫 번째 메모리 접근)
PDEAddr = PageDirBase + (PDIndex * sizeof(PDE))
PDE = AccessMemory(PDEAddr)

if (PDE.Valid == False) {
    RaiseException(SEGMENTATION_FAULT) // 존재하지 않는 조각
} else {
    // 3. Page Table 접근 (두 번째 메모리 접근)
    // PDE.PFN은 해당 Page Table Page의 물리 주소를 가리킴
    PTEAddr = (PDE.PFN << SHIFT) + (PTIndex * sizeof(PTE))
    PTE = AccessMemory(PTEAddr)

    if (PTE.Valid == False) {
        RaiseException(SEGMENTATION_FAULT) // 유효하지 않은 페이지
    } else if (CanAccess(PTE.ProtectBits) == False) {
        RaiseException(PROTECTION_FAULT)
    } else {
        // 4. TLB 업데이트 및 재실행
        TLB_Insert(VPN, PTE.PFN, PTE.ProtectBits)
        RetryInstruction()
    }
}
```

---

## 5. 더 깊은 계층: More Than Two Levels

왜 2-level에서 끝나지 않을까? 원래 목표가 **"각 레벨의 조각이 한 페이지 안에 딱 들어가게 만들자"** 인데 Page Directory 자체가 한 페이지를 넘어 커질 수 있어서다.

**OSTEP 예제:**

- VA = $30\text{bit}$
- Page = $512\text{B}$ → Offset $9\text{bit}$
- VPN = $21\text{bit}$
- PTE $4\text{B}$ → 한 페이지($512\text{B}$)에 PTE 128개 → 인덱스에 $7\text{bit}$ 필요

$21\text{bit}$ VPN 중 하위 $7\text{bit}$를 PT Index로 떼고 나면 상위에 $14\text{bit}$가 남는다. 근데 Directory가 $2^{14}$ 엔트리고 PDE가 $4\text{B}$라면 Directory 크기가 $2^{14} \times 4\text{B} = 64\text{KB}$, 무려 **128페이지**나 된다. 이러면 Directory도 한 페이지에 넣자는 원칙이 깨지니 Directory를 한 번 더 Paging하고 상위 Directory를 얹어 트리를 더 깊게 만든다.

---

## 6. Inverted Page Tables

Multi-level과는 아예 다른 방향에서 공간을 줄이는 방식이 **Inverted Page Table**이다.

- 프로세스마다 Page Table을 따로 두는 대신 시스템 전체에 **단 하나의 Page Table**만 둔다.
- 엔트리는 **물리 페이지(Physical Page)마다 하나씩** 잡는다.

각 엔트리에는 대략 두 가지 정보가 들어간다.

- 이 물리 페이지를 어느 프로세스가 쓰는지
- 그 프로세스의 어떤 VPN이 매핑돼 있는지

대신 **Lookup**이 까다로워진다. 가상 주소(VPN)로 PFN을 찾으려면 테이블을 뒤져야 하는데 선형 탐색은 너무 느리다. 그래서 보통 **해시(Hash)** 를 얹어 탐색 속도를 끌어올린다 (예: PowerPC).

---

## 7. Swapping the Page Tables to Disk

여기까지는 Page Table이 늘 커널 소유의 물리 메모리에 올라가 있다고 가정했다. 근데 이런 기법들을 다 써도 Page Table이 너무 커질 때가 있다. 일부 시스템은 Page Table을 **Kernel Virtual Memory**에 올려 두고 메모리 압박이 심해지면 Page Table 일부도 **디스크로 Swap Out** 한다.

---

## 8. 요약 (Summary)

- **Bigger Pages**: Page Table은 줄어들지만 Internal Fragmentation이 커진다.
- **Hybrid (Paging + Segmentation)**: Hole 낭비는 피하지만 Page Table이 가변 크기로 흩어지면서 외부 단편화 성격의 문제와 관리 복잡성이 다시 생긴다.
- **Multi-level Page Table**: Page Table을 Page-sized 조각으로 나누고 실제로 쓰는 조각만 할당한다.
  - Sparse Address Space에 강하다.
  - TLB Miss가 나면 Page Walk 비용(추가 메모리 접근)이 늘어난다.
- **More Than Two Levels**: Directory까지 한 페이지 단위(Page-sized Unit)로 맞추려면 트리를 더 깊게 쌓아야 한다.
- **Inverted Page Table**: 물리 페이지당 1엔트리로 공간을 줄이는 대신 Lookup을 해시 같은 구조로 풀어낸다.
- **Swapping PT to Disk**: Page Table마저 메모리에 다 못 두면 일부를 디스크로 내릴 수도 있다.

---

## 9. 용어 정리

- `Linear Page Table`: VPN을 인덱스로 바로 접근하는 배열형 페이지 테이블.
- `Internal Fragmentation`: 할당 단위(페이지) 내부에서 남는 낭비.
- `Hybrid (Paging + Segmentation)`: 세그먼트별로 별도 Page Table을 두는 접근.
- `Page Directory`: Page Table 조각들의 존재와 위치를 추적하는 상위 테이블.
- `PDE (Page Directory Entry)`: Page Directory의 엔트리 (조각 존재 여부, PFN 등).
- `Multi-level Page Table`: Page Directory를 루트로 두는 트리형 페이지 테이블.
- `Page Walk`: TLB Miss가 났을 때 Page Table을 따라가며 변환 정보를 찾는 과정.
- `Inverted Page Table`: 물리 페이지당 엔트리 하나를 두는 단일 페이지 테이블 구조.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 20: Paging: Smaller Tables](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-smalltables.pdf)
