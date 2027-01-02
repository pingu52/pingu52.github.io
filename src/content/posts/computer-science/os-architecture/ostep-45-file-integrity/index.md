---
title: "[OSTEP] 45. Data Integrity and Protection"
published: 2026-02-11 08:00:00
image: "./images/45_1.png"
description: "디스크의 잠재적 섹터 오류(LSE)와 데이터 손상(corruption)을 구분하고 체크섬(XOR, addition, Fletcher, CRC)의 원리와 배치 방식, misdirected write·lost write·스크러빙 대응 전략을 정리했다."
tags: [OS, Linux, OSTEP, Storage, Checksum, Integrity, ZFS]
category: "OS & Arch"
draft: false
---

『Operating Systems: Three Easy Pieces(OSTEP)』 45장(Data Integrity and Protection)을 읽고 정리한 노트다. SSD와 FTL 다음으로 스토리지 신뢰성과 데이터 무결성(data integrity)을 다룬다.

디스크가 아예 멈춰 버리는 고장(fail-stop)도 있다. 근데 현대 스토리지에서는 일부 기능이나 데이터만 망가지는 부분 실패(fail-partial)도 꽤 자주 생긴다.

- **잠재적 섹터 오류(Latent Sector Error, LSE)**: 해당 블록을 읽으려 할 때 디스크가 에러를 돌려준다.
- **데이터 손상(block corruption)**: 에러는 안 나는데 내용만 달라져서 조용히 틀린 값을 돌려준다.

![Figure 45.1: Frequency Of LSEs And Block Corruption](./images/45_1.png)

---

## 2. LSE와 corruption은 해결 방식이 다르다

### 2.1 LSE는 탐지가 쉽고, 복구는 redundancy의 문제다

LSE는 디스크가 직접 에러를 반환하니까 탐지 자체는 쉽다. 문제는 그다음이다. 미러나 패리티 같은 중복성(redundancy)으로 깨진 블록을 되살려야 한다.

- 미러 RAID라면 다른 복사본에서 읽어 온다.
- RAID-4/5라면 패리티 그룹으로 데이터를 재구성한다.

LSE 쪽은 체크섬보다 복구 경로가 제대로 갖춰져 있느냐가 더 중요하다.

### 2.2 corruption은 탐지가 핵심이고, 체크섬이 필요하다

corruption은 디스크가 멀쩡한 척 응답을 돌려주는데 안의 내용이 틀려 있다. 에러가 안 뜨니 시스템이 스스로 데이터 이상을 알아차릴 장치가 따로 필요하다. 여기서 가장 널리 쓰는 게 바로 체크섬이다.

---

## 3. 체크섬의 기본 개념

체크섬은 데이터 청크의 내용을 짧게 요약해 둔 값이다.

- 데이터 블록: $D$
- 체크섬 함수(알고리즘): $C$

데이터를 저장할 때 $C(D)$를 계산해서 같이 보관해 둔다. 나중에 읽을 때는 읽힌 데이터로 $C(D')$를 다시 계산해 저장된 값과 비교한다.

- $C_s(D)$: 저장된 체크섬(stored)
- $C_c(D)$: 읽은 데이터로 계산한 체크섬(computed)

$$
C_s(D) = C_c(D) \Rightarrow \text{정상일 가능성이 높음}
$$

$$
C_s(D) \ne C_c(D) \Rightarrow \text{corruption 탐지}
$$

단, 한 가지 전제가 있다. 체크섬은 탐지만 맡고 실제 복구에는 별도의 redundancy가 필요하다. redundancy가 따로 없으면 깨졌다는 걸 알아내도 에러를 반환하는 것밖에 할 수 있는 게 없다.

---

## 4. 체크섬 알고리즘의 종류

체크섬 알고리즘을 고를 때는 강도(strength)와 속도(speed) 사이의 트레이드오프를 따지게 된다. 탐지력이 강해질수록 보통 계산 비용도 커진다.

원본보다 훨씬 작은 값으로 요약하는 구조라 서로 다른 데이터가 같은 체크섬을 갖는 충돌(collision) 가능성은 원리상 남을 수밖에 없다.

### 4.1 XOR

바이트나 워드 단위로 전부 XOR 연산을 돌린다.

- 장점: 아주 빠르다.
- 단점: 같은 비트 위치에서 짝수 번 값이 뒤집히면 이상을 못 잡아낼 수 있다.

### 4.2 Addition

2의 보수 덧셈을 계속 누적하고 overflow는 그냥 버린다.

- 장점: 빠르다.
- 단점: 데이터가 shift되는 식의 변형에는 약하다.

### 4.3 Fletcher checksum

누적 합 두 개($s_1, s_2$)를 같이 관리해서 데이터 위치 정보를 일부 반영한다.

- $s_1 = (s_1 + D[i]) \bmod 255$
- $s_2 = (s_2 + s_1) \bmod 255$

XOR나 단순 addition보다 강하면서도 속도가 꽤 빠른 편이다.

### 4.4 CRC

데이터 전체를 커다란 이진수 하나로 보고 약속된 다항식으로 나눈 나머지를 체크섬으로 쓴다. 버스트 에러에 강하고 하드웨어 지원이 있어 빠르게 계산할 수 있는 경우도 많다.

---

## 5. 체크섬을 어디에 저장할까

막상 구현하려고 보면 체크섬 계산 자체보다 디스크에 어떻게 배치할지(레이아웃)가 더 골치 아픈 경우가 많다.

### 5.1 섹터 내 여유 공간(520-byte 섹터)

일부 디스크는 512B 대신 520B 섹터로 포맷해서 남는 8B를 체크섬 자리로 쓴다. 구조는 아주 깔끔한데 하드웨어 지원이 필요하다.

### 5.2 체크섬을 모아서 저장(checksum sector)

일반 디스크에서는 체크섬만 별도 섹터에 몰아 두고 그 뒤에 데이터 블록들을 이어 붙이는 식으로 배치할 수 있다.

- 장점: 어떤 디스크에서나 그대로 돌아간다.
- 단점: 데이터를 덮어쓸(overwrite) 때 체크섬 섹터까지 같이 고쳐야 해서 추가 I/O가 생길 수 있다.

배치 구조는 참고 문헌 PDF에 실린 레이아웃 그림을 같이 보면 이해하기 쉽다.

---

## 6. 새로운 문제 1: misdirected write

misdirected write는 디스크나 RAID 컨트롤러가 데이터 자체는 제대로 썼는데 주소를 잘못 잡아서 엉뚱한 위치에 기록해 버린 경우다.

단순히 C(D)만 저장해 둬서는 이런 상황을 탐지하기 어려울 수 있다. 체크섬에 physical ID를 같이 넣어 두는 방식이 유용하다.

- 체크섬 옆에 disk 번호와 block 오프셋을 함께 저장한다.
- 읽을 때 기대한 (disk, block) 값과 저장된 physical ID가 다르면 misdirected write로 잡아낸다.

![Misdirected Write Detection With Physical ID](./images/45_2.png)

---

## 7. 새로운 문제 2: lost write

lost write는 한 단계 더 까다롭다. 장치가 write를 끝냈다고 알려 줬는데 정작 디스크에는 아무것도 안 쓰여서 예전 데이터가 그대로 남아 있는 경우다.

남아 있는 예전 블록은 자기 체크섬과 일치할 가능성이 높고 physical ID까지 그대로 맞는다. 그래서 탐지가 어렵다. 보통 두 가지 방식으로 대응한다.

- **read-after-write**: 쓰자마자 바로 다시 읽어서 검증한다. 대신 I/O가 2배로 늘어나서 느리다.
- **상위 메타데이터에 체크섬 저장**: inode나 indirect 블록에 데이터 블록의 체크섬을 따로 저장해 둔다. 데이터 블록만 갱신이 빠졌다면 불일치로 잡아낼 수 있다. 단, 메타데이터와 데이터의 write가 모두 lost면 실패할 수 있다.

ZFS가 체크섬 포인터 방식을 쓰는 것도 이런 lost write에 대응하려는 설계다.

---

## 8. 스크러빙(scrubbing)

블록을 읽을 때만 검사하면 거의 접근하지 않는 cold data는 부패가 진행돼도 모를 수 있다. 그래서 많은 시스템이 주기적으로 전체 블록을 훑으면서 체크섬을 확인하는 스크러빙을 돌린다.

주기는 보통 nightly나 weekly 스케줄이 많이 언급된다.

---

## 9. 오버헤드

체크섬을 쓰려면 저장 공간도 따로 들고 계산과 검증에 시간도 들어간다.

### 9.1 공간

4KiB 블록마다 8B 체크섬을 붙인다고 치면 비중은 이 정도다.

$$
\frac{8}{4096} \approx 0.00195 = 0.195\%
$$

대략 0.19% 수준이고 4B 체크섬이라면 대략 그 절반이다.

### 9.2 시간

- CPU: 데이터를 쓸 때와 읽을 때 모두 체크섬 계산 비용이 든다.
- 최적화: 데이터 copy와 체크섬 계산을 한 번에 묶어서 처리하면 CPU 오버헤드를 줄일 수 있다.
- I/O: 체크섬을 데이터와 떨어뜨려 두면 추가 I/O가 생길 수 있다. 스크러빙에서도 백그라운드 I/O가 생긴다.

---

## 10. 요약

- 디스크 고장에는 fail-stop과 fail-partial이 있다.
- LSE는 탐지가 쉽고 복구는 redundancy로 풀면 된다.
- corruption은 탐지가 핵심이고 체크섬이 표준 해법이다.
- misdirected write는 checksum에 physical ID를 같이 넣어 탐지할 수 있다.
- lost write는 더 까다로워서 read-after-write나 상위 메타데이터 체크섬 같은 추가 장치가 필요하다.
- scrubbing은 잘 안 읽는 데이터의 부패를 미리 잡아내는 데 유용하다.

---

## 11. 용어 정리

- `Data Integrity`: 저장 장치가 오류 없이 원래와 같은 데이터를 돌려주는 성질
- `Fail-stop`: 장치가 고장 나면 동작을 멈추거나 에러를 분명하게 반환하는 실패 모델
- `Fail-partial`: 일부 요청은 정상처럼 보이지만 안쪽 데이터가 손상되는 실패 모델
- `LSE (Latent Sector Error)`: 읽을 때 드러나는 섹터/블록 단위의 잠재적 오류
- `Block Corruption`: 에러 없이 틀린 데이터를 반환하는 현상
- `Silent Corruption`: corruption이 시스템에 잡히지 않고 조용히 지나가는 상황
- `Checksum`: 데이터 블록을 요약한 값. 읽을 때 다시 계산해서 불일치를 탐지한다.
- `Collision`: 서로 다른 데이터가 같은 체크섬 값을 갖는 경우
- `XOR Checksum`: XOR 누적으로 구하는 아주 단순한 체크섬
- `Addition Checksum`: 덧셈 누적으로 구하는 간단한 체크섬
- `Fletcher Checksum`: 두 개의 누적 합으로 위치 정보를 일부 반영하는 체크섬
- `CRC`: 다항식 나눗셈 나머지를 쓰는 체크섬. 버스트 에러 탐지에 강하다.
- `Physical ID`: (disk, block)처럼 물리 위치를 식별하는 정보. misdirected write 탐지에 쓴다.
- `Misdirected Write`: 데이터가 원래 의도한 물리 위치와 다른 곳에 기록되는 오류
- `Lost Write`: write 완료가 보고됐는데 실제로는 기록되지 않아 이전 데이터가 그대로 남는 오류
- `Read-after-write`: write 직후 곧바로 read로 검증하는 기법
- `Scrubbing`: 백그라운드에서 전체 블록을 읽으며 체크섬을 확인하는 주기적 검사

---

## Reference

- [Operating Systems: Three Easy Pieces - Chapter 45: Data Integrity and Protection](https://pages.cs.wisc.edu/~remzi/OSTEP/file-integrity.pdf)
