---
title: "[OSTEP] 33. Event-based Concurrency"
published: 2026-02-05 22:00:00
image: ""
description: "스레드 없이 병행 서버를 만드는 이벤트 기반 프로그래밍의 원리(Event Loop, select/poll)와 장단점을 정리했다. 비동기 I/O(AIO)가 필요한 이유와 수동 스택 관리의 까다로움까지 같이 짚어 본다."
tags: [OS, Linux, OSTEP, Concurrency, EventLoop, Asynchronous]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 33장(Event-based Concurrency) 정리 노트다.

앞 장들에서는 병행성을 풀 때 계속 스레드(Thread)만 썼다. 근데 스레드는 경쟁 상태, 락 누락, 교착 상태 같은 골칫거리가 줄줄이 따라붙는다. 게다가 뭐가 언제 돌지도 대부분 OS 스케줄러 손에 맡겨야 한다.

그럼 아예 스레드 없이 병행 서버를 만들 수는 없을까? 그게 바로 **이벤트 기반 병행성(Event-based Concurrency)** 이다. Node.js 같은 프레임워크의 밑바탕이 되는 C/UNIX 스타일 이벤트 루프를 기준으로 동작 원리와 한계를 정리해 봤다.

---

## 1. 기본 아이디어: 이벤트 루프 (The Event Loop)

이벤트 기반 접근은 딱 두 줄로 요약된다.

- 이벤트가 올 때까지 기다린다.
- 온 이벤트를 처리한다.

전형적인 이벤트 루프는 이렇게 생겼다.

```c
while (1) {
    events = getEvents();
    for (e in events)
        processEvent(e);
}
```

여기서 `processEvent()`가 돌리는 코드를 이벤트 핸들러(event handler)라고 부른다. 핵심은 단일 이벤트 루프가 스레드 하나로 돌아가는 한 동시에 실행되는 핸들러 수가 딱 하나라는 거다.

$$H = 1$$

다음에 어떤 이벤트를 꺼내 처리할지 고르는 일 자체가 곧 스케줄링이 된다. 스레드 기반 서버에서는 OS가 스케줄링을 쥐고 있지만 이벤트 기반 서버에서는 애플리케이션이 처리 순서를 직접 쥔다.

---

## 2. 이벤트 받기: select() / poll() API

그럼 서버는 이벤트가 왔는지 어떻게 알까? UNIX 계열 시스템에서는 대표적으로 `select()`나 `poll()`을 쓴다. 목적은 같다.

- 감시 중인 fd 집합을 훑어본다.
- 읽기 가능, 쓰기 가능, 예외 상태가 된 fd를 추린다.
- 준비된 fd만 골라서 돌려준다.

`select()` 시그니처는 이렇다.

```c
int select(int nfds,
           fd_set *readfds,
           fd_set *writefds,
           fd_set *errorfds,
           struct timeval *timeout);
```

짚고 넘어갈 포인트는 두 가지다.

- **readfds / writefds**를 한 번에 넘길 수 있어서 입력을 읽을 수 있는지랑 응답을 보낼 수 있는지를 같이 확인한다.
- **timeout** 값에 따라 대기 방식이 바뀐다.
  - `NULL`: 준비된 fd가 나올 때까지 무기한 기다린다.
  - `0`: 바로 리턴해서 폴링처럼 쓴다.

간단히 써 보면 이런 흐름이다.

```c
fd_set readFDs;
FD_ZERO(&readFDs);
FD_SET(socket_fd, &readFDs);

int rc = select(maxFD + 1, &readFDs, NULL, NULL, NULL);
if (rc > 0 && FD_ISSET(socket_fd, &readFDs)) {
    processFD(socket_fd);
}
```

이벤트 루프는 `select()` 안에서 다음 이벤트가 올 때까지 얌전히 기다릴 수 있다. 반대로 핸들러 안에서 디스크 I/O처럼 대기 시간을 가늠하기 어려운 블로킹 호출을 해 버리면 다른 이벤트 처리까지 통째로 멈춘다.

---

## 3. 왜 단순해 보일까: 락이 필요 없는 구간

단일 CPU에서 이벤트 루프 하나만 돌리면 두 가지가 보장된다.

- 한 번에 핸들러 하나만 돈다.
- 핸들러가 도는 중간에 다른 스레드가 안 끼어든다.

이 조건에서는 공유 자료구조를 만질 때 락을 걸 필요가 없다. 스레드 기반 코드에서 흔히 터지는 동기화 버그들이 기본 형태에서는 애초에 안 생긴다.

물론 이건 단일 루프·단일 스레드라는 전제가 깔려 있을 때 얘기다. 멀티 코어를 쓰겠다고 이벤트 루프를 여러 개 띄우는 순간 임계 영역과 동기화 문제가 그대로 돌아온다.

---

## 4. 문제점 1: 블로킹 시스템 콜 (Blocking System Calls)

이벤트 기반 서버에서 절대 어기면 안 되는 규칙이 하나 있다.

- **이벤트 핸들러 안에서 블로킹 호출을 하지 말 것**

클라이언트 요청을 받아 디스크 파일을 읽고 응답하는 상황이라면 얘기가 달라진다. 핸들러가 `open()`이나 `read()`에서 디스크 I/O를 기다리며 블로킹되면 이벤트 루프 전체가 얼어붙는다. 그사이 다른 요청이 아무리 들어와도 손도 못 댄다.

---

## 4.1 해결책: 비동기 I/O (Asynchronous I/O)

이 문제를 풀려면 I/O 요청만 던져 두고 바로 리턴하는 비동기 I/O(AIO)가 필요하다. POSIX AIO 계열에서는 보통 `aiocb` 같은 제어 블록을 채워서 요청을 보낸다.

```c
struct aiocb {
    int aio_fildes;      // file descriptor
    off_t aio_offset;    // file offset
    volatile void *aio_buf;
    size_t aio_nbytes;
};

int aio_read(struct aiocb *aiocbp);
int aio_error(const struct aiocb *aiocbp);
```

동작 순서는 이렇다.

1. `aio_read()`로 비동기 읽기 요청을 던지고 바로 리턴한다.
2. 나중에 `aio_error()`로 끝났는지 확인한다.
   - 완료: 0
   - 진행 중: `EINPROGRESS`

근데 여기서 또 현실적인 문제가 하나 튀어나온다.

- 밀려 있는(outstanding) I/O가 수십, 수백 개로 늘어나면 그걸 일일이 폴링하기가 꽤 번거롭다.

그래서 일부 시스템은 시그널 같은 방식으로 완료를 알려 줘서 폴링 부담을 덜어 준다. 또 어떤 환경에서는 비동기 디스크 I/O 지원이 시원치 않아서 네트워크는 이벤트 루프로 돌리고 디스크 I/O만 스레드 풀로 빼는 하이브리드 구조를 쓰기도 한다.

---

## 5. 문제점 2: 상태 관리 (State Management)

이벤트 기반 코드가 스레드보다 짜기 까다로운 두 번째 이유는 상태(state) 관리다. 스레드 기반 코드에서는 호출 스택이 알아서 문맥을 들고 가 준다.

스레드 기반이라면 아래 코드가 너무 자연스럽다.

```c
int rc = read(fd, buffer, size);
rc = write(sd, buffer, size);
```

`read()`가 끝나면 바로 다음 줄에서 `write()`를 부르면 된다. 어느 소켓 `sd`에 쓸지, 어느 버퍼를 넘길지 전부 스레드 스택에 그대로 남아 있다.

근데 이벤트 기반에서는 `read()`를 비동기로 던져 놓고 핸들러가 먼저 리턴해 버린다. 나중에 I/O 완료 이벤트가 떨어졌을 때 이어서 뭘 해야 할지 안 까먹으려면 상태를 따로 빼서 저장해 둬야 한다. 이걸 흔히 수동 스택 관리(manual stack management)라고 부른다.

이때 자주 나오는 개념이 continuation이다. 원리는 단순하다.

- 다음에 이어서 할 작업에 필요한 정보를 따로 적어 둔다.
- 완료 이벤트가 오면 그 정보를 꺼내서 남은 처리를 마무리한다.

예를 들면 fd를 키로 continuation을 찾아 소켓을 꺼내 쓰는 식으로 짠다.

```c
// 예시: fd -> continuation(=sd 등 필요한 상태) 매핑
// 완료 이벤트에서 fd로 조회한 뒤 write 수행
```

이런 패턴이 쌓이기 시작하면 핸들러가 잘게 쪼개지고 제어 흐름이 흩어져서 유지보수가 확 피곤해진다.

---

## 6. 기타 어려움들

책에서는 이벤트 기반 서버를 만들 때 부딪히는 현실적인 난관 네 가지를 더 짚는다.

1. **멀티 코어 확장성**
   - 단일 루프는 어디까지나 단일 스레드다.
   - CPU를 여러 개 쓰려면 핸들러를 병렬로 돌려야 하고 그러다 보면 다시 락 기반 동기화가 붙는다.

2. **암시적 블로킹(implicit blocking)**
   - 페이지 폴트 같은 일은 프로그래머가 코드에서 직접 못 막는다.
   - 핸들러 도중에 페이지 폴트가 나면 프로세스가 그대로 블로킹되면서 서버 전체가 멈출 수 있다.

3. **API 의미 변화에 취약**
   - 원래 논블로킹이던 라이브러리 루틴이 블로킹으로 바뀌면 그걸 부르던 핸들러 구조를 다시 쪼개야 한다.
   - 이벤트 기반에서는 블로킹 하나가 치명적이라 이런 변화에 늘 촉각을 세워야 한다.

4. **비동기 네트워크 I/O와 비동기 디스크 I/O의 비대칭**
   - 네트워크는 `select()` 계열로 다루기 편한 편이다.
   - 반면 디스크는 AIO 호출을 따로 엮어야 하는 경우가 많아 인터페이스가 깔끔하게 하나로 안 떨어진다.

---

## 7. 요약

이벤트 기반 병행성이 스레드 대신 챙겨 주는 장점은 뚜렷하다.

- 스케줄링 제어권을 애플리케이션이 더 많이 쥔다.
- 단일 루프 구조에서는 락이 필요 없어서 동기화 버그가 줄어든다.

대신 치러야 하는 비용도 만만치 않다.

- 블로킹 호출을 피해야 해서 비동기 I/O가 사실상 필수다.
- continuation으로 상태를 직접 챙기다 보면 코드가 복잡해지고 유지보수가 어려워질 수 있다.
- 멀티 코어 확장이나 페이징 같은 시스템 요소랑 엮일 때 까다롭다.

결국 스레드와 이벤트는 똑같은 병행성 문제를 푸는 서로 다른 방식이다. 워크로드 성격과 구현 복잡도, 운영 환경을 같이 따져 보고 고르는 수밖에 없다.

---

## 8. 용어 정리

- `Event Loop (이벤트 루프)`: 이벤트를 기다렸다가 준비된 이벤트를 하나씩 처리하는 루프다.
- `Event Handler (이벤트 핸들러)`: 개별 이벤트를 처리하는 코드 조각이다. 단일 루프에서는 한 번에 하나만 돈다.
- `select() / poll()`: 여러 fd를 감시해서 읽기/쓰기 준비가 된 대상을 알려 주는 시스템 콜이다.
- `Blocking / Non-blocking`: 호출이 끝날 때까지 기다리면 블로킹, 바로 리턴하면 논블로킹이다.
- `Asynchronous I/O (AIO)`: I/O 요청만 던져 놓고 완료를 기다리지 않은 채 바로 리턴하는 I/O 방식이다.
- `Continuation`: 나중에 계산을 다시 이어 가기 위해 챙겨 두는 상태 정보 묶음이다.
- `Manual Stack Management`: 스레드 스택 대신 힙이나 테이블에 상태를 저장해 뒀다가 이벤트 완료 시 꺼내 쓰는 방식이다.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 33: Event-based Concurrency](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-events.pdf)
- [Advanced Programming in the UNIX Environment (Stevens, Rago)](https://www.oreilly.com/library/view/advanced-programming-in/0321637739/)
- [SEDA: An Architecture for Well-Conditioned, Scalable Internet Services](https://www.cs.berkeley.edu/~brewer/papers/seda-sosp01.pdf)
- [Flash: An Efficient and Portable Web Server](https://www.cs.princeton.edu/courses/archive/fall03/cos518/papers/flash-usenix99.pdf)
