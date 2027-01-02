---
title: "[OSTEP] 21. Beyond Physical Memory: Mechanisms"
published: 2026-01-28
image: "./images/21_1.png"
description: "물리 메모리보다 큰 가상 주소 공간을 받쳐 주는 Swap Space와 Page Fault 처리 메커니즘을 정리했다. Present Bit의 역할부터 OS의 Page Fault Handler 흐름, Swap Daemon 동작까지 짚어 둔 노트다."
tags: [OS, Linux, OSTEP, Memory, Virtualization, Swap]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 21장(Beyond Physical Memory: Mechanisms)을 읽고 정리한 노트다.

지금까지는 활성 페이지가 전부 물리 메모리에 올라와 있다고 가정했다. 근데 실제 시스템에선 물리 메모리보다 훨씬 큰 프로그램을 돌리기도 하고 여러 프로그램을 동시에 띄워야 한다.

이때 OS가 꺼내 쓰는 카드가 메모리 계층 한 단계 아래에 있는 저장장치(HDD나 SSD)다. 당장 쓰지 않는 페이지는 디스크로 내려 두고 다시 필요해지면 메모리로 올린다. 이런 식으로 물리 메모리보다 훨씬 큰 가상 주소 공간을 받쳐 준다.

---

## 1. 스왑 공간 (Swap Space)

![Figure 21.1 Physical Memory and Swap Space](./images/21_1.png)

OS는 메모리에 다 못 담는 페이지를 임시로 맡겨 두려고 디스크에 **스왑 공간(Swap Space)** 을 미리 잡아 둔다.

- **역할**: 메모리에서 밀려난 페이지를 보관한다.
- **단위**: 스왑 공간은 페이지 크기 단위로 읽고 쓴다.
- **요구사항**: 각 페이지가 스왑 공간 어디(Disk Address)에 들어갔는지 OS가 직접 추적해야 한다.

이 공간이 받쳐 주니까 프로세스 입장에서는 물리 메모리 크기에 묶이지 않고 훨씬 큰 주소 공간을 쓰는 것처럼 돌 수 있다.

---

## 2. 핵심 메커니즘: Valid Bit와 Present Bit

하드웨어가 주소를 변환할 때 따져 봐야 할 건 두 가지다. 먼저 접근해도 되는 정상 매핑인지 보고 실제로 물리 메모리에 올라와 있는지도 확인해야 한다. 그래서 PTE에는 보통 상태 비트 두 개가 들어간다.

- **Valid Bit**:
  - 1: 해당 가상 페이지가 프로세스 주소 공간에 속한다(접근 가능).
  - 0: 주소 공간에 없는 영역이라 접근하는 순간 바로 예외로 처리한다.
- **Present Bit**:
  - 1: 페이지가 물리 메모리에 올라와 있다.
  - 0: 유효한 주소이긴 한데 지금은 메모리에 없고 스왑(디스크)으로 내려가 있다.

둘을 헷갈리지 않는 게 중요하다.

- **Valid 0**: 애초에 잘못된 접근(Invalid Access)이라 스왑 인 대상이 아니다.
- **Valid 1 & Present 0**: 정상 주소인데 메모리에 없을 뿐이라 OS가 디스크에서 다시 끌어와야 한다.

여기서 다루는 **페이지 폴트(Page Fault)** 가 바로 두 번째 상황이다.

---

## 3. 페이지 폴트 (Page Fault) 처리 과정

프로그램이 Valid 1인 페이지에 손을 댔는데 Present가 0이라면? 하드웨어 혼자선 주소 변환을 끝낼 수 없으니 예외를 띄운다. 이게 바로 **Page Fault**다.

디스크 I/O가 껴야 해결되는 문제라 하드웨어가 직접 못 풀고 반드시 OS의 **Page Fault Handler**가 이어받는다.

### 처리 순서 (Control Flow)

1. **예외 발생**: 하드웨어가 PTE를 읽다가 Present 0을 만나면 Page Fault Exception을 낸다.
2. **OS 개입 및 위치 확인**: 제어권을 넘겨받은 OS는 그 페이지가 스왑 공간 어디에 있는지 찾는다. 보통 Present 비트가 0일 땐 PTE의 PFN 필드에 디스크 주소(Disk Address)를 담아 둔다.
3. **빈 프레임 확보**:
   - Free Frame이 남아 있으면 그대로 쓴다.
   - 빈자리가 없으면 Victim Page를 하나 골라 디스크로 내보낸다(Eviction).
4. **디스크 I/O 요청**: OS가 디스크에 페이지 읽기 요청을 걸어 확보한 물리 프레임에 적재하게 한다.
5. **프로세스 차단 (Block)**: 디스크 I/O는 워낙 느리다. 그동안 CPU를 놀릴 수 없으니 Fault를 낸 프로세스를 Blocked 상태로 돌려놓고 다른 Ready 프로세스를 실행한다.
6. **I/O 완료 처리**: 디스크 읽기가 끝나면 인터럽트가 걸리고 OS가 마무리 작업을 한다. 이때 PTE를 새로 고쳐 쓴다.
    - Present Bit를 1로 바꾼다.
    - PFN 필드에 실제 물리 프레임 번호를 채워 넣는다.
7. **재실행 (Retry)**: 이제 Fault를 일으켰던 명령어를 다시 실행(Retry)한다.
    - 다시 돌릴 때 TLB Miss가 한 번 더 날 수 있다. 다만 이번엔 페이지가 메모리에 올라와 있으니(Present 1) TLB가 정상으로 채워지고 명령어도 그대로 통과한다.

---

## 4. 메모리가 가득 찼다면 (Replacement)

근데 당장 쓸 Free Frame이 하나도 없으면 어떻게 할까. 결국 이미 올라와 있는 페이지 중 하나를 골라 쫓아내야 한다. 이걸 **페이지 교체(Page Replacement)** 라고 부른다.

여기서 엉뚱한 페이지를 계속 내보내면 성능이 곤두박질칠 수 있다. 어떤 기준으로 내보낼 페이지를 고를지는 정책(Policy) 문제라 다음 장에서 따로 다룬다.

---

## 5. 스왑 데몬 (The Swap Daemon)

메모리가 진짜 바닥날 때까지 기다렸다가 그때 가서 페이지를 비우면 너무 늦다. OS 입장에선 평소에도 여유 프레임을 어느 정도 남겨 두는 편이 훨씬 안정적이다. 그래서 **High Watermark (HW)** 와 **Low Watermark (LW)** 두 기준선을 둔다.

- 여유 메모리가 LW 아래로 내려가면 백그라운드 스레드가 깨어나서 일을 시작한다.
- 여유 메모리를 HW까지 다시 채워 놓으면 그대로 대기(Sleep) 상태로 돌아간다.

이 백그라운드 스레드를 **Swap Daemon** 혹은 **Page Daemon**이라고 부른다. 하는 일은 크게 세 가지다.

- 여유 프레임을 미리 비워(Free) 확보해 둔다.
- Page Fault Handler가 매번 교체 작업까지 떠안고 오래 끌지 않게 부담을 덜어 준다.
- 여러 페이지를 한데 묶어 한 번에 쓰는 Clustering 같은 방식으로 디스크 효율도 끌어올릴 수 있다.

---

## 6. 요약 (Summary)

물리 메모리 한계를 넘기기 위한 핵심 메커니즘을 정리하면 이렇다.

- **Swap Space**: 디스크 일부를 메모리 확장 공간으로 쓴다.
- **Present Bit**: 페이지가 지금 메모리에 있는지 디스크에 내려가 있는지 구분한다.
- **Page Fault**: Present 0인 페이지에 접근할 때 생기며 OS가 디스크 I/O로 처리한다.
- **Swap Daemon**: 백그라운드에서 여유 메모리를 미리 확보해 시스템 효율을 챙긴다.

여기까지가 스왑을 실제로 돌리는 방법이다. 다음 장에선 메모리가 찼을 때 어떤 페이지를 내보낼지 고르는 교체 정책으로 넘어간다.

---

## 7. 용어 정리

- `Swap Space`: 메모리에서 밀려난 페이지를 임시로 보관하려고 디스크에 미리 잡아 둔 공간.
- `Present Bit`: 해당 페이지가 물리 메모리에 올라와 있는지(1) 스왑 공간에 내려가 있는지(0) 표시하는 PTE 비트.
- `Page Fault`: 프로그램이 접근하려는 유효한 페이지가 물리 메모리에 없을 때 하드웨어가 띄우는 예외(Exception).
- `Page Fault Handler`: 페이지 폴트가 났을 때 실행되는 OS 코드. 디스크에서 페이지를 읽어 메모리에 올려 둔다.
- `Swap Daemon (Page Daemon)`: 여유 공간이 Low Watermark 아래로 떨어졌을 때 백그라운드에서 돌아 페이지를 스왑 아웃시키는 커널 스레드.
- `High/Low Watermark`: 스왑 데몬이 동작을 시작(Low)하고 멈추는(High) 기준이 되는 여유 메모리 임계값.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 21: Beyond Physical Memory: Mechanisms](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-beyondphys.pdf)
