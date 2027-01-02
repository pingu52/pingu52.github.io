---
title: "[OSTEP] 44. Flash-based SSDs"
published: 2026-02-10 20:00:00
image: "./images/44_1.png"
description: "NAND 플래시 기반 SSD의 erase-before-program 제약과, 이를 숨기고 블록 디바이스처럼 동작하게 만드는 FTL(로그 구조, GC, 매핑 테이블, wear leveling) 설계를 정리한 노트다."
tags: [OS, Linux, OSTEP, Storage, SSD, FTL, NAND]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 44장(Flash-based SSDs)을 읽고 정리한 노트다.

앞 장들에서는 플래터가 돌고 암이 움직이는 HDD를 기준으로 스토리지와 파일 시스템을 다뤘다. 근데 요즘 성능이 중요한 스토리지 자리는 대부분 **SSD**(Solid-State Drive)가 차지하고 있다.

SSD는 기계적인 구동부가 없어서 seek나 회전 지연이 없다. 대신 트랜지스터 기반의 NAND 플래시를 쓰다 보니 HDD에는 없던 까다로운 제약이 따라붙는다. 그 제약을 밑에서 숨기고 OS 눈에는 여전히 평범한 블록 디바이스처럼 보이게 만들어 주는 계층이 바로 **FTL**(Flash Translation Layer)이다.

---

## 1. 플래시 메모리의 물리적 특성

### 1.1 용어 주의: 블록과 페이지

플래시에서도 block, page라는 단어를 쓰긴 하는데 디스크나 VM에서 쓰던 뜻이랑 다르다.

- **페이지(page)**: 읽기(read)와 쓰기(program) 단위. 보통 수 KB(예: 4 KiB)다.
- **블록(block, erase block)**: 지우기(erase) 단위. 보통 수백 KB 이상(예: 128 KiB, 256 KiB)이다.
- 플래시 칩은 여러 **bank/plane**으로 이뤄지고 각 bank/plane은 많은 block, 각 block은 많은 page로 구성된다.

![Figure 44.1: Pages Within Blocks](./images/44_1.png)

### 1.2 3가지 기본 연산: read / erase / program

플래시의 기본 연산은 딱 3개인데 여기서 모든 난제가 시작된다.

1. **read(페이지)**  
   임의 위치라도 빠르게 읽는다. 대략 수십 $\mu\mathrm{s}$ 수준이다.

2. **erase(블록)**  
   쓰기 전에 반드시 거쳐야 한다. 블록 단위로만 지울 수 있고 비용이 제일 크다(대략 수 $\mathrm{ms}$ 수준).  
   erase는 블록 안의 모든 비트를 1로 만드는 동작이라 기존 내용은 싹 날아간다.

3. **program(페이지)**  
   erase 이후에만 할 수 있고 페이지를 한 번 program하면 같은 페이지를 다시 program할 수 없다.  
   보통 1을 0으로만 바꾸는 방향으로 동작한다.

이 제약을 상태 전이로 보면 바로 감이 온다.

- 초기: INVALID
- erase 후: ERASED
- program 후: VALID
- VALID 페이지를 다시 program: error
- 내용을 바꾸려면 그 페이지가 속한 블록 전체를 erase해야 한다.

### 1.3 성능과 신뢰성

플래시는 read는 빠른데 program과 erase가 훨씬 비싸다. 신뢰성 이슈도 같이 안고 간다.

- **wear out**: 블록은 program/erase(P/E) 사이클을 반복하면 닳아서 열화된다.
- **disturbance**: 인접 페이지 비트가 뒤집히는 read/program disturb가 생길 수 있다.

![Figure 44.2: Raw Flash Performance](./images/44_2.png)

---

## 2. FTL: 플래시를 블록 디바이스처럼 보이게 하기

OS는 저장 장치를 여전히 LBA 기반 블록 배열로 본다. 근데 플래시는 overwrite가 안 되고 erase 단위도 크다. 이 간극을 메우는 계층이 **FTL**이다.

FTL이 맡는 목표는 크게 3가지다.

- **주소 변환**: 논리 주소(LBA) $\to$ 물리 페이지 주소(PPA)
- **write amplification 최소화**: 내부 복사나 GC로 생기는 추가 쓰기 줄이기
- **wear leveling**: 특정 블록만 집중적으로 닳지 않게 P/E 사이클 분산하기

SSD 내부는 플래시 칩들과 volatile memory(SRAM/DRAM), 컨트롤 로직으로 구성되고 FTL은 컨트롤 로직의 핵심이다.

![Figure 44.3: SSD Logical Diagram](./images/44_3.png)

---

## 3. 나쁜 접근: direct-mapped FTL

PDF에서 먼저 짚는 **direct-mapped** 방식은 논리 페이지와 물리 페이지를 일대일로 고정한다.

- 논리 페이지 $N$은 물리 페이지 $N$에 고정된다.
- write(논리 페이지 $N$) 하나를 처리하려면
  - 해당 페이지가 속한 블록 전체를 읽고
  - 블록을 erase한 뒤
  - 원래 데이터들과 바뀐 페이지를 다시 program해야 한다.
- 쓰기 한 번에 블록 크기에 비례하는 write amplification이 터진다. 게다가 hot data overwrite가 특정 블록을 금방 죽게 만들어 신뢰성도 최악이다.

성능이나 수명 어느 쪽으로 봐도 실전에서는 못 쓰는 방식이다.

---

## 4. 좋은 접근: log-structured FTL

현대 FTL은 대부분 **log-structured** 방식이다.

- overwrite를 하지 않고
- 다음 free page에 append 방식으로 program한다.
- 대신 **mapping table**로 논리 주소가 지금 어디에 있는지 추적한다.

작은 랜덤 쓰기가 내부적으로는 큰 순차 쓰기 형태로 바뀌어서 erase 빈도를 낮추고 성능을 끌어올린다.

### 4.1 매핑 테이블은 왜 필요한가

논리 블록 $L$에 쓸 때마다 물리 위치가 바뀌니 read(L)이 들어왔을 때 현재 물리 위치를 알아야 한다.

- mapping table: $L \mapsto P$

### 4.2 매핑 정보는 전원 꺼지면 어떻게 되나

매핑 테이블은 volatile memory에 올라가 있어서 전원이 나가면 사라진다. 그래서 SSD는 매핑 정보를 복구할 수 있어야 한다.

- 가장 단순한 방식은 각 페이지의 OOB(out-of-band)에 논리 주소 정보를 적어 두고 부팅 시 전체를 스캔해 매핑 테이블을 재구성하는 거다.
- 근데 대용량 SSD에서는 스캔 비용이 너무 크다.
- 그래서 고급 SSD는 logging이나 checkpointing으로 복구 시간을 줄이기도 한다.

---

## 5. 가비지 컬렉션(GC)과 write amplification

log-structured에도 대가가 있다. overwrite가 쌓이면 구버전 데이터가 **garbage**로 남는다.

FTL은 주기적으로 GC를 돌린다.

- garbage가 포함된 블록을 고른다.
- 그 블록의 live page만 읽어서 새 위치로 옮긴다.
- 블록을 erase해서 free 공간을 확보한다.

GC가 만드는 핵심 부작용이 **write amplification**이다.

$$
\mathrm{WA} = \frac{\text{FTL이 플래시에 실제로 쓴 바이트}}{\text{호스트가 요청한 바이트}}
$$

### 5.1 TRIM이 왜 필요한가

호스트가 파일을 지워도 SSD는 그 LBA가 더 이상 필요 없다는 걸 모른다. 그냥 live로 착각하고 불필요한 복사를 계속할 수 있다.

**TRIM**은 호스트가 더 이상 필요 없는 LBA 범위를 SSD에 알려 줘서 GC 효율을 높인다.

추가로 많은 SSD는 **overprovisioning**으로 여유 공간을 미리 떼어 둔다. 그래야 GC를 더 늦추고 백그라운드에서 처리하기 쉬워진다.

---

## 6. 매핑 테이블 크기 문제와 3가지 설계

log-structured는 보통 페이지 단위로 유연하게 쓰니까 이상적으로는 논리 페이지마다 매핑 엔트리가 하나씩 있어야 한다. 문제는 그 크기다.

- SSD 용량: $C$
- 페이지 크기: $B_{\mathrm{page}}$
- 포인터 크기: $B_{\mathrm{ptr}}$ (예: 4 B)

$$
N_{\mathrm{page}} = \frac{C}{B_{\mathrm{page}}}, \quad
M_{\mathrm{map}} = N_{\mathrm{page}} \cdot B_{\mathrm{ptr}}
$$

예를 들어 1 TiB SSD에 4 KiB 페이지, 4 B 포인터면 매핑 테이블만 대략 1 GiB 수준이 된다.

이 때문에 여러 절충안이 나왔다.

### 6.1 블록 단위 매핑(block-based mapping)

- **장점**: 엔트리 수가 블록 단위로 줄어서 테이블이 작아진다.
- **단점**: small write에서 기존 블록의 live 데이터를 대량 복사해야 해서 write amplification이 커진다.

### 6.2 하이브리드 매핑(hybrid mapping)

PDF에서 대표적으로 다루는 절충안이다.

- 대부분은 블록 매핑 방식인 **data table**로 관리한다.
- 소수의 **log block**만 페이지 매핑 방식인 **log table**로 따로 유지한다.
- 쓰기는 log block에 append한다.
- log block이 찼거나 정책상 필요해지면 merge로 data block을 재구성한다.

merge에는 3가지 케이스가 있다.

- **switch merge**: 가장 이상적인 경우다. log block이 순서대로 꽉 차서 그대로 data block으로 전환하면 끝이다.
- **partial merge**: 일부만 덮였으면 나머지 live page를 읽어 합쳐서 재구성한다.
- **full merge**: overwrite가 여기저기 흩어져서 여러 블록을 모아 다시 조립해야 한다. 비용이 제일 커서 피해야 한다.

### 6.3 페이지 매핑 + 캐싱(page mapping plus caching)

페이지 매핑은 유지하되 working set의 translation만 메모리에 캐싱하는 방식도 연구된다. working set이 작으면 잘 먹히지만 working set이 커지면 translation miss 때문에 추가 read/write가 붙을 수 있다.

---

## 7. wear leveling

log-structured와 GC가 기본적으로 쓰기 부하를 퍼뜨려 주긴 하지만 빈틈이 남는다.

어떤 블록이 long-lived data로 가득 차 있으면 overwrite가 안 일어나니 GC로는 회수되지 않는다. 그러면 그 블록은 P/E 사이클을 거의 안 타는 반면 나머지 블록들만 집중적으로 닳는 불균형이 생긴다.

그래서 FTL은 가끔 이런 블록의 live data를 다른 곳으로 옮겨 놓는다. 해당 블록도 다시 쓰기 대상이 되게 만들어 P/E 사이클을 평준화하는 거다. 이 과정 때문에 write amplification이 늘긴 하지만 SSD 수명을 지키려면 필수다.

---

## 8. SSD 성능과 비용 감각

SSD는 랜덤 I/O에서 HDD를 압도한다. 반면 순차 I/O에서는 격차가 상대적으로 줄어든다.

![Figure 44.4: SSD vs HDD Performance](./images/44_4.png)

cost per GB는 여전히 HDD 쪽이 유리하다. 그래서 데이터센터에서는 hot 데이터는 SSD에, cold 데이터는 HDD에 두는 혼합 구성도 흔하다.

---

## 9. 요약

- 플래시는 erase-before-program 제약 때문에 overwrite가 안 되고 erase가 비싸다.
- FTL은 플래시 위에 블록 디바이스 인터페이스를 구현하면서 성능과 수명 목표를 같이 맞춰야 한다.
- direct-mapped 같은 단순 고정 매핑은 write amplification과 wear out 때문에 실용적이지 않다.
- 대부분의 SSD는 log-structured FTL을 쓰는데 GC 과정에서 write amplification이 따라온다.
- page-level mapping은 유연하지만 테이블이 커져서 block/hybrid/caching 절충안이 나온다.
- wear leveling은 수명 확보에 필수고 역시 추가 write amplification을 동반한다.

---

## 10. 용어 정리

- `NAND Flash`: SSD의 주 저장 매체인 비휘발성 플래시
- `Block (Erase Block)`: erase 단위
- `Page`: read/program 단위
- `FTL`: 논리 블록 요청을 물리 flash 연산(read/erase/program)으로 변환하는 계층
- `Log-structured FTL`: overwrite 대신 append로 쓰기를 처리하는 FTL 설계
- `Garbage Collection`: live page를 옮기고 블록을 erase하여 공간을 회수하는 과정
- `Write Amplification`: 호스트 쓰기 대비 내부 쓰기 총량의 증가 비율
- `Wear Leveling`: P/E 사이클을 블록 전체에 고르게 분산시키는 기법
- `TRIM`: 호스트가 더 이상 필요 없는 LBA 범위를 SSD에 알려 GC 효율을 높이는 명령

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 44: Flash-based SSDs](https://pages.cs.wisc.edu/~remzi/OSTEP/file-ssd.pdf)
