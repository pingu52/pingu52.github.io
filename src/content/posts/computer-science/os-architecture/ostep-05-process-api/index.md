---
title: "[OSTEP] 05. 프로세스 API (Process API)"
published: 2026-01-14
image: ""
description: "OSTEP ch.05 Interlude: Process API 정리 노트. fork/exec/wait을 나눈 이유와 셸 리다이렉션·파이프, 시그널로 프로세스를 제어하는 흐름을 정리했다."
tags: [OS, Linux, OSTEP]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』의 Interlude: Process API를 읽고 정리한 노트다.
영문 PDF랑 한국어 번역 PDF를 나란히 보면서 같은 내용이 어떤 표현과 흐름으로 풀리는지도 체크했다.

핵심은 크게 두 가지다.

- UNIX는 프로세스 생성·실행·동기화를 `fork()` + `exec()` + `wait()` 같은 작은 조각들의 조합으로 풀었다.
- 이렇게 쪼개 둔 덕분에 셸이 프로그램 코드를 안 건드리고도 리다이렉션이나 파이프 같은 기능을 붙일 수 있다.

---

### 실습 준비: ostep-code (cpu-api)

이 장 예제(p1.c~p4.c)는 `ostep-code` 저장소의 `cpu-api/` 디렉터리에 들어 있다.

```bash
git clone https://github.com/remzi-arpacidusseau/ostep-code.git
cd ostep-code/cpu-api

# 한 번에 빌드 (p1~p4 생성)
make
```

![01. cpu-api 빌드](./images/01_make.png)

---

## 1. 이 Interlude가 던지는 질문(CRUX)

OSTEP는 이 막간(interlude)에서 두 가지를 먼저 묻는다.

- 프로세스를 만들고 제어하려면 OS가 어떤 인터페이스를 내줘야 할까?
- 유용하면서도 쓰기 편하려면 그 인터페이스를 어떻게 설계해야 할까?

UNIX가 내놓은 답은 거대한 단일 API 대신 작은 API들을 조합하는 쪽이다.

- `fork()`: 새 프로세스를 복제(copy)해서 만든다.
- `exec()`: 현재 프로세스에 다른 프로그램을 갈아 끼운다.
- `wait()`/`waitpid()`: 부모가 자식 종료를 기다렸다가 수거(reap)한다.

---

## 2. fork(): 복제로 자식 프로세스를 만든다

`fork()`는 새 프로세스를 하나 만드는데 방식이 좀 특이하다.

- 자식 프로세스는 `main()`부터 시작하지 않는다.
- 부모랑 자식 둘 다 `fork()` 다음 줄부터 실행을 이어 간다.
- 거의 똑같은 프로세스 복제본이 두 개로 갈라진 것처럼 보인다.

### 2.1 예제: p1.c (fork 호출)

```c
# /p1.c

#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

int
main(int argc, char *argv[])
{
    printf("hello world (pid:%d)\n", (int) getpid());
    int rc = fork();
    if (rc < 0) {
        // fork failed; exit
        fprintf(stderr, "fork failed\n");
        exit(1);
    } else if (rc == 0) {
        // child (new process)
	for (int i = 0; i < 1000; i++)
            printf("hello, I am child (pid:%d)\n", (int) getpid());
    } else {
        // parent goes down this path (original process)
	for (int i = 0; i < 1000; i++)
            printf("hello, I am parent of %d (pid:%d)\n",
	       rc, (int) getpid());
    }
    return 0;
}
```

```bash
make p1
./p1
```

![02. p1 실행 결과](./images/02_p1.png)

#### 관찰 포인트

- `fork()` 반환값이 부모랑 자식에서 다르다.
  - 부모: 자식의 PID(양수)
  - 자식: 0
- 출력 순서는 돌릴 때마다 달라질 수 있다.

:::note
`fork()` 직후부터 runnable한 실행 흐름이 두 개가 되고 단일 CPU에서도 스케줄러가 누굴 먼저 돌릴지 보장하지 않는다. 그래서 출력 순서가 매번 달라질 수 있다(비결정성).
:::

---

## 3. wait(): 부모가 자식이 끝나길 기다린다

부모가 자식 끝날 때까지 기다리려면 `wait()`나 `waitpid()`를 쓴다.

- 부모는 `wait()`에서 block된다(대기 상태로 진입).
- 자식이 끝나면 부모가 깨어나고 `wait()`가 돌아온다.
- `wait()`는 자식의 종료 상태를 거둬들여서 좀비 프로세스가 남지 않게 정리하는 역할도 한다.

### 3.1 예제: p2.c (fork + wait)

```c
# p2.c

#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

int
main(int argc, char *argv[])
{
    printf("hello world (pid:%d)\n", (int) getpid());
    int rc = fork();
    if (rc < 0) {
        // fork failed; exit
        fprintf(stderr, "fork failed\n");
        exit(1);
    } else if (rc == 0) {
        // child (new process)
        printf("hello, I am child (pid:%d)\n", (int) getpid());
	sleep(1);
    } else {
        // parent goes down this path (original process)
        int wc = wait(NULL);
        printf("hello, I am parent of %d (wc:%d) (pid:%d)\n",
	       rc, wc, (int) getpid());
    }
    return 0;
}
```

```bash
make p2
./p2
```

![03. p2 실행 결과](./images/03_p2_wait.png)

#### 관찰 포인트

- `wait()`를 끼워 넣으면 출력 순서가 안정된다.
- 부모가 먼저 스케줄되더라도 바로 `wait()`에서 기다리게 되니 결국 자식이 먼저 출력한다.

---

## 4. exec(): 현재 프로세스를 다른 프로그램으로 교체한다

`exec()` 계열 함수는 현재 프로세스의 프로그램 이미지(코드/정적 데이터)를 다른 실행 파일로 갈아 끼우고 그 프로그램을 돌린다.

실습할 때 제일 눈에 띄는 특징이 하나 있다.

- `exec()`가 성공하면 보통 그 아래 코드는 실행되지 않는다(되돌아오지 않는다).

보통 열린 파일 디스크립터는 `exec()` 뒤에도 그대로 살아 있고 필요하면 `FD_CLOEXEC`(close-on-exec)를 걸어서 exec 시점에 닫히게 할 수 있다.

### 4.1 예제: p3.c (fork + exec + wait)

`p3.c`는 자식에서 `execvp()`로 `wc`를 돌려 `p3.c` 파일의 line/word/byte를 출력한다.

```c
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>
#include <sys/wait.h>

int
main(int argc, char *argv[])
{
    printf("hello world (pid:%d)\n", (int) getpid());
    int rc = fork();
    if (rc < 0) {
        // fork failed; exit
        fprintf(stderr, "fork failed\n");
        exit(1);
    } else if (rc == 0) {
        // child (new process)
        printf("hello, I am child (pid:%d)\n", (int) getpid());
        char *myargs[3];
        myargs[0] = strdup("wc");   // program: "wc" (word count)
        myargs[1] = strdup("p3.c"); // argument: file to count
        myargs[2] = NULL;           // marks end of array
        execvp(myargs[0], myargs);  // runs word count
        printf("this shouldn't print out");
    } else {
        // parent goes down this path (original process)
        int wc = wait(NULL);
        printf("hello, I am parent of %d (wc:%d) (pid:%d)\n",
	       rc, wc, (int) getpid());
    }
    return 0;
}
```

```bash
make p3
./p3
```

![04. p3 실행 결과](./images/04_p3_exec.png)

#### 관찰 포인트

- 자식 프로세스가 `wc`로 바뀐 것처럼 보인다.
- 코드 아래쪽에 있는 `printf(...)` 문장은 `exec()`가 성공하면 안 찍히는 게 정상이다.

### 4.2 exec 변형들(왜 이렇게 많나?)

리눅스에는 `execl()`, `execlp()`, `execle()`, `execv()`, `execvp()`, `execve()`처럼 변형이 여러 개 있다.
인자를 넘기는 방식이나 PATH 검색 여부, 환경 변수 전달 여부가 조금씩 다르다. 필요할 때 `man exec`를 열어 보는 게 정석이다.

---

## 5. 왜 fork()와 exec()를 굳이 분리했을까? (셸이 핵심)

셸이 외부 명령을 돌리는 기본 뼈대는 딱 네 단계 반복이다.

1) `fork()`로 자식 생성
2) 자식에서 실행 준비(FD 재배선 등)
3) `exec()`로 명령 실행
4) 부모는 `wait()`로 종료를 기다렸다가 프롬프트로 복귀

2번이 바로 `fork()`랑 `exec()` 사이에 끼어 있다.
이 짧은 틈이 있어서 셸이 프로그램 코드를 하나도 안 건드리고 실행 환경을 바꿀 수 있다.

---

## 6. 리다이렉션(>): 표준출력을 파일로 보내는 원리

아래 명령을 치면 셸이 `wc`의 표준 출력을 파일로 꽂아 준다.

```bash
wc p3.c > newfile.txt
```

셸이 자식에서 `exec()`를 부르기 전에 표준출력(stdout)을 먼저 파일로 연결해 두니 가능한 일이다.

### 6.1 핵심 아이디어: close(stdout) → open(file)

- 자식에서 `close(STDOUT_FILENO)`로 표준출력을 닫는다.
- `open("newfile.txt", ...)`로 파일을 연다.
- 그다음 `exec()`로 `wc`를 돌린다.

여기엔 OS 가정이 하나 깔려 있다.

- UNIX는 보통 안 쓰고 있는 FD 중 가장 낮은 번호부터 내준다.
- stdout(1)을 닫아 비워 두면 바로 다음 `open()`이 그 1번 자리를 다시 가져갈 가능성이 크다.
- 자연스럽게 `printf()` 같은 출력이 화면 대신 파일로 흘러 들어간다.

포인트가 하나 더 있다.

- 열린 파일 디스크립터는 `exec()`를 넘어가도 유지된다. 그래서 리다이렉션이 그대로 먹힌다.

좀 더 일반화된 구현에선 `dup2(newfd, STDOUT_FILENO)`처럼 원하는 FD로 명시적으로 꽂아 준다.
stderr까지 리다이렉션하려면 `dup2(newfd, STDERR_FILENO)`도 필요하다.

### 6.2 예제: p4.c (stdout → file)

```c
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>
#include <fcntl.h>
#include <assert.h>
#include <sys/wait.h>

int
main(int argc, char *argv[])
{
    int rc = fork();
    if (rc < 0) {
        // fork failed; exit
        fprintf(stderr, "fork failed\n");
        exit(1);
    } else if (rc == 0) {
	// child: redirect standard output to a file
	close(STDOUT_FILENO); 
	open("./p4.output", O_CREAT|O_WRONLY|O_TRUNC, S_IRWXU);

	// now exec "wc"...
        char *myargs[3];
        myargs[0] = strdup("wc");   // program: "wc" (word count)
        myargs[1] = strdup("p4.c"); // argument: file to count
        myargs[2] = NULL;           // marks end of array
        execvp(myargs[0], myargs);  // runs word count
    } else {
        // parent goes down this path (original process)
        int wc = wait(NULL);
	assert(wc >= 0);
    }
    return 0;
}
```

```bash
make p4
./p4

# 실행 직후에는 아무것도 안 찍힌 것처럼 보일 수 있음(출력이 파일로 갔기 때문)
cat p4.output
```

![05. p4 실행 + 결과 파일](./images/05_p4_redirect.png)

#### 관찰 포인트

- `./p4`를 돌려 보면 터미널엔 아무것도 안 찍히는 것처럼 보인다.
- 근데 `p4.output`을 열어 보면 `wc` 출력이 그대로 들어 있다.
- 셸이 뒤에서 하는 리다이렉션을 코드로 그대로 옮겨 본 예제다.

---

## 7. 파이프(|): 한 프로세스의 stdout을 다른 프로세스의 stdin으로

파이프도 본질은 똑같다. FD 연결이다.

- 앞 프로세스의 stdout → 파이프 write-end
- 뒤 프로세스의 stdin → 파이프 read-end

그래서 이런 명령이 돌아간다.

```bash
grep -o foo file | wc -l
```

OSTEP는 파이프도 리다이렉션이랑 원리는 비슷하지만 `pipe()` 시스템 콜로 두 프로세스를 같은 파이프에 묶어 준다는 점을 짚는다.

---

## 8. 프로세스 제어: signals, Ctrl+C / Ctrl+Z, kill()

fork/exec/wait 말고도 UNIX에는 프로세스를 제어하는 인터페이스가 꽤 많다. 대표적인 게 시그널(signals)이다.

- `kill()` 시스템 콜: 프로세스에 시그널 전송
- 셸 단축키:
  - `Ctrl+C` → 보통 `SIGINT`(인터럽트, 대개 종료)
  - `Ctrl+Z` → 보통 `SIGTSTP`(stop, 일시정지)
  - 일시정지한 프로세스는 `fg`로 다시 포그라운드에 올릴 수 있다

### 8.1 간단 실습: job control 흐름

```bash
sleep 100
# Ctrl+Z
jobs
fg %1
```

![06. job control](./images/06_job_control.png)

---

## 9. man, ps/top, 그리고 Homework

### 9.1 RTFM: man 페이지를 읽는 습관

번역본에는 RTFM 여담이 실려 있다.
fork/exec/wait 같은 API는 반환값이랑 에러 조건을 제대로 안 보고 쓰면 사고 나기 쉬우니 `man fork`, `man exec`, `man wait`를 찾아보는 습관을 들이는 게 좋다.

### 9.2 프로세스 관찰 도구

```bash
ps aux | head
top
```

### 9.3 숙제(코드)

이 장은 API를 손에 익히는 성격이 강하다.

- fork 이후 변수 값을 부모/자식에서 각각 바꿔 보고 서로 영향이 없는지 확인한다
- `open()` 후 `fork()` 해서 부모/자식이 같은 FD를 공유할 때 동작(오프셋/출력 섞임)을 관찰한다
- `wait()` 없이 자식이 항상 먼저 출력되게 만들 수 있는지 고민해 본다(왜 정석은 wait인지)
- `exec*()` 변형들을 하나씩 써 보고 차이를 정리한다(PATH 검색 여부 등)
- stdout을 닫고 `printf()`를 부르면 어떻게 되는지(오류/출력 누락) 확인한다
- `pipe()`로 자식 프로세스 두 개를 연결해 `cmd1 | cmd2`를 코드로 재현해 본다

영문 PDF에는 `fork.py` 시뮬레이터 숙제(Homework: Simulation)도 따로 있다.
프로세스 트리(부모/자식 관계)가 어떻게 바뀌는지 눈으로 따라가는 데 도움이 된다.

---

## 10. 용어정리

- `프로세스(Process)`: 실행 중인 프로그램 인스턴스다(주소공간/레지스터/FD 등 상태 포함).
- `PID(Process ID)`: 프로세스 식별자다.
- `fork()`: 현재 프로세스를 복제해 자식 프로세스를 만든다.
- `exec()`: 현재 프로세스 이미지를 다른 실행 파일로 갈아 끼운다(성공하면 보통 돌아오지 않는다).
- `wait()/waitpid()`: 부모가 자식 종료를 기다렸다가 상태를 수거(reap)한다.
- `파일 디스크립터(File Descriptor)`: 프로세스가 파일·파이프·소켓 등을 다루는 핸들이다(0/1/2는 stdin/stdout/stderr).
- `리다이렉션(Redirection)`: FD를 재배선해 표준입출력 흐름을 파일이나 파이프 쪽으로 바꾼다.
- `파이프(Pipe)`: 한 프로세스의 출력과 다른 프로세스의 입력을 커널 버퍼로 잇는다.
- `시그널(Signal)`: 프로세스에 전달되는 비동기 이벤트이자 제어 메시지다(SIGINT, SIGTSTP 등).
- `job control`: 셸이 포그라운드/백그라운드 작업을 관리하는 기능이다(`jobs`, `fg`, `bg` 등).
