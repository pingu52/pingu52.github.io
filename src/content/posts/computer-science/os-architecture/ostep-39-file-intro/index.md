---
title: "[OSTEP] 39. Files and Directories"
published: 2026-02-09 18:00:00
image: "./images/39_1.png"
description: "영속성을 다루는 운영체제의 핵심 추상화인 파일과 디렉터리 개념, 그리고 open·read·write·lseek·fork/dup 공유·링크 같은 시스템 콜 인터페이스를 정리한 노트다."
tags: [OS, Linux, OSTEP, Persistence, FileSystem, API]
category: "OS & Arch"
draft: false
---

앞에서는 프로세스(CPU 가상화)와 주소 공간(메모리 가상화)을 다뤘다. 둘 다 전원이 꺼지면 사라지는 휘발성 자원이다. 이제 데이터를 오래 보관하기 위한 운영체제의 세 번째 축인 **영속성(Persistence)** 으로 들어간다.

파일 시스템 구현(Implementation)으로 들어가기 전에 우선 사용자 관점에서 파일 시스템을 어떻게 쓰는지 인터페이스(API)부터 정리해 둔다.

---

## 1. 파일과 디렉터리

파일 시스템은 저장 장치를 다루기 위해 두 가지 핵심 추상화를 내준다.

1. **파일(File)**  
   읽고 쓸 수 있는 바이트의 선형 배열이다. 각 파일에는 저수준 이름인 **inode 번호(i-number)** 가 붙는다. 운영체제는 파일이 텍스트인지 이미지인지 의미를 해석하지 않고 그냥 바이트를 저장했다가 다시 돌려주는 역할만 맡는다.

2. **디렉터리(Directory)**  
   사람이 읽는 이름을 inode 번호에 매핑하는 **(이름, inode 번호)** 목록을 담는 특수한 파일이다. 디렉터리도 자기만의 inode 번호가 있고 안의 엔트리는 일반 파일이나 다른 디렉터리를 가리킨다. 이 엔트리들이 연결돼 전체 디렉터리 트리(계층)를 이룬다.

![Figure 39.1: An Example Directory Tree](./images/39_1.png)

`.c`나 `.jpg` 같은 확장자 표기는 관례에 가깝고 파일 시스템이 강제하지 않는 경우가 일반적이다.

---

## 2. 파일 생성과 입출력

### 2.1 open과 file descriptor

파일을 다루려면 보통 `open()`부터 부른다. `O_CREAT`를 주면 파일이 없을 때 새로 만든다. 세 번째 인자 `mode`도 이때만 쓰인다.

```c
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

int fd = open("foo",
              O_CREAT | O_WRONLY | O_TRUNC,
              S_IRUSR | S_IWUSR);
if (fd < 0) {
    /* error handling */
}
```

`open()`이 성공하면 **파일 디스크립터(file descriptor, fd)** 라는 정수를 돌려준다.

- fd는 프로세스마다 독립적인 핸들이다.
- 내부적으로는 프로세스의 열린 파일 테이블(보통 fd 테이블) 인덱스처럼 관리된다.
- 이후 `read()`, `write()`, `fsync()`, `close()` 같은 호출의 대상으로 쓰인다.

많은 시스템에서 프로세스는 시작할 때 이미 3개의 fd를 열고 출발한다.

- `0`: 표준 입력(stdin)
- `1`: 표준 출력(stdout)
- `2`: 표준 에러(stderr)

그래서 새로 `open()`한 fd가 `3`부터 시작하는 경우가 흔하다.

:::tip
strace로 시스템 콜 확인

리눅스에서는 `strace`로 프로그램이 어떤 시스템 콜을 호출하는지 바로 확인할 수 있다.
:::

```sh
strace -o trace.txt cat foo
```

---

### 2.2 read, write, close

`read(fd, buf, size)`는 파일에서 읽어 버퍼에 채우고 실제로 읽은 바이트 수를 돌려준다. EOF에서는 `0`을 리턴한다.  
`write(fd, buf, size)`는 버퍼 내용을 파일에 기록하고 실제로 쓴 바이트 수를 돌려준다.

실제로 코드를 짤 때는 아래 세 가지를 늘 염두에 둔다.

- `read()`/`write()`는 요청한 바이트 수보다 적게 처리하고 돌아올 수 있다.
- 실패하면 `-1`을 반환하고 원인은 `errno`로 넘어온다.
- 그래서 보통 반환값을 확인하며 루프를 돈다.

---

### 2.3 오프셋과 lseek

열린 파일마다 커널이 관리하는 **현재 오프셋(current offset)** 이 있다.

- `read()`나 `write()`로 `N`바이트를 처리하면 오프셋도 `N`만큼 늘어난다.
- 임의 접근이 필요하면 `lseek()`로 오프셋을 바꿀 수 있다.

```c
#include <sys/types.h>
#include <unistd.h>

off_t off = lseek(fd, 0, SEEK_END);
if (off == (off_t) -1) {
    /* error handling */
}
```

여기서 헷갈리기 쉬운 포인트가 하나 있다.

- `lseek()`은 **디스크 헤드를 직접 움직이지 않는다.**  
  그냥 커널 메모리에 있는 오프셋 값만 바꾼다.  
  다만 이후 `read()`/`write()`가 파일의 먼 위치를 건드리면 결과적으로 디스크 수준에서 임의 접근이 늘어 탐색과 회전 비용이 커질 수 있다.

---

### 2.4 오픈 파일 테이블(Open File Table)

fd는 프로세스 내부 fd 테이블 엔트리이고 그 엔트리가 커널의 **오픈 파일 테이블 엔트리(open file description)** 를 가리키는 구현이 일반적이다. 이 커널 엔트리가 아래 정보들을 추적한다.

- 어떤 inode를 가리키는지
- 현재 오프셋
- 접근 모드(읽기/쓰기)
- 참조 카운트(refcount)

이 구조 덕분에 같은 파일을 두 번 `open()`하면 각각 다른 오픈 파일 테이블 엔트리가 만들어지고 오프셋도 독립적으로 움직인다.

---

## 3. 열린 파일 엔트리 공유: fork와 dup

근데 오픈 파일 테이블 엔트리가 상황에 따라 **공유**되기도 한다. 이때는 오프셋도 같이 공유된다.

### 3.1 fork는 오프셋을 공유한다

`fork()`를 호출하면 자식은 부모의 fd 테이블을 복사하지만 각 fd가 가리키는 **오픈 파일 테이블 엔트리 자체는 공유**한다. 자연히 오프셋도 공유된다.

아래 코드가 그 현상을 가장 단순하게 보여 준다.

```c
#include <assert.h>
#include <fcntl.h>
#include <stdio.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

int main(void) {
    int fd = open("shared.txt", O_RDONLY);
    assert(fd >= 0);

    pid_t pid = fork();
    assert(pid >= 0);

    if (pid == 0) {
        /* child: advance the shared offset */
        off_t off = lseek(fd, 10, SEEK_SET);
        assert(off == 10);
        _exit(0);
    } else {
        wait(NULL);

        /* parent: offset was changed by the child */
        off_t off = lseek(fd, 0, SEEK_CUR);
        printf("offset=%lld\n", (long long) off);
        close(fd);
    }
    return 0;
}
```

![Figure 39.3: Processes Sharing An Open File Table Entry](./images/39_3.png)

이 성질은 여러 프로세스가 협력해서 같은 파일에 순차 기록을 이어 붙이는 패턴 등에서 일부러 쓰이기도 한다. 반대로 의도하지 않은 공유라면 오프셋 경쟁 때문에 결과가 뒤섞일 수 있으니 주의해야 한다.

### 3.2 dup, dup2도 오프셋을 공유한다

`dup(oldfd)`는 기존 fd와 같은 오픈 파일 테이블 엔트리를 가리키는 새 fd를 만든다. 오프셋과 상태를 그대로 공유한다는 얘기다. `dup2(oldfd, newfd)`는 새 fd 번호를 지정할 수 있다는 점이 다르다(PDF의 Figure 39.4가 이 포인트를 보여 준다).

```c
#include <assert.h>
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main(void) {
    int fd1 = open("shared.txt", O_RDONLY);
    assert(fd1 >= 0);

    int fd2 = dup(fd1);
    assert(fd2 >= 0);

    /* advance offset via fd1 */
    off_t a = lseek(fd1, 5, SEEK_SET);
    assert(a == 5);

    /* observe the same offset via fd2 */
    off_t b = lseek(fd2, 0, SEEK_CUR);
    printf("offset(fd2)=%lld\n", (long long) b);

    close(fd2);
    close(fd1);
    return 0;
}
```

셸의 리다이렉션 구현에 `dup2()` 계열이 많이 쓰이는 배경도 여기 있다.

---

## 4. 영속성 보장: fsync

보통 파일 시스템은 `write()`로 받은 데이터를 일단 메모리에 버퍼링해 뒀다가 나중에 저장 장치에 내려쓴다.

당장 영속성이 필요하면 `fsync(fd)`를 부른다.

```c
int fd = open("foo",
              O_CREAT | O_WRONLY | O_TRUNC,
              S_IRUSR | S_IWUSR);

write(fd, buffer, size);
fsync(fd);
close(fd);
```

여기서 자주 빠뜨리는 디테일이 하나 더 있다.

- 새 파일 생성이나 이름 변경 등으로 **디렉터리 엔트리**가 바뀌면 파일 내용만 `fsync(fd)`해서는 부족할 수 있다.
- 이름이 들어 있는 **디렉터리 자체도 fsync**해야 그 이름 변경이 영속적으로 반영되는 경우가 있다.

데이터와 메타데이터를 함께 영속화하려면 파일과 디렉터리까지 포함해 순서를 설계해야 한다.

---

## 5. 이름 변경과 원자성: rename

`mv`는 내부적으로 `rename(old, new)`를 부른다.

```c
#include <stdio.h>

int rc = rename("old_name", "new_name");
if (rc != 0) {
    /* error handling */
}
```

`rename()`은 보통 크래시 상황에서 원자적으로 동작하도록 구현된다. 크래시가 나더라도 이름은 old 아니면 new 중 하나로 남고 중간 상태가 안 보인다고 기대할 수 있다.

이 성질을 써먹는 고전적인 패턴이 있다. 파일을 안전하게 갱신할 때는 이렇게 짠다.

```c
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

int fd = open("foo.txt.tmp",
              O_WRONLY | O_CREAT | O_TRUNC,
              S_IRUSR | S_IWUSR);

write(fd, buffer, size);
fsync(fd);
close(fd);

/* atomic name swap */
rename("foo.txt.tmp", "foo.txt");

/* for full durability, fsync the directory that contains foo.txt */
```

추가로 기억해 둘 점도 있다.

- `rename()`은 같은 파일 시스템 내부에서 일어나는 원자적 변경을 전제로 한다.
- 서로 다른 파일 시스템 간 이동은 복사 후 삭제로 구현되는 경우가 많아 같은 원자성을 기대하기 어렵다.

---

## 6. 메타데이터 읽기: stat

파일 내용 외에 크기, 권한, 소유자, 링크 수, 시간 정보 같은 것들이 메타데이터다. 유닉스 계열에서는 `stat()`/`fstat()`로 조회한다.

```c
#include <stdio.h>
#include <sys/stat.h>

int main(void) {
    struct stat sb;
    if (stat("foo.txt", &sb) != 0) {
        return 1;
    }

    printf("size=%lld\n", (long long) sb.st_size);
    printf("inode=%lld\n", (long long) sb.st_ino);
    printf("nlink=%lld\n", (long long) sb.st_nlink);
    printf("mode=%o\n", (unsigned) sb.st_mode);

    return 0;
}
```

Figure 39.5는 `struct stat`의 대표 필드들을 보여 준다. 플랫폼마다 필드 구성이 조금씩 다를 수 있지만 핵심은 비슷하다.

```c
/* simplified view of struct stat (fields vary by platform) */
struct stat {
    dev_t     st_dev;     /* ID of device containing file */
    ino_t     st_ino;     /* inode number */
    mode_t    st_mode;    /* file type + permission bits */
    nlink_t   st_nlink;   /* hard link count */
    uid_t     st_uid;     /* user ID of owner */
    gid_t     st_gid;     /* group ID of owner */
    off_t     st_size;    /* total size, bytes */
    time_t    st_atime;   /* last access time */
    time_t    st_mtime;   /* last modification time */
    time_t    st_ctime;   /* last status change time */
};
```

---

## 7. 파일 삭제가 unlink인 이유

유닉스에서는 `unlink(path)`로 파일 이름을 지운다. 파일이 내부적으로 두 요소로 구성되는 구조라서 그렇다.

- inode: 파일 메타데이터와 데이터 블록을 가리키는 저수준 구조
- 디렉터리 엔트리: 사람이 읽는 이름을 inode 번호에 연결하는 링크

삭제는 이름과 inode의 연결을 끊는 작업이다. 시스템 콜 이름이 unlink인 것도 딱 그 뜻이다.

### 7.1 하드 링크와 링크 카운트

`link()`나 `ln`은 같은 inode를 가리키는 이름을 하나 더 만든다.

```sh
ln file file2
```

이때 `file`과 `file2`는 inode 번호가 같다. 파일 시스템은 inode 안에 **링크 카운트(nlink)** 를 유지한다.

- `unlink()`는 디렉터리 엔트리를 없애고 링크 카운트를 1 줄인다.
- 링크 카운트가 0이 되는 시점에야 inode와 데이터 블록이 해제된다.

추가로 어떤 프로세스가 그 파일을 이미 열어 두고 있다면 링크 카운트가 0이 돼도 마지막 fd가 닫힐 때까지 실제 데이터는 남아 있을 수 있다.

---

## 8. 디렉터리 API

### 8.1 mkdir, 그리고 . 과 ..

`mkdir()`로 디렉터리를 만든다. 빈 디렉터리에도 최소한 두 엔트리는 기본으로 들어 있다.

- `.`: 자기 자신
- `..`: 부모 디렉터리

### 8.2 디렉터리는 직접 write 할 수 없음

디렉터리도 파일이지만 일반 파일처럼 `write()`로 내용을 직접 바꿀 수는 없다. 디렉터리 형식은 파일 시스템 메타데이터라 무결성을 지키려면 파일 시스템이 직접 관리해야 한다. 그래서 파일을 만들거나 지우는 식으로 간접적으로만 갱신된다.

### 8.3 읽기: opendir, readdir, closedir

디렉터리 내용을 읽을 때는 아래 API를 쓴다.

```c
#include <dirent.h>
#include <stdio.h>

int main(void) {
    DIR *dp = opendir(".");
    if (!dp) return 1;

    struct dirent *d;
    while ((d = readdir(dp)) != NULL) {
        printf("%lu %s\n",
               (unsigned long) d->d_ino,
               d->d_name);
    }
    closedir(dp);
    return 0;
}
```

디렉터리 엔트리에는 이름과 inode 번호가 들어 있다. 더 많은 정보가 필요하면 각 엔트리에 `stat()`을 호출하는 방식이 흔하다.

### 8.4 삭제: rmdir

디렉터리 삭제는 `rmdir()`를 쓰는데 안전을 위해 **비어 있는 디렉터리만** 지울 수 있다. 비어 있다는 건 엔트리가 `.`와 `..`만 남아 있다는 뜻이다.

---

## 9. 심볼릭 링크

심볼릭 링크는 하드 링크의 제약을 풀려고 도입된 별도 파일 타입이다.

- 심볼릭 링크 자체가 자기만의 inode가 붙는 파일이다.
- 링크 파일 내용으로 대상 경로 문자열을 저장한다.
- 대상이 삭제되면 링크는 깨진 경로를 가리키는 dangling 상태가 된다.

원래 하드 링크에는 두 가지 제약이 있다.

- 디렉터리에 하드 링크를 만들 수 없다(디렉터리 트리에 사이클이 생길 위험이 있다).
- 다른 파일 시스템 파티션을 가로질러 하드 링크를 만들 수 없다(inode 번호는 파일 시스템 내부에서만 유일하다).

심볼릭 링크는 이런 제약을 피해 갈 수 있지만 대신 dangling 문제가 따라붙는다.

---

## 10. 권한 비트와 ACL

유닉스는 여러 사용자가 파일을 공유하는 시스템이라 접근 제어가 필요하다.

### 10.1 권한 비트

`ls -l`로 보면 `-rw-r--r--` 같은 문자열이 나온다.

- 첫 글자: 파일 타입(`-` 일반 파일, `d` 디렉터리, `l` 심볼릭 링크 등)
- 다음 9글자: 소유자, 그룹, 기타 사용자별 읽기/쓰기/실행 권한

`chmod 600 foo.txt`는 소유자만 읽기·쓰기를 허용한다.

디렉터리에서 실행 비트는 의미가 다르다. 디렉터리 실행 권한은 그 디렉터리로 `cd`하거나 경로 탐색을 할 수 있는 권한과 직결된다.

### 10.2 superuser와 ACL

로컬 파일 시스템에서는 root 같은 superuser가 모든 파일에 접근할 수 있는 경우가 많다. 더 정교한 제어가 필요한 시스템은 디렉터리 단위의 **ACL(Access Control List)** 같은 메커니즘을 함께 지원하기도 한다.

---

## 11. 파일 시스템 만들기와 마운트

디스크 파티션을 파일 시스템으로 초기화하려면 `mkfs` 계열 도구를 쓴다. 그리고 그 파일 시스템을 현재 디렉터리 트리의 한 지점에 붙이는 작업이 `mount`다.

```sh
mount -t ext3 /dev/sda1 /home/users
```

마운트 이후에는 `/home/users`가 새 파일 시스템의 루트가 된다. 이 방식 덕분에 여러 종류의 파일 시스템(ext 계열, proc, sysfs, tmpfs, 네트워크 FS 등)을 하나의 트리로 통합해 일관된 이름 체계로 다룰 수 있다.

---

## 12. 보안 관점 덤: TOCTTOU

파일을 검사한 뒤 실제로 쓰기까지 시간 간격이 생기면 그사이에 공격자가 대상을 바꿔치기할 수 있다. 이걸 TOCTTOU(time of check to time of use) 문제라고 부른다.

파일을 열 때 플래그를 적절히 쓰고 가능하면 경로 기준 검사보다 fd 기준 검사를 쓰는 쪽으로 위험을 줄일 수 있다.

---

## 13. 요약

- **파일**은 바이트 배열이고 저수준 이름으로 **inode 번호**가 붙는다.
- **디렉터리**는 (이름, inode 번호) 매핑 목록이고 트리를 이룬다.
- fd는 프로세스별 핸들이고 커널의 **오픈 파일 테이블 엔트리**를 가리킨다. 오프셋은 그 엔트리에 저장된다.
- `fork()`와 `dup()`는 오픈 파일 테이블 엔트리를 공유해 오프셋도 함께 공유한다.
- `fsync()`는 영속성을 강제하지만 디렉터리까지 포함해 올바르게 쓰는 게 중요하다.
- `rename()`은 원자적 교체 패턴의 핵심 빌딩 블록이다.
- `unlink()`는 이름과 inode의 연결을 끊는 호출이고 링크 카운트가 0이 될 때 실제 해제가 일어난다.
- 권한 비트와 ACL은 공유 환경에서 접근 제어를 담당한다.
- `mkfs`와 `mount`는 여러 파일 시스템을 하나의 트리로 합친다.

다음 장부터는 이런 추상화가 디스크 위에 어떻게 구현되는지(VSFS 등) 들어간다.

---

## 14. 용어 정리

- `inode (i-number)`: 파일의 메타데이터와 데이터 블록 위치를 담는 영속 구조
- `file descriptor (fd)`: 열린 파일을 가리키는 프로세스별 정수 핸들
- `open file table`: 열린 파일의 상태(오프셋, 권한, 참조 카운트 등)를 추적하는 커널 자료구조
- `offset`: 다음 `read`/`write`가 시작될 파일 내 위치
- `lseek`: 오프셋을 재설정하는 시스템 콜(자체로 디스크 I/O를 하지 않음)
- `unlink`: 디렉터리 엔트리를 제거해 이름과 inode의 연결을 끊는 시스템 콜
- `hard link`: 동일 inode를 가리키는 또 다른 이름
- `symbolic link`: 경로 문자열을 담는 별도 파일 타입의 링크
- `fsync`: 더티 데이터를 저장 장치로 강제 플러시하는 시스템 콜
- `rename`: 크래시 상황에서 원자적으로 이름을 교체하는 시스템 콜
- `mkfs`, `mount`: 파일 시스템 생성과 트리 결합

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 39: Interlude: Files and Directories](https://pages.cs.wisc.edu/~remzi/OSTEP/file-intro.pdf)
