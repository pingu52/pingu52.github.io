---
title: "[OSTEP] 43. Log-structured File Systems"
published: 2026-02-10 17:00:00
image: ""
description: "모든 업데이트를 덮어쓰지 않고 로그 끝에 순차 기록해 쓰기 성능을 끌어올리는 LFS의 설계와, imap·CR·Cleaner 동작 방식을 정리한 노트다."
tags: [OS, Linux, OSTEP, FileSystem, LFS, Log-structured]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 43장(Log-structured File Systems)을 읽고 정리한 노트다.

앞 장에서 본 FFS(Fast File System)는 디스크의 물리적 구조를 감안해서 지역성(Locality)을 살리는 쪽으로 성능을 끌어올렸다. 근데 90년대 초 버클리 연구진은 하드웨어 흐름 자체가 바뀌고 있다고 봤다. 그래서 접근을 아예 뒤집었다. 디스크를 거대한 로그처럼 써서 모든 쓰기를 큰 순차 쓰기로 바꿔 버리는 **LFS**(Log-structured File System)를 제안한 거다.

덮어쓰기를 안 하니 쓰기 성능은 챙길 수 있는데 대신 파일 위치가 계속 바뀌고 구버전 블록이 쓰레기로 쌓인다. LFS가 왜 나왔는지부터 움직이는 데이터를 어떻게 찾고 쓰레기 공간을 어떻게 회수하는지까지 이어서 정리했다.

---

## 1. 등장 배경: 기술 트렌드의 변화

LFS는 네 가지 관찰에서 출발했다.

1. **메모리가 커지고 있다**
   메모리가 커질수록 더 많은 데이터가 캐시에 올라가고 디스크 트래픽은 점점 쓰기 중심으로 바뀐다. 파일 시스템 성능을 쓰기 쪽이 좌우하기 쉬워진다.

2. **순차 I/O와 랜덤 I/O의 격차**
   디스크 전송 대역폭은 빠르게 늘었는데 seek와 회전 지연은 그만큼 안 빨라졌다. 랜덤 쓰기 대신 순차 쓰기를 만들어 내는 편이 훨씬 유리하다.

3. **기존 파일 시스템의 common workload 성능 한계**
   FFS가 block group으로 가까이 모아 줘도 작은 파일 생성 같은 작업에서는 inode, 비트맵, 디렉터리 블록 등 여러 메타데이터를 고쳐야 한다. 짧은 seek와 회전 지연이 계속 끼어서 peak sequential bandwidth에 한참 못 미친다.

4. **RAID-aware하지 않음**
   RAID-4/5 같은 parity 기반 RAID에서는 작은 쓰기가 들어올 때마다 read-modify-write 문제가 터진다. 기존 파일 시스템은 이 최악의 패턴을 피해 가게 설계되지 않았다.

목표는 깔끔하다. 쓰기를 가능하면 크고 연속적인 순차 쓰기로 바꿔서 positioning 비용을 상각하는 거다.

---

## 2. 순차 쓰기: 덮어쓰지 않고 append-only로 기록한다

LFS는 기존 블록을 덮어쓰지 않는다. 변경이 생기면 새 데이터 블록과 관련 메타데이터(inode 등)를 디스크 빈 공간 끝에 새로 이어 붙인다.

### 2.1 순차 주소로 쓰는 것만으로는 부족하다

연속된 주소에 블록을 쓰더라도 작은 write 두 번 사이에 시간이 벌어지면 그새 디스크가 돌아가 버린다. 그러면 다음 블록은 한 바퀴 가까이 기다린 뒤에야 쓸 수 있게 된다.

제 성능을 뽑으려면 두 조건이 동시에 맞아야 한다.

- 순차 주소
- 충분히 큰 contiguous write

### 2.2 세그먼트(segment)와 write buffering

그래서 LFS는 write buffering을 쓴다.

- 작은 업데이트들을 우선 메모리에 모아 둔다.
- 충분히 쌓이면 큰 덩어리로 묶어서 디스크에 한 번에 쓴다.

이 큰 덩어리를 **세그먼트**(segment)라고 부른다. 실제 세그먼트는 보통 몇 MB 단위다.

---

## 3. 얼마나 버퍼링해야 하는가

세그먼트가 클수록 positioning 오버헤드를 잘 상각해서 peak bandwidth에 가까워진다. 간단한 모델로 유도해 볼 수 있다.

- positioning 비용: $T_{\mathrm{position}}$
- peak 전송률: $R_{\mathrm{peak}}$
- 한 번에 쓰는 데이터 크기: $D$

$$
T_{\mathrm{write}} = T_{\mathrm{position}} + \frac{D}{R_{\mathrm{peak}}}
\tag{1}
$$

$$
R_{\mathrm{eff}} = \frac{D}{T_{\mathrm{position}} + \frac{D}{R_{\mathrm{peak}}}}
\tag{2}
$$

peak 대비 $F$ 만큼의 효율을 얻고 싶으면 $R_{\mathrm{eff}} = F\cdot R_{\mathrm{peak}}$를 만족하게 $D$를 잡으면 된다. 정리하면 이렇게 나온다.

$$
D = \frac{F}{1-F} \cdot R_{\mathrm{peak}} \cdot T_{\mathrm{position}}
\tag{6}
$$

식이 말해주는 직관은 단순하다.

- 원하는 효율 $F$가 1에 가까워질수록 필요한 $D$가 급격히 커진다.
- 그래서 LFS가 작은 쓰기를 모아 MB 단위로 버퍼링하는 거다.

---

## 4. 문제: inode를 어떻게 찾는가

FFS에서는 inode table이 고정 위치에 있어서 i-number만 알면 inode 주소를 바로 계산할 수 있었다.

근데 LFS는 덮어쓰기를 안 한다. inode를 갱신할 때마다 새 inode가 로그 끝으로 이동하면서 최신 inode들이 디스크 여기저기에 흩어진다. 이제 i-number만 들고는 inode를 찾을 수 없다.

---

## 5. 해결: indirection 계층, inode map(imap)

LFS는 i-number와 실제 inode 사이에 **indirection** 계층을 하나 끼워 넣는다. 이게 **inode map**(imap)이다.

- 입력: inode 번호
- 출력: 최신 inode의 디스크 주소

imap은 보통 배열처럼 두고 엔트리 하나는 4바이트 정도 디스크 포인터로 잡는다. inode가 새 위치에 써질 때마다 해당 inode 번호의 imap 엔트리도 같이 갱신된다.

### 5.1 imap도 고정 위치에 두지 않는다

근데 여기서 하나 더 걸린다. imap을 디스크의 고정 위치에 두면 inode를 갱신할 때마다 로그 끝에 한 번 쓰고 다시 imap 고정 위치에 가서 또 써야 한다. seek가 그대로 생겨서 성능이 무너진다.

그래서 LFS는 imap도 로그에 같이 쓴다. 전체를 다 쓰는 건 아니고 imap에서 갱신된 조각(chunk)만 골라서 데이터 블록, inode와 함께 같은 세그먼트에 기록한다.

---

## 6. 마지막 퍼즐: checkpoint region(CR)

imap 조각까지 디스크 여기저기에 흩어져 있다면 최신 imap 조각은 또 어디서 찾을까?

파일 시스템에는 어쨌든 고정된 시작점이 하나 필요하다. LFS는 디스크의 알려진 고정 위치에 **checkpoint region**(CR)을 둔다.

- CR은 최신 imap 조각들의 주소를 저장한다.
- CR을 자주 쓰면 seek가 생기니까 보통 수십 초 단위로 주기적으로만 갱신한다.

파일에 접근하는 경로는 이렇게 이어진다.

- CR 읽기
- imap 조각 위치 확인 및 imap 확보
- inode 위치 확인
- inode 읽기
- 데이터 블록 읽기

### 6.1 읽기 성능은 어떤가

처음에는 CR과 imap을 디스크에서 읽어야 하지만 imap은 메모리에 캐시해 둘 수 있다. imap이 캐시된 뒤에는 inode 번호로 inode 주소를 찾는 게 그냥 메모리 lookup이 된다. 그다음 데이터 읽기는 일반 UNIX 파일 시스템이랑 크게 다르지 않다.

---

## 7. 디렉터리와 recursive update problem

디렉터리는 전통적인 UNIX와 똑같이 (이름, inode 번호) 매핑의 집합이다.

덮어쓰지 않는 파일 시스템에서는 inode 위치가 바뀔 때 디렉터리도 같이 고쳐야 할 것처럼 보인다. 근데 디렉터리를 고치면 그 디렉터리의 inode도 바뀌고 그러면 상위 디렉터리도 또 바뀌면서 트리 전체로 연쇄 갱신이 번진다. 이걸 **recursive update problem**이라고 부른다.

LFS는 imap 하나로 이걸 깔끔하게 피한다.

- 디렉터리는 이름을 inode 번호에만 매핑한다.
- inode의 실제 위치 변화는 imap에서만 관리한다.

디렉터리를 건드릴 필요 없이 imap만 고치면 끝이다.

---

## 8. 새로운 문제: garbage collection, Cleaner

LFS는 덮어쓰지 않으니 갱신이 반복될수록 구버전 데이터와 구버전 inode가 디스크에 남는다. 더 이상 참조되지 않는 **garbage**다.

이걸 안 치우면 디스크가 금방 가득 찬다. 그래서 LFS는 백그라운드에서 **Cleaner**를 돌려 공간을 회수한다.

여기서 중요한 건 Cleaner가 블록 단위로 여기저기 땜빵하듯 free 공간을 만들면 안 된다는 거다. 그러면 디스크에 작은 구멍만 남아서 LFS가 큰 연속 공간에 세그먼트를 쓰기 어려워지고 성능이 급락한다.

그래서 Cleaner는 반드시 **segment 단위**로 움직인다.

- 오래된 세그먼트 M개를 읽는다.
- live block만 추린다.
- N개의 새 세그먼트로 압축해 다시 쓴다 (N < M).
- 기존 M 세그먼트는 통째로 free로 돌린다.

---

## 9. 메커니즘: 블록이 live인지 어떻게 판단하는가

그럼 어떤 블록이 아직 살아 있는지(live) 어떻게 알까? LFS는 각 세그먼트 앞부분에 **segment summary block**을 둔다. 여기에는 각 블록의 소속 정보를 적어 둔다.

- 어느 inode 번호에 속하는지
- 파일의 몇 번째 블록 오프셋인지

디스크 주소 A에 있는 블록 D의 liveness를 판정하는 흐름은 이렇다.

- summary에서 inode 번호 N과 오프셋 T를 꺼낸다.
- imap으로 N의 최신 inode 위치를 찾아 inode를 읽는다.
- inode가 가리키는 T번째 블록 주소가 A와 같으면 live다.
- 다르면 이미 더 최신 버전이 있다는 뜻이니 garbage다.

추가로 LFS는 truncation이나 delete 같은 경우를 빠르게 처리하려고 inode 버전 번호를 써서 비교 한 번으로 단축하는 최적화도 쓴다.

---

## 10. 정책: 언제 무엇을 청소할 것인가

Cleaner에는 메커니즘 말고 정책도 필요하다.

- 언제 청소할지
  - 주기적으로
  - 유휴 시간에
  - 또는 디스크가 거의 찼을 때

- 어떤 세그먼트를 고를지
  - 원 논문은 hot/cold 세그먼트 분리를 제안한다.
  - hot 세그먼트는 어차피 계속 덮어써져서 시간이 지나면 dead 블록이 더 늘어나니 너무 일찍 청소하면 손해가 크다.
  - cold 세그먼트는 상대적으로 안정적이어서 dead가 생기면 일찍 치우는 편이 효율적일 수 있다.

---

## 11. 크래시 복구

LFS에서도 쓰기 도중 크래시가 날 수 있다. 크게 두 경우가 문제다.

- 세그먼트를 쓰는 도중 크래시
- CR을 갱신하는 도중 크래시

### 11.1 CR 원자성 확보: CR을 2개 둔다

CR을 갱신하다가 중간에 깨지면 시작점이 통째로 망가질 수 있다. 그래서 LFS는 CR을 디스크 양 끝에 2개 두고 번갈아 갱신한다. 헤더와 꼬리 블록에 timestamp를 넣어 일관성을 검사한 뒤 가장 최신이면서 멀쩡한 CR을 고른다.

### 11.2 roll-forward: 마지막 checkpoint 이후를 복구한다

CR은 수십 초마다만 갱신되니 단순히 마지막 CR로만 돌아가면 그사이 업데이트가 통째로 날아간다.

손실을 줄이려고 LFS는 roll-forward를 돌린다.

- 마지막 일관된 CR에서 로그 끝을 찾는다.
- 그 이후 세그먼트들을 순차적으로 훑는다.
- 유효한 업데이트를 재구성해서 반영한다.

---

## 12. 요약

- **핵심 철학**: 모든 업데이트를 append-only로 기록해 쓰기를 큰 순차 쓰기로 만든다.
- **segment와 write buffering**: 큰 contiguous write를 만들어 내기 위한 메커니즘이다.
- **imap**: 계속 움직이는 inode를 추적하는 indirection 계층이다.
- **CR**: 최신 imap 조각을 찾기 위한 고정 시작점이다.
- **Cleaner**: segment 단위로 live block만 재배치해 큰 연속 free 공간을 만든다.
- **liveness 판정**: segment summary block과 imap, inode를 대조해 주소 일치로 판단한다.
- **crash recovery**: CR 2개와 roll-forward로 일관성과 최신성 사이를 절충한다.

LFS의 아이디어는 copy-on-write 계열 파일 시스템과 스토리지 계층 전반에 큰 영향을 남겼다. 큰 쓰기와 공간 회수라는 숙제는 오늘날에도 여전히 유효하다.

---

## 13. 용어 정리

- `Log-structured`: 덮어쓰기를 피하고 로그 append로 상태를 갱신하는 설계
- `Segment`: 큰 순차 쓰기를 만들기 위한 기록 단위
- `Imap (Inode Map)`: inode 번호에서 최신 inode 디스크 주소로의 매핑
- `Checkpoint Region (CR)`: 최신 imap 조각 주소들을 저장하는 고정 시작점
- `Cleaner`: live block만 재배치하고 segment 단위로 공간을 회수하는 백그라운드 작업
- `Segment Summary Block`: 각 블록의 inode 번호와 오프셋을 기록해 liveness 판단을 돕는 메타데이터
- `Roll-forward`: 마지막 checkpoint 이후 로그를 스캔해 유효한 업데이트를 복구하는 기법

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 43: Log-structured File Systems](https://pages.cs.wisc.edu/~remzi/OSTEP/file-lfs.pdf)
