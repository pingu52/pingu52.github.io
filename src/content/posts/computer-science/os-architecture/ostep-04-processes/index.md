---
title: "[OSTEP] 04. Process and CPU Virtualization"
published: 2026-01-13
image: ./images/fig02-process-states.png
description: OSTEP Chapter 3 Dialogue on Virtualization과 Chapter 4 The Abstraction The Process 정리 노트. Process와 CPU virtualization의 큰 그림을 잡고 process-run.py로 state 전이를 직접 확인했다.
tags: [OS, Linux, OSTEP]
category: OS & Arch
draft: false
---

OSTEP 가상화(Virtualization) 편은 프로세스부터 시작한다.
3장에서는 비유로 가상화 감을 잡고 4장에서는 OS가 실행 중인 프로그램을 어떻게 표현하는지 파고든다.

---

## 0. 실습 준비

실습 환경이 아직 없다면 이전 글의 설치 절차부터 따라가면 된다.

[OSTEP 2장 글의 설치 절차](/posts/computer-science/os-architecture/ostep-02-os-introduction/)

여기서는 `process-run.py` 출력을 보면서 프로세스 상태가 언제 바뀌는지 확인한다.
이미 받아 둔 `ostep-homework` 저장소가 있다면 그대로 쓰면 된다.

## 1. Dialogue on Virtualization

가상화는 물리 자원 하나를 여러 프로그램이 각자 자기 자원처럼 쓰게 만드는 기법이다.

CPU로 생각해 보면 감이 빨리 온다.

- 돌려야 할 프로그램은 물리 CPU 수보다 훨씬 많을 수 있다.
- OS가 프로그램을 번갈아 돌리면 각 프로그램은 CPU를 혼자 쓰는 것처럼 동작한다.

CPU 하나를 이렇게 시간 단위로 쪼개 나눠 쓰는 방식을 시분할(time sharing)이라고 한다.

---

## 2. Chapter 4의 질문, 왜 Process인가

4장은 질문 하나로 시작한다.

- 물리 CPU 수는 정해져 있는데 어떻게 프로그램마다 자기 CPU를 가진 것처럼 돌아갈까?

프로세스는 실행 중인 프로그램이다.
프로그램 파일 안에는 코드랑 데이터가 들어 있다. OS는 이 파일을 메모리에 올리고 실행 위치나 레지스터 값처럼 실행을 이어 가는 데 필요한 상태를 프로세스별로 챙긴다.

---

## 3. Process가 있어야 CPU virtualization이 쉬워진다

CPU virtualization의 핵심은 동시에 돌아가는 것처럼 보이게 만드는 거다.
근데 CPU가 하나뿐이라면 진짜 동시 실행은 못 한다. 그래서 OS는 이 흐름을 계속 반복한다.

- Process A를 잠깐 돌린다
- 멈춘다
- Process B를 잠깐 돌린다
- 다시 갈아탄다

사람 눈에는 동시에 도는 것처럼 보이지만 실제로는 엄청 빠르게 번갈아 실행되는 셈이다.
덕분에 concurrency가 생기지만 공짜는 아니다. CPU를 나눠 쓰면 각 Process는 혼자 돌 때보다 느려질 수 있다.

---

## 4. Time sharing과 Space sharing

### 4.1 Time sharing

time sharing은 자원을 시간 단위로 쪼개서 돌아가며 쓰는 방식이다. CPU virtualization의 핵심 도구다.

- CPU를 1초씩 쪼개 A, B, C한테 번갈아 주는 식으로 떠올리면 이해가 쉽다
- 실제 OS는 1초보다 훨씬 짧은 단위로 갈아타서 사람 눈에는 동시에 도는 것처럼 보인다

### 4.2 Space sharing

space sharing은 자원을 공간 단위로 나눠 고정 할당하는 방식이다.

- 디스크는 공간을 쪼개서 파일마다 블록을 배정한다
- 어떤 파일이 특정 블록을 쓰고 있으면 그 블록이 풀리기 전까지 다른 파일은 못 쓴다

CPU는 실행 시간을 나누고 디스크는 파일마다 블록을 나눠 준다.

### 4.3 Timeline example without I/O

![Figure 3. Time sharing timeline without I/O](./images/fig03-time-sharing-no-io.png)

Figure 3은 입출력이 없는 단순한 경우다. Process0이 끝날 때까지 쭉 돌고 그다음에 Process1이 돌아간다.
전환 횟수가 적고 단순하긴 한데 interactive workload가 많으면 response time 쪽에서 불리할 수 있다.

### 4.4 Timeline example with I/O overlap

![Figure 4. Time sharing timeline with I/O overlap](./images/fig04-time-sharing-with-io.png)

Figure 4는 Process0이 입출력을 걸고 대기 상태로 내려간 사이 OS가 Process1을 돌리는 흐름이다.
OS 입장에선 CPU를 놀리지 않는 게 중요하다. 그래서 입출력이 끝나길 기다리는 Process0 대신 준비된 Process1을 먼저 돌린다.

이 패턴에서 multiprogramming이 나온다.

- 입출력 장치가 느려서 기다리는 시간이 생긴다
- 그 틈에 다른 Process를 돌려서 CPU utilization을 끌어올린다

---

## 5. Mechanism and Policy를 분리해서 보기

OS 책이나 강의를 보면 Mechanism이랑 Policy를 자주 나눠서 말한다. 처음 잡을 땐 이렇게 구분하면 된다.

- Mechanism(메커니즘): 가능하게 만드는 장치다. "어떻게 할 건가" 쪽이다.
- Policy(정책): 선택 기준이다. "누굴 먼저 고를 건가" 쪽이다.

CPU virtualization에 대입해 보면 딱 떨어진다.

- Mechanism은 context switch다. Process A를 멈추고 Process B를 이어 돌릴 수 있게 해 준다.
- Policy는 scheduling policy다. 지금 CPU를 누구한테 줄지 고른다.

Policy는 목표에 따라 바뀐다.

- interactive performance(응답성)를 우선할 수도 있다
- throughput(처리량)을 우선할 수도 있다

이 구분을 머리에 넣어 두면 뒤쪽 스케줄링 챕터에서 뭐가 Mechanism이고 뭐가 Policy인지 훨씬 덜 헷갈린다.

---

## 6. Process를 구성하는 machine state

Process는 실행 중인 프로그램의 상태 전체를 가리킨다. 그래서 OS가 Process를 다루려면 machine state를 통째로 관리해야 한다.

### 6.1 Address space

Address space는 Process가 접근할 수 있는 메모리 공간이다. 보통 네 덩어리로 나뉜다.

- code instructions
- static data
- heap
- stack

![Figure 1. Program loading and process address space](./images/fig01-process-address-space.png)

그림 1은 프로그램을 메모리에 올린 뒤의 주소 공간이다. 그중 힙과 스택은 역할이 다르다.

- heap은 실행 중에 필요한 만큼 늘어나는 동적 메모리다
- stack은 함수 호출이랑 지역 변수 같은 실행 흐름을 담는 메모리다

### 6.2 Registers

Registers는 CPU 안에 있는 아주 빠른 저장소다. 지금 어디까지 실행했는지와 중간 계산 결과가 여기 들어 있다.

특히 아래 레지스터들이 자주 나온다.

- program counter(PC) 또는 instruction pointer(IP): 다음에 실행할 instruction 위치
- stack pointer, frame pointer: stack의 현재 위치와 함수 프레임 관리
- general purpose registers: 계산 결과나 임시 값 저장

context switch가 중요한 이유도 여기 있다.
Process를 바꿔 돌리려면 이전 Process의 Registers 값을 저장해 두고 다음 Process의 Registers 값을 꺼내 복원해야 한다.

### 6.3 I/O information

Process는 디스크 파일을 열고 읽고 쓰는 일도 한다. 그래서 I/O information도 Process 상태에 들어간다.

- 열린 파일 목록
- 파일 위치 같은 메타데이터

리눅스나 유닉스 계열에서는 기본적으로 STDIN, STDOUT, STDERR 같은 표준 입출력 경로가 열린 채 시작한다는 점도 같이 기억해 두면 좋다.

---

## 7. Process API sketch

Chapter 4는 실제 system call 상세로 들어가기 전에 Process API가 갖춰야 할 큰 틀부터 짚는다.

- Create: 새 Process 생성
- Destroy: 문제가 생긴 Process 강제 종료
- Wait: Process가 끝날 때까지 대기
- Misc control: suspend나 resume 같은 제어
- Status: runtime이랑 current state 조회

이 목록은 뒤에서 fork, exec, wait으로 구체화된다.

---

## 8. Process states and transitions

OS는 Process를 상태별로 나눠 관리한다. 단순화한 3-state model은 딱 세 상태다.

- Running: CPU에서 실행 중
- Ready: 실행 준비는 끝났는데 CPU를 아직 못 받음
- Blocked: 이벤트를 기다리는 중(대표 원인은 입출력)

![Figure 2. Process states and transitions](./images/fig02-process-states.png)

Figure 2를 보면 전이 흐름이 한눈에 들어온다.

- Ready에서 Running으로 올라가는 순간이 scheduled다
- Running에서 Ready로 내려오는 순간이 descheduled다
- Running에서 입출력을 시작하면 Blocked로 내려가고 입출력이 끝나면 Ready로 돌아온다
- 입출력 완료를 기다리는 동안 프로세스는 Blocked 상태에 머문다

---

## 9. Process list and PCB

OS는 Process를 여러 개 동시에 들고 있어야 한다. 그래서 Process list 또는 task list 같은 자료구조를 둔다.
각 Process 정보를 모아 둔 레코드가 PCB(Process Control Block)다.

PCB에는 대략 이런 정보가 들어간다.

- Process state
- register context
- Address space 관련 정보
- I/O information
- accounting 정보

유닉스 계열에서는 종료는 했는데 뒤정리가 안 끝난 상태를 zombie state라고 부른다는 얘기도 같이 나온다. 이 부분은 뒤쪽 Process API에서 wait를 배울 때 더 자연스럽게 이어진다.

---

## 10. 실습, process-run.py로 상태 전이 따라가기

이번 실습 목표는 Process state 전이를 눈으로 직접 확인하는 거다.

```bash
cd ostep-homework/cpu-intro
python3 process-run.py -l 5:100,5:100 -c -p
```

![01. process state](./images/01_process_state.png)

### 관찰 포인트

- Ready, Running, Blocked가 언제 바뀌는지 확인한다
- 입출력이 섞이면 CPU utilization이 왜 올라가는지 눈으로 확인한다
- switching behavior를 바꾸는 게 곧 policy 실험이라는 점을 연결해 본다

```bash
python3 process-run.py -l 1:0,4:200 -c -S SWITCH_ON_END
python3 process-run.py -l 1:0,4:100 -c -S SWITCH_ON_IO
python3 process-run.py -l 3:0,5:100,5:100,5:100 -S SWITCH_ON_IO -I IO_RUN_LATER -c -p
python3 process-run.py -l 3:0,5:100,5:100,5:100 -S SWITCH_ON_IO -I IO_RUN_IMMEDIATE -c -p
```

각 옵션은 이렇게 보면 된다.

- SWITCH_ON_END는 Process가 끝날 때만 바꾼다

![02. process state switch on end](./images/02_process_state_switch_on_end.png)

- SWITCH_ON_IO는 입출력으로 Blocked가 되면 바로 다른 Process로 바꾼다

![03. process state switch on io](./images/03_process_state_switch_on_io.png)

- IO_RUN_LATER와 IO_RUN_IMMEDIATE는 입출력 처리 타이밍을 바꿔서 상태 전이를 비교할 수 있게 해 준다

![04. process state io run later](./images/04_process_state_io_run_later.png)

![05. process state io run immediate](./images/05_process_state_io_run_immediate.png)

---

## 11. 용어 정리

- `추상화 (Abstraction)`: 프로그램이 세부 구현을 몰라도 자원을 쓸 수 있게 해 주는 인터페이스다. 프로세스, 파일, 주소 공간이 대표적이다.
- `가상화 (Virtualization)`: 각 프로그램이 공유 자원을 전용 자원처럼 쓸 수 있게 만드는 기법이다.
- `프로세스 (Process)`: OS가 관리하는 실행 중인 프로그램과 그 상태다.
- `시분할 (time sharing)`: 자원을 시간 단위로 쪼개 여러 주체가 번갈아 쓰는 방식이다. CPU virtualization의 핵심 기법이다.
- `공간 분할 (space sharing)`: 자원을 공간 단위로 나눠 고정 배정하는 방식이다. 디스크 블록을 파일에 할당하는 방식이 대표적이다.
- `주소 공간 (Address space)`: Process가 접근할 수 있는 메모리 범위다. 보통 code, static data, heap, stack으로 이뤄진다.
- `레지스터 (Registers)`: CPU 안에서 실행 위치나 연산 결과 등을 담는 저장소다. 문맥을 교환할 때 OS가 레지스터 값을 저장하고 복원한다.
- `프로그램 카운터 (program counter)`: 다음에 실행할 명령어 위치를 가리키는 레지스터다. 명령어 포인터(instruction pointer)라고도 부른다.
- `문맥교환 (context switch)`: 실행 중인 프로세스의 상태를 저장하고 다음 프로세스의 상태를 복원하는 과정이다.
- `스케줄링 (scheduling)`: Ready 상태 Process 중 누구를 Running으로 올릴지 정하는 과정이다. scheduling policy가 그 선택 기준이다.
- `정책 (policy)`: 뭘 고를지 정하는 기준이다. CPU를 누구한테 먼저 줄지나 언제 바꿀지 같은 선택을 포함한다.
- `메커니즘 (mechanism)`: 선택을 실제로 가능하게 만드는 구현 방법이다. context switch 같은 저수준 동작이 여기 속한다.
- `입출력 (I/O)`: 디스크, 네트워크, 터미널 같은 장치와 데이터를 주고받는 작업이다. I/O가 느리면 Process는 Blocked로 내려가 이벤트를 기다린다.
- `실행 (Running)`: CPU가 해당 프로세스의 명령어를 돌리고 있는 상태다.
- `준비 (Ready)`: 실행 준비는 끝났지만 CPU를 아직 못 받은 상태다.
- `대기 (Blocked)`: 이벤트를 기다리는 상태다. 대표 원인은 I/O 대기다.
- `프로세스 제어 블록 (PCB, Process Control Block)`: OS가 프로세스마다 두는 자료구조다. 프로세스 상태, 레지스터 값, 주소 공간, 입출력 정보 등을 담는다.
- `멀티프로그래밍 (multiprogramming)`: I/O 대기 시간이 생길 때 다른 Process를 돌려 CPU utilization을 끌어올리려는 접근이다.
- `CPU 활용률 (CPU utilization)`: CPU가 실제 일을 하고 있는 비율이다. I/O 대기 시간을 다른 Process 실행으로 메우면 utilization이 올라간다.
- `좀비 상태 (zombie state)`: Process가 exit했는데 부모 Process가 wait로 종료 코드를 거둬 가지 않아 정리가 안 끝난 상태다.

---

다음 글에서는 셸이 명령을 실행하는 순서대로 `fork()`, `exec()`, `wait()`가 각각 뭘 하는지 따라가 본다.
