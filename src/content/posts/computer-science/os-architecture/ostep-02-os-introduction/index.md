---
title: "[OSTEP] 02. 운영체제 개요 (Introduction)"
published: 2026-01-12
image: "./images/_ostep.jpg"
description: "OSTEP 2장 정리 노트. CPU·메모리 가상화(Virtualization), 동시성(Concurrency), 영속성(Persistence) 세 축과 시스템 콜, User/Kernel Mode, OS 설계 목표를 정리했다."
tags: [OS, Linux, OSTEP]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 2장(Introduction to Operating Systems)을 읽고 정리한 노트다.
1장 Dialogue는 따로 글을 빼지 않고 이 장 흐름(세 가지 축 + Mechanism/Policy) 안에 같이 묶어 뒀다.

---

### 실습 준비: ostep-code

이 장 예제(cpu.c, mem.c, threads.c 등)는 `ostep-code` 저장소의 `intro/` 디렉터리에 들어 있다.

```bash
git clone https://github.com/remzi-arpacidusseau/ostep-code.git
cd ostep-code/intro
# (선택) 한 번에 빌드하고 싶으면
# make
```

---

## 1. 이 장에서 잡아야 할 관점

운영체제(Operating System)는 CPU·메모리·디스크 같은 물리 자원을 날것으로 드러내지 않고 프로그램이 쓰기 편한 추상화(Abstraction)로 감싸서 내준다. 그러면서 결국 세 가지 큰 문제를 계속 다루게 된다.

- 가상화(Virtualization): CPU나 메모리 같은 자원이 프로그램마다 따로 분리돼 있는 것처럼 보이게 만든다.
- 동시성(Concurrency): 여러 실행 흐름이 겹칠 때 생기는 오류를 다룬다.
- 영속성(Persistence): 전원이 꺼져도 데이터가 남도록 저장한다.

---

## 2. Virtualization 1: CPU 가상화 (Virtualizing the CPU)

CPU가 하나뿐인데도 여러 프로그램이 동시에 돌아가는 것처럼 보인다. 이 동시 실행처럼 보이는 효과는 운영체제가 하드웨어 도움을 받아 만들어 낸 환상(illusion)이다.

### 2.1 예제: cpu.c

책 예제는 1초쯤 바쁜 대기(Spin)를 돌린 뒤 문자열을 찍는 단순한 루프다.

```bash
# build
gcc -o cpu cpu.c -Wall

# run (foreground)
./cpu A
```

![01. CPU 한개만 실행](./images/01_cpu_A.png)

하나만 돌릴 때 말고 여러 개를 한꺼번에 띄우면 어떻게 될까?

```bash
# zsh 기준 예시: 백그라운드로 여러 프로세스 실행
./cpu A & ./cpu B & ./cpu C & ./cpu D &
```

![02. CPU 여러개 실행](./images/02_cpu_multi.png)

#### 관찰 포인트

- CPU는 하나인데 출력이 뒤섞인다.
- 운영체제가 타임-셰어링(Time-sharing) 방식으로 CPU 시간을 잘게 쪼개서 마치 가상 CPU(virtual CPU)가 여러 개인 것처럼 보이게 만든다.
- 근데 누가 먼저 CPU를 쓰게 될까? 이건 정책(Policy) 문제, 바로 스케줄링(Scheduling)으로 이어진다.

#### 실행 중지 팁

- 포그라운드 실행은 `Ctrl+C`로 끝낸다.
- 백그라운드 실행은 `jobs`로 확인한 뒤 `kill %1`처럼 종료한다.
- 간단히 정리하려면 `pkill cpu`도 쓸 수 있다(이름이 같은 다른 프로그램이 돌고 있으면 주의해야 한다).

---

## 3. Virtualization 2: 메모리 가상화 (Virtualizing Memory)

물리 메모리(physical memory)는 그냥 바이트 배열이고 주소로 읽고 쓴다. 근데 각 프로세스는 자기만의 주소 공간(Address Space, Virtual Address Space)을 따로 가진 것처럼 보인다.

### 3.1 예제: mem.c

```bash
# build
gcc -o mem mem.c -Wall

# run
./mem
```

![03. 메모리 예제 1](./images/03_memory_single.png)

인스턴스를 여러 개 동시에 띄워 보면 각 프로세스가 똑같은 가상 주소(예: 0x200000)를 찍는데도 서로 건드리지 않는 것처럼 보인다.

```bash
./mem & ./mem &
```

![04. 메모리 예제 2](./images/04_memory_multi.png)

#### 관찰 포인트

- 같은 주소인데 왜 충돌이 안 날까? 여기 찍히는 건 가상 주소(virtual address)고 운영체제가 알아서 물리 메모리(physical memory)로 매핑(mapping)해 준다.
- 프로세스마다 사적인(private) 메모리를 쓰는 것처럼 보이지만 실제 물리 메모리는 공유 자원(shared resource)이고 OS가 관리한다.

:::note
주소 공간 랜덤화(ASLR, Address Space Layout Randomization)가 켜져 있으면 책 출력과 다르게 보일 수 있다. 같은 주소가 반복되는 걸 직접 확인하려면 ASLR을 잠깐 꺼 둬야 한다.
:::

```bash
# 끄기(재현용) — 실습 후 원복을 권장합니다
sudo sysctl -w kernel.randomize_va_space=0
# 원복(기본값)
sudo sysctl -w kernel.randomize_va_space=2
```

---

## 4. Concurrency: 동시성(Concurrency) 문제를 코드로 확인하기

동시성은 여러 작업이 겹쳐 돌아갈 때 생기는 문제를 통틀어 부르는 말이다.
운영체제는 가상화 때문에 여러 프로세스를 번갈아 돌리니(스케줄링) 동시성 이슈를 구조적으로 안고 갈 수밖에 없다. 요즘 애플리케이션도 자체적으로 멀티스레드(Multi-threaded)로 돌아가는 경우가 많아서 똑같은 문제가 사용자 프로그램에서도 그대로 터진다.

### 4.1 예제: threads.c (Race Condition)

스레드(Thread) 두 개가 같은 변수(counter)를 계속 증가시킨다.

```bash
# build
gcc -o threads threads.c -Wall -pthread

# run
./threads 1000
./threads 1000000
```

![05. 스레드 예제](./images/05_thread.png)

#### 관찰 포인트

- loops=1000 정도면 기대값(2N)이 잘 나올 수 있다.
- loops를 키우면 값이 틀어지거나 실행할 때마다 달라질 수 있다. 전형적인 경쟁 조건(Race Condition) 증상이다.
- 원인은 `counter++`가 한 번에 끝나는 원자적(atomic) 연산이 아니어서다. 보통 `load → increment → store`처럼 여러 단계로 쪼개져 돌아가는데 그 사이에 스케줄링이 끼어들면 값이 깨진다.

이 파트는 뒤쪽 챕터에서 동기화(Synchronization), 상호배제(Mutual Exclusion), 락(Lock) 같은 기본 도구로 이어진다.

---

## 5. Persistence: 영속성(Persistence)과 파일 시스템(File System)

DRAM 같은 메모리는 휘발성(volatile)이라 전원이 나가거나 크래시가 나면 데이터가 날아간다.
그래서 저장장치(I/O device: HDD/SSD 등)에 데이터를 영속적으로 남겨 둬야 한다.

- 하드웨어: 디스크/SSD 같은 저장 장치
- 소프트웨어(운영체제): 파일 시스템(File System)

CPU나 메모리랑 다르게 디스크는 프로세스마다 사적인 가상 디스크를 띄워 주기보다 공유(share)를 전제로 둔다.
에디터로 파일을 만들고 컴파일러로 빌드해서 실행 파일을 돌리는 흐름이 바로 그 공유를 쓰는 예시다.

OS는 저장장치에 접근하는 복잡한 세부를 감추고 시스템 콜(System Call) 형태의 단순한 인터페이스로 I/O를 내준다(예: open/write/close).

---

## 6. Mechanism vs Policy: 구현과 선택을 분리해서 보기

OSTEP는 가능하게 만드는 방법(How)과 뭘 고를지(Which)를 나눠서 생각하는 습관을 계속 강조한다.

- 메커니즘(Mechanism): 기능을 실제로 가능하게 하는 구현 수단이다.
  - 예: 타임-셰어링(Time-sharing), 트랩(trap)을 쓰는 시스템 콜 진입
- 정책(Policy): 여러 선택지 중 뭘 고를지 정하는 기준이다.
  - 예: 스케줄링(Scheduling)에서 어느 프로세스한테 CPU를 먼저 줄지
  - 예: 파일 시스템에서 캐싱이나 쓰기 지연(write-back) 같은 정책 선택

---

## 7. 운영체제 설계 목표(Goals)

OS를 만든다면 어떤 목표부터 세워야 하는지도 이 장에서 같이 짚고 넘어간다.

- 편의성(Convenience): 추상화(Abstraction)로 쓰기 편하게 만든다.
- 성능(Performance): OS 오버헤드(overhead)를 쓸데없이 키우지 않는다.
- 보호/격리(Protection/Isolation): 한 프로그램이 다른 프로그램이나 OS를 망가뜨리지 못하게 막는다.
- 신뢰성(Reliability): OS가 뻗으면 시스템 전체가 멈추니 높은 신뢰성이 필요하다.
- 기타: 에너지 효율(Energy-efficiency), 보안(Security), 이동성(Mobility) 등은 환경에 따라 중요도가 달라진다.

---

## 8. 시스템 콜(System Call)과 실행 모드(User/Kernel Mode)

운영체제가 단순 라이브러리가 아니려면 OS 코드랑 앱 코드를 갈라 놔야 한다.
대표적인 장치가 시스템 콜(System Call)이다.

- 프로시저 호출(Procedure Call): 같은 권한 레벨에서 함수로 점프한다.
- 시스템 콜(System Call): OS로 점프하면서 권한 레벨(privilege level)을 끌어올린다.

일반 앱은 사용자 모드(User Mode)에서 돌아가서 I/O 요청이나 물리 메모리 접근 같은 위험한 작업이 막혀 있다.
시스템 콜은 트랩(trap) 같은 특수 하드웨어 명령으로 커널 모드(Kernel Mode)에 들어가고 OS가 요청을 처리한 뒤 다시 사용자 모드로 돌아온다.

이 구조가 바로 격리(Isolation)와 보호(Protection)의 뼈대다.

---

## 9. 짧은 역사: 라이브러리에서 멀티프로그래밍까지

- 초기 OS는 공통 루틴을 모아 둔 라이브러리 수준에서 출발했다.
- I/O가 느린 환경에서 CPU 활용률을 높이려면 한 작업이 I/O를 기다릴 때 다른 작업으로 갈아타야 했다.
  - 그러면서 멀티프로그래밍(Multiprogramming)과 인터럽트(Interrupt) 중심 설계가 퍼졌다.
- 이 과정에서 메모리 보호랑 동시성 문제(특히 인터럽트 때문에 생기는 경쟁)가 핵심 과제로 떠올랐다.
- UNIX는 여러 아이디어를 비교적 단순한 형태로 묶어 내면서 대중화에 큰 영향을 줬다.

---

## 10. 용어정리

- `추상화(Abstraction)`: 복잡한 세부를 감추고 일관된 인터페이스를 내준다.
- `가상화(Virtualization)`: 물리 자원을 프로그램 입장에서 가상 자원처럼 보이게 만든다.
- `주소 공간(Address Space, Virtual Address Space)`: 프로세스가 바라보는 가상 메모리 범위다.
- `동시성(Concurrency)`: 실행 흐름이 겹치면서 생기는 문제 영역이다(스레드/인터럽트 등).
- `경쟁 조건(Race Condition)`: 타이밍에 따라 결과가 달라지는 버그다.
- `영속성(Persistence)`: 크래시나 전원 차단에도 데이터가 남아 있어야 하는 성질이다.
- `파일 시스템(File System)`: 저장장치 위에서 파일/디렉터리 추상화를 맡는 OS 구성요소다.
- `시스템 콜(System Call)`: 사용자 모드 → 커널 모드 전환을 동반하는 OS 호출이다.
- `사용자 모드(User Mode)` / `커널 모드(Kernel Mode)`: 권한 레벨을 나누는 메커니즘이다.

---

다음 글부터는 4장 가상화(Virtualization) 파트로 넘어간다.
3장 Dialogue(가상화에 관한 대화)는 따로 글을 빼지 않고 4장(프로세스 Process) 앞부분에서 필요한 틀만 짧게 이어 붙인다.
