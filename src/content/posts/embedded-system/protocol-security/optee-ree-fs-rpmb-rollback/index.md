---
title: "[OP-TEE] REE FS와 RPMB의 롤백 방지 범위"
published: 2026-12-06
description: "OP-TEE에서 REE FS, RPMB FS, REE FS와 RPMB를 결합한 구성을 비교한다. 저장소 선택과 초기화 정책을 소스에서 확인하고, HMAC이 유효한 과거 레코드를 Python 모델에서 구분한다."
image: "./optee-ree-fs-rpmb-cover.jpg"
tags: [OP-TEE, TrustZone, RPMB, Secure Storage, Embedded Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

장치가 마지막으로 저장한 설정은 리비전 43이다. 백업에는 한 단계 전인 42가 있다. 두 레코드 모두 장치가 정상적으로 저장했으니 각각의 인증 태그도 유효하다. 장치가 42를 받아도 되는지 결정하려면, 레코드의 인증 태그와 별도로 **마지막으로 확정한 상태가 무엇인지** 확인할 수 있어야 한다.

OP-TEE에서 이 차이는 객체 본문과 현재 상태의 기준을 어디에 저장하는지로 드러난다. Linux 파일시스템에 본문을 보관할 수도 있고, eMMC의 RPMB(Replay Protected Memory Block)에 직접 쓸 수도 있다. 본문은 Linux에 두고 검증에 쓰는 기준 해시만 RPMB에 맡기는 구성도 있다. 구현은 공개 OP-TEE OS 커밋 `23727cbae2c6`을 기준으로 읽었다. [OP-TEE Secure Storage 문서](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html) · [기준 소스](https://github.com/OP-TEE/optee_os/tree/23727cbae2c63f7a8e22494318ab8c990d0e10d3)

## 객체 본문과 최신 상태의 기준

REE(Rich Execution Environment)는 여기서 Linux가 실행되는 Normal World를 뜻한다. TA(Trusted Application)는 Secure World에서 OP-TEE 저장 API를 호출한다. 아래 비교에서는 Secure World와 저장소 키가 보호되고, RPMB를 쓰는 구성에서는 하드웨어 인증키와 내부 쓰기 카운터도 보호된다고 가정한다.

| 구성 | 객체 본문 | 롤백 방지에 쓰는 값 |
| --- | --- | --- |
| REE FS, 별도 기준값 없음 | Linux 파일시스템 | 없음 |
| RPMB FS | eMMC RPMB | 장치의 쓰기 카운터와 요청별 읽기 nonce |
| REE FS + RPMB 기준 해시 | Linux 파일시스템 | RPMB에 보관한 REE 디렉터리의 기준 해시 |

세 구성 모두 OP-TEE가 객체 데이터를 암호화한다. REE FS에 별도 기준값이 없으면, 함께 저장했던 이전 레코드의 데이터와 인증 정보도 서로 일치할 수 있다. 검증에 통과했더라도 어느 시점의 레코드인지 따로 확인할 근거가 필요한 이유다. Linux가 I/O를 중단하면 세 구성 모두 정상 동작에 필요한 데이터를 받지 못할 수 있다.

## REE FS가 파일을 열 때 확인하는 것

REE FS에서 `tee-supplicant`는 Linux 파일 I/O를 맡고, OP-TEE 코어가 Secure World에서 암호화와 검증을 처리한다. 기본 저장 경로는 `/data/tee/`이고, `dirf.db`가 객체 목록을 관리한다. 키 관리에는 저장소 키(SSK), TA별 키(TSK), 파일별 키(FEK)가 쓰인다. TA의 UUID는 TSK를 만드는 데 들어가고, FEK는 암호화해 보관한다. 장치마다 다른 키를 쓰는지는 플랫폼의 HUK(Hardware Unique Key) 구현까지 확인해야 한다. [OP-TEE 파일 구조](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html#ree-fs-secure-storage) · [키 관리 구현](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_fs_key_manager.c)

OP-TEE는 인증된 메타데이터와 해시 트리로 파일 블록을 확인한다. 데이터 블록이 달라지면 저장한 트리와 해시가 맞지 않는다. 반면 리비전 42를 저장했던 시점의 데이터와 트리는 서로 일치한다. 그때 만든 레코드가 지금도 유효한 상태인지는 **현재 파일과 독립적으로 보관한 기준**을 대조해야 알 수 있다. [해시 트리 구현](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/fs_htree.c)

RPMB에 해시를 두지 않는 빌드에서도 플랫폼이 별도의 단조 증가 카운터를 제공할 수 있다. 기준 소스의 `open_dirh()`는 RPMB 해시를 쓰지 않는 경로에서 `nv_counter_get_ree_fs()`로 하한을 읽고, 쓰기를 확정할 때 `nv_counter_incr_ree_fs_to()`를 호출한다. 이 경로의 롤백 방지는 플랫폼이 실제로 제공하는 카운터의 보호에 달려 있다. 표의 첫 행은 RPMB 해시와 신뢰할 수 있는 플랫폼 카운터가 모두 없는 경우다. [REE FS의 카운터 처리](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_ree_fs.c#L649)

## RPMB의 쓰기 카운터와 읽기 nonce

eMMC RPMB의 인증키는 RPMB 메시지의 MAC을 계산하는 데 쓰인다. 저장된 객체의 기밀성은 OP-TEE RPMB FS의 암호화가 맡는다. [RPMB 인증과 데이터 암호화](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html#rpmb-secure-storage)

| 요소 | 쓰임새 |
| --- | --- |
| MAC | 메시지의 인증 대상 필드를 확인한다. |
| 쓰기 카운터 | 장치가 현재 카운터에 맞는 인증된 쓰기를 처리한다. 쓰기가 성공하면 카운터가 증가한다. |
| 읽기 nonce | 요청에 새 값을 담고, 응답의 nonce와 MAC을 함께 대조한다. |

쓰기 카운터는 RPMB 장치 단위다. 다른 객체를 저장해도 카운터가 오를 수 있으므로 앱에서 쓰는 리비전과 일대일로 대응하지 않는다. TA가 예전과 같은 설정을 새로 저장하는 것도 권한이 있는 정상 쓰기가 될 수 있다. 어떤 설정 변경을 승인할지는 TA가 결정한다. [RPMB 응답 검증 구현](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_rpmb_fs.c#L887)

## REE FS 본문과 RPMB 기준 해시를 함께 쓰기

`CFG_REE_FS_INTEGRITY_RPMB`를 켠 구성에서는 REE FS가 객체 본문을 계속 맡는다. OP-TEE는 RPMB FS의 `dirfile.db.hash`에 REE 디렉터리의 해시를 보관한다. `open_dirh()`는 이 해시를 기준으로 REE의 `dirf.db`를 열고, `commit_dirh_writes()`는 디렉터리 변경을 반영한 뒤 새 해시를 RPMB에 기록한다. 객체 블록은 REE FS의 해시 트리에서 검사한다. [REE FS의 RPMB 해시 처리](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/tee/tee_ree_fs.c#L552)

```text
Linux 파일시스템                      RPMB FS
객체 본문과 검증 정보 ← dirf.db  ←  dirfile.db.hash
```

장치가 리비전 43을 확정한 뒤에는 RPMB의 해시도 43 시점의 디렉터리를 가리킨다. 이전 백업을 읽을 때도 OP-TEE는 **현재 RPMB에 남아 있는 해시**를 기준으로 `dirf.db`를 검증한다. 현재 해시에 맞는 디렉터리 상태를 찾지 못하면 열기에 실패한다.

## 실제 빌드에서 확인할 storage ID와 초기화 정책

`CFG_REE_FS`와 `CFG_RPMB_FS`는 쓸 수 있는 저장소를 정한다. 어느 쪽에 객체를 쓸지는 TA가 넘기는 storage ID로 결정한다. 기준 소스에서 `CFG_REE_FS_INTEGRITY_RPMB`의 기본값은 `CFG_RPMB_FS`를 따르므로, 결합 구성을 쓰는지 확인하려면 최종 빌드 설정과 TA 호출을 함께 보면 된다. [저장소 설정](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/mk/config.mk#L157) · [storage ID 분기](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/core/include/tee/tee_fs.h#L106)

| storage ID | 선택하는 저장소 |
| --- | --- |
| `TEE_STORAGE_PRIVATE` | 빌드에 REE FS가 있으면 REE FS. REE FS가 빠지고 RPMB FS가 있으면 RPMB FS. |
| `TEE_STORAGE_PRIVATE_REE` | REE FS를 명시적으로 선택 |
| `TEE_STORAGE_PRIVATE_RPMB` | RPMB FS를 명시적으로 선택 |

예를 들어 두 저장소를 켜고 TA가 `TEE_STORAGE_PRIVATE`를 쓰면 본문은 REE FS에 남는다. 기존 객체를 RPMB FS로 옮길 때는 기존 저장소에서 읽고 새 저장소에 저장한 뒤, 다시 읽어 값이 일치하는지 확인하는 이관 절차가 필요하다.

초기화는 한 번 더 볼 부분이다. `CFG_REE_FS_ALLOW_RESET`은 보호된 REE 목록이 사라졌을 때 빈 저장소를 만드는 경로를 제어한다. TA와 서브키 버전 하한을 담는 DB까지 REE에 둘 경우 초기화 때 그 상태도 잃을 수 있다. `CFG_TA_VERSION_DB_RPMB`는 두 버전 DB의 저장 위치를 RPMB로 지정한다. [초기화와 TA 버전 DB 설정](https://github.com/OP-TEE/optee_os/blob/23727cbae2c63f7a8e22494318ab8c990d0e10d3/mk/config.mk#L405)

## Python으로 현재 레코드와 이전 레코드 구분하기

아래 모델은 두 리비전의 기록이 각각 유효한 HMAC을 갖는 상황에서 시작한다. 검증기는 현재 값의 해시를 따로 가지고 있고, 주어진 레코드가 그 해시와 일치하는지 확인한다. 세 번째 입력은 메시지와 태그가 짝이 맞는지도 확인하기 위한 대조군이다.

`trusted_hash`는 현재 상태를 가리키는 값을 따로 보관한다는 가정을 표현한다. 코드에서는 메모리 변수로 두었다. 이 예제로 확인하는 범위는 레코드 인증과 상태 대조의 차이다.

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

출력에서 `previous`의 `authentic`은 참이고 `current`는 거짓이다. 42는 정상적으로 만든 레코드이고, 현재 해시를 기준으로 읽어야 할 레코드는 43이다.

## 복구 때 남겨야 할 상태

인증서 객체와 현재 사용 중인 인증서 ID를 각각 저장한다고 하자. 새 인증서를 저장한 직후 전원이 끊기면 참조 ID는 이전 인증서를 가리킬 수 있다. 앱은 기존 인증서를 계속 쓸지, 새 인증서로 전환을 마칠지 정하고, 장치 시험에서는 저장 성공을 반환한 시점과 재부팅 뒤 열린 객체·참조 ID를 함께 기록한다. 객체와 참조의 관계는 [ONVIF KeyStore 설계 글](/posts/embedded-system/protocol-security/onvif-advancedsecurity-keystore-foundation/)에서 다뤘다.

RPMB를 쓰는 장치에서는 어떤 시점에 하드웨어 인증키를 설정하고, 장치의 수명 주기가 바뀌었을 때도 저장소를 읽을 수 있는지 제품 정책으로 정해야 한다. eMMC의 RPMB 인증키는 한 번만 기록할 수 있다. 이 글의 검증은 공개 코드와 Python 모델에 한정된다. 실제 장치의 RPMB 동작과 전원 차단 후 복구는 각각 실장비 시험이 필요하다. [OP-TEE RPMB 보안 고려사항](https://optee.readthedocs.io/en/latest/architecture/secure_storage.html#security-considerations)

저장 객체를 열 때 지키는 기준과 부트로더가 이미지에 적용하는 버전 하한은 각각 확인해야 한다. 새 펌웨어의 부팅을 확정하기 전에 어떤 슬롯을 복구용으로 남겨 둘지는 [A/B 시험 부팅과 롤백 인덱스 글](/posts/embedded-system/bsp-build-system/ab-trial-boot-rollback-index/)에서 이어서 다룬다.
