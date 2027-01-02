---
title: "[OSTEP] 40. File System Implementation"
published: 2026-02-09 21:00:00
image: "./images/40_1.png"
description: "학습용 파일 시스템 VSFS(Very Simple File System)를 기준으로 superblock·bitmap·inode table 같은 on-disk 자료구조와 open·read·write가 만드는 실제 디스크 I/O 흐름을 추적한 노트다."
tags: [OS, Linux, OSTEP, FileSystem, VSFS, Inode]
category: "OS & Arch"
draft: false
---

앞 장에서 `open`, `read`, `write`, `fsync` 같은 파일 시스템 API를 사용자 관점에서 정리했다. 이제 한 단계 내려가서 운영체제가 이 API들을 **디스크 위의 어떤 자료구조**로 구현하는지, 각 시스템콜이 **어떤 블록을 어떤 순서로** 읽고 쓰는지 추적해 본다.

OSTEP는 이를 설명하려고 **VSFS(Very Simple File System)** 라는 학습용 파일 시스템을 꺼낸다. 구조는 단순하지만 아래 감각을 한 번에 잡게 해 준다.

- 메타데이터가 어디에 놓이고 왜 그 배치가 중요한가
- free space를 왜 별도 자료구조로 관리하는가
- i-number 하나로 inode 위치를 계산하는 방식
- 경로 탐색과 메타데이터 갱신 때문에 I/O가 왜 폭증하는가
- 이 비용을 줄이려면 캐싱과 버퍼링이 왜 필수인가

---

## 1. 파일 시스템을 보는 두 축

파일 시스템을 이해하는 가장 좋은 정신 모델은 두 축으로 나눠 보는 거다.

### 1.1 on-disk 자료구조

디스크를 블록 배열로 보고 그 위에 **데이터와 메타데이터**를 어떤 구조로 올릴지 정한다.

- 파일 데이터는 어디에 두는가
- inode 같은 메타데이터는 어디에 두는가
- 어떤 블록이 free인지 누가 추적하는가

### 1.2 접근 경로

`open()`, `read()`, `write()` 요청이 들어오면 **어떤 블록들을 어떤 순서로** 접근하는지 따라간다.

이 장에서는 특히 1.2의 접근 경로에 집중한다. 사용자 데이터보다 **메타데이터 I/O가 먼저 쏟아지는 구조**가 흔하고 그게 파일 시스템 성능을 좌우한다.

---

## 2. VSFS의 전체 레이아웃

VSFS는 디스크를 블록 단위로 쪼갠 뒤 블록 배열 위에 파일 시스템 자료구조를 배치한다. 예시에서 블록 크기는 $$B_{\mathrm{blk}} = 4\,\mathrm{KiB}$$ 이다.

### 2.1 장난감 파티션: 64 blocks

파티션 크기를 **64 블록**으로 두면 블록 주소는 0부터 63까지다. VSFS는 마지막 56블록을 data region으로 쓴다.

- data region: 블록 8–63 (총 56블록)

앞부분은 메타데이터 자리로 고정 배치한다.

| 구역 | 블록 범위 | 역할 |
|---|---:|---|
| superblock | 0 | 전체 메타정보, magic |
| inode bitmap | 1 | inode 할당 여부 |
| data bitmap | 2 | 데이터 블록 할당 여부 |
| inode table | 3–7 | inode 배열 |
| data region | 8–63 | 파일, 디렉터리 데이터 |

이 표가 이후 타임라인(그림 40.3, 40.4)을 이해하는 좌표계다.

### 2.2 inode table

파일마다 inode가 하나씩 필요하다. VSFS는 inode들을 디스크에 **배열**로 저장하고 이 영역을 inode table이라 부른다.

- inode 크기 $$B_{\mathrm{inode}} = 256\,\mathrm{B}$$
- 한 블록(4KiB)에 들어가는 inode 개수

$$
N_{\mathrm{ipb}} = \frac{B_{\mathrm{blk}}}{B_{\mathrm{inode}}}
= \frac{4096}{256} = 16
\tag{1}
$$

inode table을 5블록(블록 3–7)으로 잡으면 총 inode 수는 $$5 \times 16 = 80$$ 이다. 이 파티션에서 만들 수 있는 파일 수의 상한도 대략 80개라는 뜻이다.

### 2.3 free space 추적: bitmap 2개

파일을 만들고 블록을 할당하려면 어떤 inode나 데이터 블록이 free인지 알아야 한다. VSFS는 여기서 bitmap을 쓴다.

- inode bitmap: 블록 1
- data bitmap: 블록 2

각 비트가 0이면 free, 1이면 in-use다. 예시 규모에 비하면 bitmap 한 블록이 과하게 크지만 단순하게 가려고 블록 하나로 통째로 둔다.

### 2.4 superblock

남은 블록 0이 superblock이다.

- inode 수, data 블록 수
- inode table 시작 블록 번호
- data region 시작 블록 번호
- 파일 시스템 식별용 magic number 등

마운트 시 운영체제는 superblock부터 읽고 그 뒤 필요한 on-disk 구조를 정확히 찾아갈 수 있게 된다.

---

## 3. inode: 파일의 핵심 메타데이터

inode는 파일 이름을 뺀 대부분의 메타데이터를 담는 구조다.

- 권한, 소유자, 시간 정보
- 크기
- 데이터 블록 위치(포인터)
- 링크 수 등

### 3.1 i-number로 inode 위치 계산하기

inode는 디스크의 inode table에 배열로 저장된다. 그래서 i-number $i$ 만 알면 inode 위치를 바로 계산할 수 있다.

inode table 시작 블록을 $b_{\mathrm{it}}$, 블록당 inode 수를 $N_{\mathrm{ipb}}$ 라 두면 i-number $i$ 의 inode가 들어 있는 블록과 블록 내 오프셋은 아래 식처럼 구해진다.

$$
b(i) = b_{\mathrm{it}} + \left\lfloor \frac{i}{N_{\mathrm{ipb}}} \right\rfloor,\qquad
o(i) = i \bmod N_{\mathrm{ipb}}
\tag{2}
$$

이 식이 말해 주는 바는 단순하다.

- pathname 탐색으로 i-number만 알아내면
- inode table에서 그 inode를 읽어 오는 위치는 계산으로 바로 결정된다.

i-number가 파일 시스템 내부에서 inode를 가리키는 안정적인 핸들인 셈이다.

### 3.2 multi-level index: direct + indirect

inode 설계의 핵심 결정 중 하나는 데이터 블록을 어떻게 가리키느냐다.

- direct pointer: 데이터 블록을 직접 가리킴
- indirect pointer: 포인터 배열 블록을 가리킴

VSFS 예시는 아래 구조를 쓴다.

- direct pointer 12개
- single indirect pointer 1개

블록 크기 $B_{\mathrm{blk}} = 4\,\mathrm{KiB}$, 포인터 크기 $B_{\mathrm{ptr}} = 4\,\mathrm{B}$ 라면 간접 블록 하나가 담는 포인터 수는 이렇게 계산된다.

$$
N_{\mathrm{ptr}} = \frac{B_{\mathrm{blk}}}{B_{\mathrm{ptr}}}
= \frac{4096}{4} = 1024
\tag{3}
$$

single indirect까지 포함한 최대 파일 크기는 이렇다.

$$
B_{\max}
= (12 + 1024)\cdot 4\,\mathrm{KiB}
= 4144\,\mathrm{KiB}
\tag{4}
$$

double, triple indirect는 더 큰 파일을 지원하기 위한 일반화지만 이 장의 VSFS 예시에서는 single indirect만 봐도 포인터 계층의 핵심이 충분히 잡힌다.

---

## 4. 디렉터리도 파일이다

VSFS에서 디렉터리는 특별한 타입의 파일이다.

- 디렉터리 inode는 inode table에 있다.
- 디렉터리 데이터 블록은 data region에 있다.
- 데이터 블록 내용은 name → i-number 매핑 리스트다.

VSFS의 디렉터리 엔트리는 `inum`, `reclen`, `strlen`, `name` 같은 필드로 표현되고 각 디렉터리에는 항상 `.` 과 `..` 엔트리가 들어 있다.

VSFS 같은 단순 설계에서는 디렉터리 엔트리를 선형 검색한다. 그래서 디렉터리가 커질수록 경로 탐색 비용도 같이 올라간다.

---

## 5. Access Path: open, read, write가 만드는 I/O

아래 표들은 **캐시가 비어 있는 최악 조건**을 가정한 I/O 카운트다.

- page cache, inode cache가 비어 있다.
- 필요한 메타데이터를 디스크에서 직접 읽어야 한다.
- atime 갱신이 켜져 있어 `read()`가 inode write를 부를 수 있다.
- 디렉터리 데이터가 예시처럼 1블록에 들어간다고 가정한다.

실제 시스템도 같은 경로로 파일을 찾는다. 다만 캐시에 남은 블록, atime 갱신 정책, 미리 읽기(read-ahead)에 따라 디스크 I/O 횟수는 달라진다.

---

### 5.1 읽기: `/foo/bar`를 open하고 12 KiB를 read

Figure 40.3은 `/foo/bar`를 `open(O_RDONLY)` 후 3블록(12 KiB)을 읽는 타임라인이다.

![Figure 40.3: File Read Timeline](./images/40_3.png)

#### 5.1.1 open에서 경로 탐색이 만든 read 누적

`open`은 pathname을 따라 내려가며 inode와 디렉터리 데이터를 읽는다.

- 모든 traversal은 루트 디렉터리에서 시작한다.
- 루트는 부모가 없으므로 파일 시스템이 마운트 시점에 루트 inode 번호를 알고 있어야 한다.
- 많은 UNIX 계열에서 루트 inode 번호는 2다.

그래서 `/foo/bar`를 열기만 해도 대략 아래 블록 read가 누적된다.

- 루트 inode read
- 루트 디렉터리 데이터 read
- `foo` inode read
- `foo` 디렉터리 데이터 read
- `bar` inode read

pathname 레벨이 하나 늘 때마다 최소 inode 1회 + 디렉터리 데이터 1회 read가 추가된다고 보면 된다.

#### 5.1.2 read는 bitmap을 보지 않는다

단순 읽기는 allocation 구조(bitmap)를 보지 않는다. bitmap은 할당이 필요할 때만 접근한다.

#### 5.1.3 I/O 카운트 요약표

| 시스템콜 | 디스크 I/O 구성 | 읽기 횟수 | 쓰기 횟수 | 합계 |
|---|---|---:|---:|---:|
| `open(/foo/bar)` | 루트 inode + 루트 dir data + foo inode + foo dir data + bar inode | 5 | 0 | 5 |
| `read()` 1회 (블록 1개) | bar inode read + data block read + bar inode write (atime) | 2 | 1 | 3 |
| `read()` 3회 (총 12 KiB) | 위 패턴 반복 | 6 | 3 | 9 |
| **전체** | open + read(3 blocks) | **11** | **3** | **14** |

핵심은 하나다.

- 데이터 3블록을 읽는 작업인데도 데이터 I/O(3 reads)보다 메타데이터 I/O가 더 많아질 수 있다.

---

### 5.2 생성과 쓰기: create + 4 KiB write 3회

Figure 40.4는 `/foo/bar`를 생성하고 4 KiB write를 3번 돌리는 타임라인이다.

![Figure 40.4: File Creation Timeline](./images/40_4.png)

#### 5.2.1 create 자체가 이미 무겁다

파일 생성은 아래 작업을 동시에 처리해야 한다.

- 새 inode 할당
- 부모 디렉터리에 엔트리 추가
- 부모 디렉터리 inode 갱신

디렉터리가 커져서 새 데이터 블록이 필요해지면 data bitmap 갱신까지 추가된다.

#### 5.2.2 Figure 40.4 create 10 I/O를 표로 쪼개기

그림 40.4에서 `create(/foo/bar)`는 총 10 I/O를 만든다. 타임라인을 그대로 분해하면 이렇다.

##### A. 경로 탐색: `/foo`까지 내려가기

| 순서 | 대상 | I/O | 읽기 | 쓰기 |
|---:|---|---|---:|---:|
| 1 | 루트 inode | read | 1 | 0 |
| 2 | 루트 dir data | read | 1 | 0 |
| 3 | `foo` inode | read | 1 | 0 |
| 4 | `foo` dir data | read | 1 | 0 |
| 소계 |  |  | 4 | 0 |

##### B. create 메타데이터 갱신

| 순서 | 대상 | I/O | 읽기 | 쓰기 |
|---:|---|---|---:|---:|
| 5 | inode bitmap | read | 1 | 0 |
| 6 | inode bitmap | write | 0 | 1 |
| 7 | `foo` dir data | write (엔트리 추가) | 0 | 1 |
| 8 | `foo` inode | write (디렉터리 inode 갱신) | 0 | 1 |
| 9 | `bar` inode block | read | 1 | 0 |
| 10 | `bar` inode block | write (RMW로 새 inode 초기화) | 0 | 1 |
| 소계 |  |  | 2 | 4 |

합쳐 보면 create 전체는 총 10회다.

- 읽기 6회
- 쓰기 4회
- 합계 10회

여기서 처음 보면 의아한 지점이 하나 있다.

- `bar` inode는 아직 초기화도 안 됐는데 왜 read가 붙을까?

inode 하나는 256B 정도로 작고 이런 inode 여러 개가 4KiB 같은 더 큰 블록 안에 같이 들어 있다. 새 inode 한 칸만 고쳐 쓰려면 블록 단위로 read-modify-write를 거쳐야 해서 그 read가 타임라인에 찍히는 거다.

#### 5.2.3 allocating write 1회는 5 I/O

이제 파일에 새 블록을 할당하며 쓰는 allocating write는 논리적으로 **5 I/O**다.

| 순서 | 갱신 대상 | I/O |
|---:|---|---|
| 1 | data bitmap | read |
| 2 | data bitmap | write |
| 3 | 파일 inode | read |
| 4 | 파일 inode | write |
| 5 | 데이터 블록 | write |

Figure 40.4의 `write()` 3회는 이 패턴이 그대로 3번 반복된다.

#### 5.2.4 전체 합산

| 작업 | 합계 I/O |
|---|---:|
| create | 10 |
| allocating write 3회 | 15 |
| **전체** | **25** |

이 수치가 보여 주는 건 분명하다.

- 사용자 데이터 12 KiB를 쓰는 작업이 메타데이터 갱신 때문에 **25회의 디스크 I/O**를 만들 수 있다.
- 파일 시스템에서 흔히 말하는 **write traffic 증가**, **write amplification**이 바로 여기서 출발한다.

---

## 6. 느린 디스크를 버티는 방법: caching과 buffering

디스크 I/O는 느리다. 그래서 파일 시스템은 DRAM을 적극적으로 끌어다 쓴다.

### 6.1 읽기 캐싱: unified page cache

캐싱이 없다면 pathname 레벨이 하나 늘 때마다 open에 최소 2 reads가 더 필요하다.

- 디렉터리 inode read
- 디렉터리 data read

과거에는 파일 시스템 캐시를 메모리 일정 비율(예: 대략 10퍼센트)로 고정해 두는 방식도 썼지만 이러면 놀고 있는 캐시 페이지를 다른 용도로 재사용하기 어렵다.

현대 OS는 VM 페이지와 파일 시스템 페이지를 통합한 **unified page cache**로 동적으로 분배한다. 자주 접근되는 inode와 디렉터리 데이터가 메모리에 계속 남아 있게 되면서 5장에서 본 메타데이터 read 폭탄을 크게 줄일 수 있다.

### 6.2 쓰기 버퍼링: 지연 쓰기

read는 캐시로 완전히 걸러 낼 수 있지만 write는 영속성 때문에 결국 디스크로 내려가야 한다. 다만 파일 시스템은 쓰기를 즉시 내리지 않고 메모리에 버퍼링해 둔다.

- batching: 작은 업데이트를 모아 I/O 횟수를 줄인다.
- scheduling: 더 좋은 순서로 디스크 I/O를 배치한다.
- avoidance: 곧바로 생성됐다가 삭제되는 데이터는 디스크 기록 자체를 피할 수 있다.

대신 크래시 시 유실 가능성이 있어서 영속성이 필요하면 `fsync()`를 불러야 한다. 많은 시스템이 수 초에서 수십 초 단위로 쓰기를 지연시키는 배경에도 이 트레이드오프가 깔려 있다.

---

## 7. 요약

- 파일 시스템은 **on-disk 자료구조**와 **접근 경로** 두 축으로 보면 가장 빠르게 잡힌다.
- VSFS는 superblock, inode bitmap, data bitmap, inode table, data region으로 디스크를 구성한다.
- inode는 i-number로 위치를 바로 계산할 수 있고 direct·indirect 포인터로 큰 파일을 지원한다.
- `open`은 pathname traversal 때문에 메타데이터 read를 누적시킨다.
- `read`는 데이터 블록 I/O 외에 정책에 따라 inode write(atime)를 동반할 수 있다.
- create는 경로 탐색 + inode 할당 + 디렉터리 갱신이 겹쳐 매우 비싸다.
- allocating write 1회는 data bitmap과 inode 갱신 때문에 **5 I/O**를 만들 수 있다.
- 이를 줄이려면 unified page cache와 write buffering이 사실상 필수다.

---

## 8. 용어 정리

- `VSFS`: Very Simple File System. 학습용으로 단순화한 파일 시스템 모델.
- `Inode`: 파일의 메타데이터와 데이터 블록 위치를 저장하는 자료구조.
- `Superblock`: 파일 시스템의 전체 크기, 레이아웃 정보 등을 담은 블록.
- `Bitmap`: 블록의 할당 여부를 0과 1로 관리하는 자료구조.
- `Indirect Pointer`: 데이터 블록의 주소들을 담은 블록을 가리키는 포인터.
- `Direct Pointer`: 실제 데이터 블록을 바로 가리키는 포인터.

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 40: File System Implementation](https://pages.cs.wisc.edu/~remzi/OSTEP/file-implementation.pdf)
