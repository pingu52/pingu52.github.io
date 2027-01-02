---
title: "[OP-TEE] REE FS와 RPMB의 롤백 방지 범위"
published: 2026-12-06
description: "OP-TEE에서 REE FS와 RPMB FS, 그리고 둘을 결합한 구성의 롤백 방지 범위를 비교한다. 저장소 선택과 초기화 정책을 소스에서 짚어 본 뒤 HMAC이 유효한 과거 레코드를 Python 모델로 구분한다."
image: "./optee-ree-fs-rpmb-cover.jpg"
tags: [OP-TEE, TrustZone, RPMB, Secure Storage, Embedded Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

장치가 마지막으로 저장한 설정은 리비전 43인데 백업엔 바로 직전 버전인 42가 남아 있다. 둘 다 장치가 정상적으로 써 둔 레코드라 인증 태그도 멀쩡히 통과한다. 근데 여기서 42를 다시 넣었을 때 장치가 받아 줘도 될까? 그걸 가리려면 레코드 자체의 인증 태그 말고도 **마지막으로 확정한 상태가 뭔지** 따로 확인할 기준이 있어야 한다.

OP-TEE에서는 객체 본문과 최신 상태 기준을 어디에 두느냐에 따라 구성이 갈린다. 본문을 Linux 파일시스템에 둘 수도 있고 eMMC의 RPMB(Replay Protected Memory Block)에 직접 쓸 수도 있다. 본문은 Linux에 남기고 검증용 기준 해시만 RPMB에 맡기는 방식도 있다. 아래 구현 내용은 공개 OP-TEE OS 커밋 `23727cbae2c6` 기준으로 뜯어봤다. [OP-TEE Secure Storage 문서](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html) · [기준 소스](https://github.com/OP-TEE/optee_os/tree/23727cbae2c63f7a8e22494318ab8c990d0e10d3)

## 객체 본문과 최신 상태의 기준

우선 여기서 REE(Rich Execution Environment)는 Linux가 돌아가는 Normal World를 가리키고 TA(Trusted Application)는 Secure World에서 OP-TEE 저장 API를 부르는 쪽이다. 아래 비교는 Secure World와 저장소 키가 보호된다는 전제에서 출발한다. RPMB를 쓰는 경우라면 하드웨어 인증키와 내부 쓰기 카운터도 보호된다고 가정한다.

| 구성 | 객체 본문 | 롤백 방지에 쓰는 값 |
| --- | --- | --- |
| REE FS, 별도 기준값 없음 | Linux 파일시스템 | 없음 |
| RPMB FS | eMMC RPMB | 장치의 쓰기 카운터와 요청별 읽기 nonce |
| REE FS + RPMB 기준 해시 | Linux 파일시스템 | RPMB에 보관한 REE 디렉터리의 기준 해시 |

세 구성 다 객체 데이터 암호화는 OP-TEE가 맡는다. 근데 REE FS에 별도 기준값이 없으면 예전에 함께 저장해 둔 데이터와 인증 정보 짝이 지금도 그대로 들어맞을 수 있다. 그래서 검증을 통과했더라도 이게 어느 시점 레코드인지 따로 확인해 줄 근거가 필요하다. 물론 Linux 쪽에서 I/O를 막아 버리면 세 구성 모두 정상 동작에 필요한 데이터를 못 받을 수 있다.

## REE FS가 파일을 열 때 확인하는 것

REE FS에서는 `tee-supplicant`가 Linux 파일 I/O를 맡고 OP-TEE 코어가 Secure World 안에서 암호화와 검증을 처리한다. 기본 경로는 `/data/tee/`이고 객체 목록은 `dirf.db`가 쥐고 있다. 키는 저장소 키(SSK), TA별 키(TSK), 파일별 키(FEK) 세 단계로 나뉜다. TSK를 뽑을 때 TA의 UUID가 들어가고 FEK는 암호화된 상태로 보관된다. 다만 장치마다 정말 다른 키가 나오는지는 플랫폼의 HUK(Hardware Unique Key) 구현까지 확인해 봐야 한다. [OP-TEE 파일 구조](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html#ree-fs-secure-storage) · [키 관리 구현](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_fs_key_manager.c)

파일 블록 검증은 인증된 메타데이터와 해시 트리로 돌아간다. 데이터 블록 하나라도 달라지면 저장해 둔 트리와 해시가 어긋난다. 근데 리비전 42를 저장하던 시점의 데이터와 트리는 자기들끼리 짝이 딱 맞는다. 그때 만든 레코드가 지금도 유효한 상태인지는 현재 파일 바깥에 따로 보관한 기준을 대조해 봐야 알 수 있다. [해시 트리 구현](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/fs_htree.c)

RPMB에 해시를 안 두는 빌드라도 플랫폼이 별도 단조 증가 카운터를 지원할 수는 있다. 소스의 `open_dirh()`를 보면 RPMB 해시를 안 쓰는 경로에서 `nv_counter_get_ree_fs()`로 하한을 읽어 오고 쓰기를 확정할 때 `nv_counter_incr_ree_fs_to()`를 부른다. 이쪽 경로의 롤백 방지는 플랫폼이 내주는 카운터가 실제로 얼마나 보호되는지에 달려 있다. 앞 표의 첫 번째 줄은 RPMB 해시도 없고 믿을 만한 플랫폼 카운터도 없는 상황을 뜻한다. [REE FS의 카운터 처리](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_ree_fs.c#L649)

## RPMB의 쓰기 카운터와 읽기 nonce

eMMC RPMB의 인증키는 RPMB 메시지의 MAC을 계산할 때 쓰인다. 정작 저장된 객체 내용을 숨기는 기밀성은 OP-TEE RPMB FS 자체의 암호화가 따로 맡는다. [RPMB 인증과 데이터 암호화](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html#rpmb-secure-storage)

| 요소 | 쓰임새 |
| --- | --- |
| MAC | 메시지의 인증 대상 필드를 확인한다. |
| 쓰기 카운터 | 장치가 현재 카운터에 맞는 인증된 쓰기를 처리한다. 쓰기가 성공하면 카운터가 올라간다. |
| 읽기 nonce | 요청에 새 값을 담아 보내고 응답의 nonce와 MAC을 같이 대조한다. |

여기서 쓰기 카운터는 RPMB 장치 전체 단위다. 다른 객체를 저장해도 카운터가 오를 수 있어서 앱의 리비전 번호와 1:1로 맞지 않는다. 또 TA가 예전과 똑같은 설정을 새로 써 넣는 것도 권한만 있으면 정상 쓰기가 될 수 있다. 어떤 설정 변경을 승인할지는 결국 TA가 결정한다. [RPMB 응답 검증 구현](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_rpmb_fs.c#L887)

## REE FS 본문과 RPMB 기준 해시를 함께 쓰기

`CFG_REE_FS_INTEGRITY_RPMB`를 켜면 객체 본문은 계속 REE FS가 맡고 REE 디렉터리의 해시만 RPMB FS의 `dirfile.db.hash`에 따로 올려 둔다. `open_dirh()`가 이 해시를 기준으로 REE의 `dirf.db`를 열고 `commit_dirh_writes()`는 디렉터리 변경을 반영한 뒤 새 해시를 RPMB에 쓴다. 개별 객체 블록 검증은 원래대로 REE FS 해시 트리가 맡는다. [REE FS의 RPMB 해시 처리](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_ree_fs.c#L552)

```text
Linux 파일시스템                      RPMB FS
객체 본문과 검증 정보 ← dirf.db  ←  dirfile.db.hash
```

장치가 리비전 43을 확정하고 나면 RPMB 안의 해시도 43 시점 디렉터리를 가리키게 된다. 이전 백업을 읽으려 해도 OP-TEE는 **지금 RPMB에 남아 있는 해시**를 기준으로 `dirf.db`를 검증한다. 그 해시에 맞는 디렉터리 상태가 아니면 열기 자체가 실패한다.

## 실제 빌드에서 확인할 storage ID와 초기화 정책

빌드 옵션 `CFG_REE_FS`와 `CFG_RPMB_FS`는 쓸 수 있는 저장소를 정하고 실제로 어디에 쓸지는 TA가 넘기는 storage ID가 가른다. 기준 소스에서 `CFG_REE_FS_INTEGRITY_RPMB`의 기본값이 `CFG_RPMB_FS`를 따라가니까 결합 구성이 켜져 있는지 보려면 최종 빌드 설정과 TA 호출 쪽을 같이 확인하면 된다. [저장소 설정](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/mk/config.mk#L157) · [storage ID 분기](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/include/tee/tee_fs.h#L106)

| storage ID | 선택하는 저장소 |
| --- | --- |
| `TEE_STORAGE_PRIVATE` | 빌드에 REE FS가 있으면 REE FS. REE FS가 빠지고 RPMB FS가 있으면 RPMB FS. |
| `TEE_STORAGE_PRIVATE_REE` | REE FS를 명시적으로 선택 |
| `TEE_STORAGE_PRIVATE_RPMB` | RPMB FS를 명시적으로 선택 |

가령 두 저장소를 다 켜 둔 상태에서 TA가 `TEE_STORAGE_PRIVATE`를 넘기면 객체 본문은 그대로 REE FS에 남는다. 이미 쌓여 있던 객체를 RPMB FS로 옮기려면 기존 저장소에서 읽어 새 저장소에 쓰고 다시 읽어서 값이 같은지 확인하는 이관 절차를 따로 밟아야 한다.

초기화 쪽 설정도 한 번쯤 꼭 봐야 한다. `CFG_REE_FS_ALLOW_RESET`은 보호된 REE 목록이 날아갔을 때 빈 저장소를 새로 만들지 말지 제어하는 옵션이다. 만약 TA와 서브키 버전 하한을 담아 두는 DB까지 REE에 뒀다면 초기화될 때 그 상태도 같이 날아갈 수 있다. 두 버전 DB를 RPMB 쪽으로 빼 두는 옵션이 바로 `CFG_TA_VERSION_DB_RPMB`다. [초기화와 TA 버전 DB 설정](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/mk/config.mk#L405)

## Python으로 현재 레코드와 이전 레코드 구분하기

두 리비전 모두 정상 HMAC을 달고 있는 상황을 간단한 Python 코드로 떼어 놓고 봤다. 검증기가 현재 값의 해시를 따로 쥐고 있다가 들어온 레코드가 그 해시와 맞는지 대조하는 구조다. 세 번째 입력(`wrong tag`)은 메시지와 태그 짝이 어긋났을 때 제대로 걸러지는지 보는 대조군이다.

코드의 `trusted_hash`는 현재 상태 기준을 따로 보관한다는 가정을 메모리 변수 하나로 단순화해 둔 거다. 여기서 확인하는 범위는 레코드 인증과 상태 대조가 어떻게 다른지까지다.

```python
import hashlib
import hmac
import secrets

key = secrets.token_bytes(32)
previous = b"revision=42"
current = b"revision=43"
previous_tag = hmac.digest(key, previous, "sha256")
current_tag = hmac.digest(key, current, "sha256")
trusted_hash = hashlib.sha256(current).digest()

samples = [
    ("current", current, current_tag, (True, True)),
    ("previous", previous, previous_tag, (True, False)),
    ("wrong tag", current, previous_tag, (False, False)),
]

for label, record, tag, expected in samples:
    authentic = hmac.compare_digest(hmac.digest(key, record, "sha256"), tag)
    up_to_date = authentic and hmac.compare_digest(
        hashlib.sha256(record).digest(), trusted_hash
    )
    assert (authentic, up_to_date) == expected
    print(f"{label}: authentic={authentic}, current={up_to_date}")
```

```text
current: authentic=True, current=True
previous: authentic=True, current=False
wrong tag: authentic=False, current=False
```

결과를 보면 `previous`는 `authentic`이 참인데 `current`는 거짓으로 나온다. 42도 정상적으로 만들어 둔 레코드는 맞지만 지금 해시 기준으로 읽어야 할 레코드는 43뿐이다.

## 복구 때 남겨야 할 상태

인증서 객체와 현재 쓰는 인증서 ID를 따로 저장하는 경우도 걸리는 지점이 있다. 새 인증서를 막 저장한 직후 전원이 나가 버리면 참조 ID는 아직 이전 인증서를 가리키고 있을 수 있다. 이럴 때 기존 인증서를 계속 쓸지 새 인증서로 마저 넘길지는 앱에서 정해 둬야 한다. 장비 시험에선 저장 성공이 떨어진 시점과 재부팅 뒤 실제로 열린 객체·참조 ID를 같이 기록한다. 객체와 참조가 어떻게 엮이는지는 [ONVIF KeyStore 설계 글](/posts/embedded-system/protocol-security/onvif-advancedsecurity-keystore-foundation/)에서 따로 다뤘다.

RPMB를 쓰는 제품이라면 하드웨어 인증키를 어느 시점에 설정할지, 그리고 장치 수명 주기가 바뀌어도 저장소를 계속 읽을 수 있을지를 제품 정책으로 미리 정해야 한다. eMMC의 RPMB 인증키는 딱 한 번만 기록할 수 있다. 여기까지 확인한 범위는 공개 코드와 Python 모델까지다. 실제 장치의 RPMB 동작과 전원 차단 뒤 복구는 각각 실장비 시험이 필요하다. [OP-TEE RPMB 보안 고려사항](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html#security-considerations)

저장 객체를 열 때 확인하는 기준이랑 부트로더가 이미지에 거는 버전 하한은 각각 따로 챙겨야 한다. 새 펌웨어 부팅을 확정하기 전에 어떤 슬롯을 복구용으로 남겨 둘지는 [A/B 시험 부팅과 롤백 인덱스 글](/posts/embedded-system/bsp-build-system/ab-trial-boot-rollback-index/)에서 이어서 다룬다.
