---
title: "[OSTEP] 36. I/O Devices"
published: 2026-02-07 15:00:00
image: "./images/36_1.png"
description: "운영체제가 I/O 장치와 주고받는 기본 방식(Polling, Interrupt, DMA)과 장치 차이를 감춰 주는 디바이스 드라이버 구조를 정리했다."
tags: [OS, Linux, OSTEP, Persistence, IO, DMA]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 36장(I/O Devices) 정리 노트다.

병행성(Concurrency) 파트를 끝내고 이제 운영체제의 세 번째 큰 축인 **영속성(Persistence)** 으로 넘어간다. 영속성을 제대로 보려면 우선 OS가 데이터를 넣고 빼는 I/O 장치랑 어떻게 대화하는지부터 짚어야 한다. Polling, Interrupt, DMA 같은 기본 메커니즘이랑 이걸 한데 감싸 주는 디바이스 드라이버까지 차례대로 정리해 봤다.

---

## 1. 시스템 아키텍처 (System Architecture)

CPU와 메인 메모리는 아주 빠른 메모리 버스(memory bus)로 바로 붙어 있다. 그 아래로 각종 장치를 꽂기 위한 버스가 계층처럼 이어진다.

- **Memory bus**: CPU와 DRAM 사이를 잇는 제일 빠른 경로
- **General I/O bus**: PCIe처럼 그래픽이나 고속 네트워크가 붙는 고성능 I/O 버스
- **Peripheral bus**: SATA, SCSI, USB처럼 디스크나 키보드가 붙는 상대적으로 느린 주변장치 버스

### 1.1 왜 계층 구조인가

버스를 계층으로 나누는 배경에는 물리적 제약과 비용 문제가 깔려 있다.

- 버스가 빠를수록 신호 무결성을 지키려면 길이가 짧아야 하고 멀리까지 많은 장치를 달기 어렵다.
- 빠르고 복잡한 버스일수록 구현 비용도 같이 올라간다.

그래서 고성능 장치는 CPU에 가까운 고속 버스에 붙이고 나머지는 한 단계 아래 버스에 달아 두는 계층 구조가 자연스럽게 자리 잡았다.

![Figure 36.1 System Architecture](./images/36_1.png)

![Figure 36.2 Modern System Architecture](./images/36_2.png)

---

## 2. 표준 장치와 인터페이스 (Canonical Device)

장치는 크게 두 덩어리로 나눠 볼 수 있다.

- **Interface**: OS가 장치를 제어하려고 읽고 쓰는 레지스터 모음
- **Internals**: 컨트롤러, 마이크로컨트롤러, 펌웨어, 내부 메모리 등 실제 일을 처리하는 장치 안쪽

### 2.1 장치 인터페이스의 전형

대부분의 장치는 보통 레지스터 세 개를 내어 준다.

- **Status register**: 장치 상태(준비됨, 바쁨, 오류 등)
- **Command register**: 시킬 동작 지정(읽기, 쓰기, 리셋 등)
- **Data register**: 데이터를 주고받는 통로

OS 입장에서는 이 레지스터만 읽고 쓰면 장치를 움직일 수 있다. 안쪽의 복잡한 일은 장치가 알아서 처리한다.

![Figure 36.3 A Canonical Device](./images/36_3.png)

---

## 3. 표준 프로토콜과 Polling (Canonical Protocol)

제일 단순한 제어 방식은 폴링(polling)이다. OS가 상태 레지스터를 계속 들여다보면서 장치가 준비될 때까지 기다린다.

### 3.1 폴링 기반 프로토콜 흐름

코드로 적으면 딱 이 흐름이다.

```c
// 1) 장치가 준비될 때까지 대기
while (STATUS == BUSY) { /* spin */ }

// 2) 데이터 레지스터에 필요한 데이터 채우기
write_data_to_DATA_register();

// 3) 커맨드 레지스터에 명령 기록
write_command_to_COMMAND_register();

// 4) 완료될 때까지 다시 대기
while (STATUS == BUSY) { /* spin */ }
```

### 3.2 폴링의 장단점

- 장점: 구현이 단순하고 동작을 예측하기 쉽다.
- 단점: 장치가 느릴수록 CPU가 빈 루프만 돌면서 시간을 날린다.

CPU 낭비를 아주 거칠게 따져 보면 장치 작업 시간이 $T_{dev}$ 일 때 CPU가 아무 일도 못 하고 묶이는 시간도 거의 $T_{dev}$에 가깝다. 그 시간 내내 장치 상태만 묻는 busy-wait에 발이 묶이는 셈이다.

---

## 4. 인터럽트로 CPU 오버헤드 줄이기 (Interrupts)

폴링에서는 CPU가 직접 옆에서 기다려야 한다. 이 낭비를 줄이려고 나온 게 인터럽트(interrupt)다.

### 4.1 인터럽트 기반 흐름

1. OS가 장치에 요청을 던진다.
2. 해당 프로세스를 **block** 시키고 CPU는 다른 일을 돌린다.
3. 장치가 일을 끝내면 **인터럽트**를 띄운다.
4. CPU가 커널의 **인터럽트 핸들러**로 들어가 마무리를 처리한다.
5. 기다리던 프로세스를 **wakeup** 한다.

핵심은 **연산과 I/O의 중첩(overlap)** 이다. 폴링은 기다리는 동안 CPU가 그대로 놀지만 인터럽트는 그 틈에 다른 프로세스를 돌린다.

<span id="42-인터럽트가-항상-이득은-아니다"></span>

### 4.2 인터럽트 처리 비용

근데 인터럽트가 무조건 공짜는 아니다. 한 번 처리할 때마다 이런 비용이 붙는다.

- 트랩 및 컨텍스트 전환 비용
- 핸들러 실행 비용
- 캐시/파이프라인 교란 비용

장치가 아주 빨라서

$$
T_{dev} \ll T_{int}
$$

이 조건이 성립하면 인터럽트 처리 비용 $T_{int}$ 가 지배적이 되어 오히려 폴링이 나을 수 있다. 그래서 실제 시스템에서는 처음엔 짧게 폴링하다가 오래 걸릴 것 같으면 인터럽트로 갈아타는 하이브리드 방식을 자주 쓴다.

### 4.3 인터럽트 폭주와 coalescing

네트워크 패킷이 쏟아질 때처럼 인터럽트가 너무 잦아지면 어떻게 될까? OS가 인터럽트 처리만 하느라 정작 정상 작업은 거의 못 돌리는 livelock에 빠질 수 있다.

이걸 줄이는 대표적인 기법이 interrupt coalescing이다.

- 일정 시간이나 일정 개수의 이벤트를 한데 모은다.
- 인터럽트를 한 번만 띄워 빈도를 확 낮춘다.

CPU 오버헤드는 줄어들지만 이벤트 처리 지연(latency)은 늘어난다. 결국 이것도 오버헤드와 지연 사이의 트레이드오프다. 네트워크 스택에서는 인터럽트 완화에 더해 일정 구간을 아예 폴링으로 돌리는 방식도 흔히 섞어 쓴다.

---

## 5. 데이터 이동을 더 효율적으로 (DMA)

장치랑 메모리 사이에서 데이터를 옮기는 일까지 CPU가 직접 하면 CPU가 단순 복사에 묶여 버린다. 이런 방식을 PIO(programmed I/O)라고 부른다.

### 5.1 DMA의 핵심 아이디어

**DMA(Direct Memory Access)** 는 데이터 복사만 전담하는 하드웨어 엔진이다.

1. OS가 DMA 엔진에 기본 정보만 넘겨 둔다.
   - 소스/목적지 주소
   - 전송 크기
2. DMA 엔진이 메모리와 장치 사이 데이터를 직접 복사한다.
3. 복사가 끝나면 DMA가 인터럽트로 OS에 알린다.

전송하는 동안 CPU가 다른 일을 할 수 있으니 대용량 I/O에서 특히 이득이 크다.

---

## 6. 장치 레지스터에 접근하는 방법 (Device Interaction)

OS가 장치 인터페이스 레지스터를 건드리는 방법은 크게 두 가지다.

### 6.1 Explicit I/O instructions

아키텍처 차원에서 장치 접근 전용 명령어를 따로 두는 방식이다. x86의 `in`, `out` 명령어가 여기 해당한다.

### 6.2 Memory-mapped I/O

장치 레지스터를 물리 주소 공간 한쪽에 매핑해 두고 일반 메모리처럼 `load/store` 로 읽고 쓰는 방식이다. 요즘 시스템에서는 이쪽이 훨씬 흔하다. 다만 MMIO는 일반 메모리랑 달라서 재주문이나 캐싱에 영향을 받을 수 있다. 그래서 드라이버 코드에서는 `volatile` 접근이나 메모리 배리어 같은 장치를 같이 붙이기도 한다.

---

## 7. 디바이스 드라이버와 추상화 (Device Driver)

OS 입장에서는 장치 종류가 제각각이어도 똑같은 인터페이스로 다루고 싶다. 그 중간에서 차이를 감춰 주는 게 디바이스 드라이버다.

### 7.1 스택으로 보는 위치

예를 들어 파일 시스템은 아래 계층을 거쳐 디스크에 닿는다.

- 파일 시스템: 읽기/쓰기 같은 논리 요청 생성
- 범용 블록 계층: 요청 일반화와 스케줄링
- 장치 드라이버: 실제 장치 프로토콜(레지스터 조작) 처리
- 하드웨어 장치

![Figure 36.4 The File System Stack](./images/36_4.png)

### 7.2 드라이버의 현실적인 어려움

- 장치마다 드라이버가 다르고 하드웨어 조합도 방대하다.
- OS 커널 코드에서 드라이버가 차지하는 비중이 상당할 만큼 덩치가 크다.
- 하드웨어 세부에 강하게 묶인 코드가 많아 버그도 잘 난다.

추상화는 꼭 필요하지만 그만큼 유지보수 부담도 커진다.

---

## 8. 사례 연구: IDE 디스크 드라이버 (xv6)

디바이스 드라이버가 실제로 어떻게 돌아가는지 감을 잡기 좋은 예제가 xv6의 IDE 드라이버다. 크게 네 가지 구성 요소가 맞물린다.

- 요청 큐(queue)
- 요청 시작 루틴
- 인터럽트 핸들러
- sleep/wakeup 동기화

### 8.1 IDE 인터페이스 개요

IDE는 비교적 단순한 레지스터 기반 인터페이스를 쓴다.

### 8.2 요청 처리 흐름

전체 흐름은 다섯 단계로 이어진다.

1. 요청이 들어오면 큐에 넣는다.
2. 디스크가 idle이면 바로 요청을 시작한다.
3. 요청을 시작할 때 레지스터를 채우고 read나 write 명령을 내린다.
4. 프로세스는 I/O가 끝날 때까지 sleep에 들어간다.
5. 디스크가 일을 마치면 인터럽트가 뜨고 핸들러가 데이터를 복사하거나 상태를 갱신한 뒤 자던 프로세스를 깨운다.

여기서 실행 맥락 두 가지를 나눠 봐야 한다.

- 요청을 시작하는 쪽은 보통 정상 실행 흐름에서 돈다.
- 완료 처리는 인터럽트 핸들러 안에서 돌아가고 여기서 큐에 남은 다음 요청까지 이어서 시작한다.

```c
// 개념 코드: xv6 IDE 드라이버의 핵심 흐름을 단순화한 형태
// buf: 블록 I/O 요청 구조체(READ/WRITE 플래그, 섹터 번호, 데이터 버퍼 등)

static struct spinlock ide_lock;
static struct buf *idequeue;

static void ide_start(struct buf *b) {
    // 1) 장치 ready까지 짧게 폴링(status 확인)
    // 2) 섹터 번호/개수 및 데이터 레지스터 설정
    // 3) READ/WRITE 커맨드를 기록해 요청 시작
}

void ide_rw(struct buf *b) {
    acquire(&ide_lock);

    // 요청을 큐에 연결
    b->qnext = NULL;
    if (idequeue == NULL) idequeue = b;
    else tail(idequeue)->qnext = b;

    // 디스크가 idle이면 즉시 시작
    if (idequeue == b)
        ide_start(b);

    // 완료까지 sleep: 인터럽트 핸들러가 flags 갱신 후 wakeup
    while ((b->flags & (B_VALID | B_DIRTY)) != B_VALID)
        sleep(b, &ide_lock);

    release(&ide_lock);
}

void ide_intr(void) {
    acquire(&ide_lock);

    struct buf *b = idequeue;
    if (b == NULL) {
        release(&ide_lock);
        return;
    }
    idequeue = b->qnext;

    if ((b->flags & B_DIRTY) == 0) {
        // READ 완료: 장치 -> 메모리 전송(예: insl(DATA, b->data, BSIZE/4))
    } else {
        // WRITE 완료: 이미 메모리 -> 장치 전송(outsl)을 끝낸 상태
        b->flags &= ~B_DIRTY;
    }

    b->flags |= B_VALID;
    wakeup(b);

    // 다음 요청이 있으면 이어서 시작
    if (idequeue != NULL)
        ide_start(idequeue);

    release(&ide_lock);
}
```

완료 조건을 불변식으로 적으면 이렇다.

$$
(b \texttt{->} \mathit{flags} \mathbin{\&} (\texttt{B\_VALID} \mid \texttt{B\_DIRTY})) = \texttt{B\_VALID}
$$

I/O가 끝나고 나면 버퍼는 유효해야(`B_VALID`) 하고 더는 dirty 상태가 아니어야 한다.

---

## 9. 요약

- 시스템은 계층적 버스 구조로 여러 I/O 장치를 묶어 연결한다.
- 장치는 status, command, data 레지스터 같은 인터페이스를 내어 주고 OS는 이걸 읽고 쓰며 제어한다.
- 폴링은 단순하지만 장치가 느리면 CPU를 많이 낭비할 수 있다.
- 인터럽트는 연산과 I/O를 겹쳐서 효율을 높이지만 빠른 장치나 인터럽트 폭주 상황에서는 오버헤드가 문제가 될 수 있다.
- DMA는 대용량 데이터 이동에서 CPU 부담을 확 덜어 준다.
- 디바이스 드라이버는 하드웨어별 세부 구현을 숨기고 OS 전체가 똑같은 인터페이스로 다룰 수 있게 감싸 준다.

다음 장부터는 디스크 같은 저장장치의 물리적 특성과 스케줄링 이야기로 이어진다.

---

## 10. 용어 정리

- `Polling`: 상태 레지스터를 계속 읽어 보며 작업이 끝났는지 확인하는 방식이다.
- `Interrupt`: 장치가 일을 끝냈을 때 CPU에 신호를 보내 커널 핸들러를 띄우는 메커니즘이다.
- `PIO`: CPU가 직접 데이터를 옮기는 방식이다.
- `DMA`: CPU 개입 없이 메모리와 장치 사이 데이터를 옮기는 하드웨어 엔진이다.
- `Memory-mapped I/O`: 장치 레지스터를 메모리 주소 공간에 매핑해 `load/store` 로 읽고 쓰는 방식이다.
- `Device Driver`: 장치별 제어 프로토콜을 OS가 다루기 쉬운 형태로 감싼 커널 코드다.
- `Interrupt Coalescing`: 이벤트를 여러 개 모아서 인터럽트를 덜 자주 띄우는 기법이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 36: I/O Devices](https://pages.cs.wisc.edu/~remzi/OSTEP/file-devices.pdf)
