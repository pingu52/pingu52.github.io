---
title: "[OSTEP] 19. 변환 색인 버퍼 (TLB: Translation Lookaside Buffers)"
published: 2026-01-25 21:00:00
image: "./images/19_2.png"
description: "페이징의 메모리 접근 오버헤드를 줄이는 하드웨어 캐시 TLB(Translation Lookaside Buffer)를 정리한 노트다. 기본 알고리즘과 지역성(Locality), 미스 처리 방식, 문맥 교환 시 생기는 문제와 ASID 해결책까지 다룬다."
tags: [OS, Linux, OSTEP, Memory, TLB, Performance]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 19장(Translation Lookaside Buffers)을 읽고 정리한 노트다.

18장에서 본 페이징은 외부 단편화를 없애고 메모리 관리를 유연하게 만들어 주지만 치명적인 비용이 하나 붙는다.

:::note
**주소 변환을 하려면 메모리에 있는 페이지 테이블을 매번 읽어야 한다.**
:::

명령어를 가져오거나(Fetch) 데이터를 읽을(Load) 때마다 메모리 접근 횟수가 최소 2배로 불어나니 시스템 성능이 뚝 떨어진다.

그래서 하드웨어는 최근 주소 변환 결과를 **TLB(Translation Lookaside Buffer)** 에 챙겨 둔다. 같은 페이지에 다시 접근할 때 메모리까지 안 가고 여기서 바로 꺼내 쓰는 구조다.

---

## 1. TLB의 기본 개념 (Basic Algorithm)

TLB는 MMU(Memory Management Unit) 안에 들어 있는 하드웨어 캐시(Cache)로 가상 주소를 물리 주소로 바꾸는 변환 정보를 담아 둔다.

주소 변환이 필요할 때 하드웨어는 메모리의 페이지 테이블을 뒤지기 전에 TLB부터 확인한다. 하드웨어 동작 흐름을 의사 코드(Pseudo-code)로 적어 두면 구조가 바로 보인다.

### 하드웨어 제어 흐름 (TLB Control Flow)

```c
// 0. 가상 주소에서 VPN 추출
VPN = (VirtualAddress & VPN_MASK) >> SHIFT

// 1. TLB 검색
(Success, TlbEntry) = TLB_Lookup(VPN)

if (Success == True) { // TLB Hit (빠름)
    if (CanAccess(TlbEntry.ProtectBits) == True) {
        Offset = VirtualAddress & OFFSET_MASK
        PhysAddr = (TlbEntry.PFN << SHIFT) | Offset
        AccessMemory(PhysAddr)
    } else {
        RaiseException(PROTECTION_FAULT)
    }
}
else { // TLB Miss (느림)
    // 2. 페이지 테이블 조회 (메모리 접근 발생)
    PTEAddr = PTBR + (VPN * sizeof(PTE))
    PTE = AccessMemory(PTEAddr)

    if (PTE.Valid == False) {
        RaiseException(SEGMENTATION_FAULT)
    } else if (CanAccess(PTE.ProtectBits) == False) {
        RaiseException(PROTECTION_FAULT)
    } else {
        // 3. TLB 업데이트 및 명령어 재실행
        TLB_Insert(VPN, PTE.PFN, PTE.ProtectBits)
        RetryInstruction()
    }
}
```

흐름을 두 갈래로 나눠 보면 깔끔하다.

1. **TLB 히트 (Hit)**: 변환 정보가 TLB에 있으면 바로 물리 주소를 계산해 메모리에 접근한다. 페이지 테이블을 읽을 필요가 없다.
2. **TLB 미스 (Miss)**: 없으면 하드웨어가 메모리의 페이지 테이블을 읽어 정보를 가져온다. 그다음 TLB를 갱신하고 명령어를 **재실행(Retry)** 한다. 다시 실행할 때는 이미 캐시에 올라와 있으니 히트가 난다.

---

## 2. 지역성 (Locality): TLB가 작동하는 이유

TLB에 들어가는 항목 수는 보통 32~128개 남짓이다. 근데 이렇게 작은 캐시로도 성능이 확 살아나는 이유가 뭘까? 프로그램이 같은 페이지나 바로 옆 주소를 반복해서 찾는 **지역성(Locality)** 덕분이다.

16바이트 페이지 크기를 쓰는 시스템에서 정수 배열 `a[0]`부터 `a[9]`까지 차례대로 접근하는 상황이다.

![Figure 19.2 Array Access Example](./images/19_2.png)
*Figure 19.2: 배열이 메모리에 배치된 모습. a[0]~a[2]는 같은 페이지(06)에, a[3]~a[6]은 다음 페이지(07)에 들어 있다.*

### 공간 지역성 (Spatial Locality)

그림을 보면 `a[0]`, `a[1]`, `a[2]`가 전부 VPN 06 페이지에 몰려 있다.

1. `a[0]` 접근: **TLB Miss**. VPN 06 정보를 TLB에 올린다.
2. `a[1]` 접근: **TLB Hit**. 06번 정보가 이미 들어 있다.
3. `a[2]` 접근: **TLB Hit**.

처음 한 번만 미스가 나고 나면 같은 페이지 안에 붙어 있는 나머지 데이터는 전부 히트로 처리된다.

### 시간 지역성 (Temporal Locality)

프로그램이 루프(Loop)를 돌면서 이 배열을 여러 번 훑는다고 치자. 두 번째 반복부터는 필요한 페이지 정보가 이미 TLB에 다 올라와 있으니 **100% 히트**가 난다.

---

## 3. TLB 미스 처리: 누가 담당하는가?

TLB 미스가 났을 때 페이지 테이블을 뒤져서 새 정보를 채워 넣는 일은 누가 맡을까? 아키텍처(CISC vs RISC)에 따라 갈린다.

### 3.1 하드웨어 관리 (CISC, 예: x86)

하드웨어가 CR3 레지스터 등으로 페이지 테이블 위치와 구조를 정확히 알고 있다. 1번 섹션 코드처럼 미스가 나면 하드웨어가 직접 페이지 테이블을 탐색(Walk)해서 TLB를 갱신한다.

### 3.2 소프트웨어 관리 (RISC, 예: MIPS)

현대의 많은 RISC 아키텍처는 하드웨어를 단순하게 두려고 소프트웨어 관리 방식을 택한다. 하드웨어가 할 일이 훨씬 줄어든다.

### 하드웨어 제어 흐름 (Software-Managed TLB)

```c
VPN = (VirtualAddress & VPN_MASK) >> SHIFT
(Success, TlbEntry) = TLB_Lookup(VPN)

if (Success == True) { // TLB Hit
    if (CanAccess(TlbEntry.ProtectBits) == True) {
        Offset = VirtualAddress & OFFSET_MASK
        PhysAddr = (TlbEntry.PFN << SHIFT) | Offset
        AccessMemory(PhysAddr)
    } else {
        RaiseException(PROTECTION_FAULT)
    }
}
else { // TLB Miss
    RaiseException(TLB_MISS) // 하드웨어는 예외만 발생시키고 끝!
}
```

실제 동작은 네 단계로 돌아간다.

1. **미스 발생 시**: 하드웨어는 `TLB_MISS` 예외(Exception)만 던지고 손을 뗀다.
2. **트랩 핸들러 실행**: CPU가 커널 모드로 넘어가고 OS의 트랩 핸들러 코드가 돈다.
3. **소프트웨어 처리**: OS가 페이지 테이블을 조회한 뒤 특권 명령어로 TLB를 갱신한다.
4. **재실행**: 트랩에서 리턴(Return-from-trap)해 원래 명령어를 다시 실행한다.

이 방식을 쓰면 하드웨어 설계가 단순해지고 OS가 역방향 페이지 테이블이나 해시 테이블 같은 페이지 테이블 구조를 자유롭게 고를 수 있다.

---

## 4. TLB 항목의 구성 (TLB Contents)

TLB 항목에는 VPN-PFN 매핑 말고도 몇 가지 비트가 더 붙는다.

| VPN | PFN | Valid | Prot | Dirty | ASID |
| :--- | :--- | :--- | :--- | :--- | :--- |

- **Valid Bit**: 이 항목이 유효한 변환 정보를 담고 있는지 표시한다. 페이지 테이블의 Valid 비트와는 역할이 다르며 부팅 직후에는 전부 0이다.
- **Protection Bits**: 읽기·쓰기·실행 권한을 표시한다.
- **Dirty Bit**: 해당 페이지가 수정됐는지 여부를 나타낸다.
- **ASID (Address Space ID)**: 문맥 교환 문제를 풀기 위한 프로세스 식별자다.

---

## 5. 문맥 교환 문제 (Context Switch Issues)

TLB는 프로세스마다 다른 가상 주소를 물리 주소로 바꿔 준다. 근데 프로세스 A에서 프로세스 B로 **문맥 교환(Context Switch)** 이 일어나면 어떻게 될까?

프로세스 A의 VPN 10번과 프로세스 B의 VPN 10번은 전혀 다른 물리 주소를 가리켜야 한다. TLB에 VPN 10번 정보만 덩그러니 남아 있으면 하드웨어는 어느 프로세스 것인지 구분할 방법이 없다.

### 해결책 1: 플러시 (Flush)

문맥 교환이 일어날 때마다 TLB 내용을 전부 비운다(Valid 비트를 0으로 민다).

- **단점**: 프로세스가 바뀔 때마다 초기 미스(Cold-start miss)가 한꺼번에 쏟아져 성능 비용이 크다.

### 해결책 2: ASID (Address Space ID) 활용

![Figure 19.4 Context Switch Problem](./images/19_4.png)
*Figure 19.4: ASID 필드를 붙여 두 프로세스(ASID 1, 2)가 같은 VPN(10)을 쓰더라도 서로 구분할 수 있게 만든 구조다.*

TLB 항목에 **ASID** 필드를 하나 더 둬서 어느 프로세스의 매핑인지 구분한다. 이러면 문맥 교환을 할 때도 TLB를 비울 필요가 없어 성능 저하를 막을 수 있다. PID와 비슷하지만 비트 수는 더 적다.

---

## 6. 교체 정책 (Replacement Policy)

TLB가 꽉 찼을 때 새 항목을 넣으려면 기존 항목 중 하나를 밀어내야 한다. 뭘 버리는 게 나을까?

- **LRU (Least Recently Used)**: 가장 오래 안 쓴 항목을 교체한다. 지역성 원리에 잘 맞아 일반적으로 효율적이다.
- **Random**: 무작위로 골라 교체한다. 구현이 아주 단순하다. 게다가 TLB 크기보다 살짝 큰 데이터를 반복 순회하는 것처럼 LRU가 취약한 패턴에서는 오히려 성능이 더 잘 나오기도 한다.

---

## 7. 요약 (Summary)

- **TLB**에 주소 변환 결과가 올라와 있으면 페이지 테이블을 다시 읽는 비용을 아낀다.
- **시간·공간 지역성**이 높은 접근 패턴에서는 작은 TLB로도 높은 적중률이 나온다.
- **TLB 미스**는 아키텍처에 따라 하드웨어나 OS(소프트웨어)가 처리한다.
- **문맥 교환 시** 생기는 문제는 **ASID**로 효율적으로 해결한다.

다음 장에서는 페이지 테이블 자체의 메모리 사용량을 줄이는 다단계 페이지 테이블을 정리한다.

---

## 8. 용어 정리

- `TLB(Translation Lookaside Buffer)`: 가상-물리 주소 변환 정보를 저장하는 하드웨어 캐시.
- `TLB 히트(Hit)`: 찾는 변환 정보가 TLB에 들어 있는 경우.
- `TLB 미스(Miss)`: 변환 정보가 TLB에 없어 페이지 테이블을 조회해야 하는 경우.
- `공간 지역성(Spatial Locality)`: 참조된 주소와 가까운 주소가 곧 참조될 가능성이 높은 특성.
- `시간 지역성(Temporal Locality)`: 최근에 참조된 주소가 다시 참조될 가능성이 높은 특성.
- `ASID(Address Space ID)`: TLB 안에서 프로세스를 구별하려고 붙이는 식별자.
- `플러시(Flush)`: TLB의 모든 항목을 무효화해 비우는 작업.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 19: Translation Lookaside Buffers](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-tlbs.pdf)
