---
title: "[Embedded Linux] A/B 시험 부팅과 롤백 인덱스 확정 시점"
published: 2026-11-25
description: "A/B 업데이트에서 새 슬롯 시험 부팅과 롤백 인덱스 갱신 사이에 어떤 복구 경로가 남는지 짚어 봤다. Android Verified Boot의 성공 표시 순서를 따라가면서 재부팅 시점마다 이전 슬롯이 부팅 조건을 통과하는지 Python으로 확인했다."
image: "./ab-rollback-cover.jpg"
tags: [Embedded Linux, OTA, A/B Update, Verified Boot, Bootloader]
category: "BSP & Build"
categoryPath:
  - "Embedded System"
  - "BSP & Build"
draft: false
lang: "ko"
---

A 슬롯에서 돌던 장비에 업데이트를 깔고 B로 재부팅했는데 새 커널은 올라왔어도 사용자 공간에서 데이터 파티션을 마운트하지 못할 수 있다. 이때 디스크에는 A가 그대로 남아 있다. 근데 B를 처음 고르는 순간 부트로더가 허용할 최소 보안 버전까지 올려 버렸다면? A로 다시 돌아가려 해도 부팅 검증에서 막힌다.

Android의 A/B 부팅 절차는 바로 이런 사고를 막으려고 순서를 딱 갈라 뒀다. 새 슬롯에 부팅 성공을 먼저 기록하고 그 슬롯의 롤백 인덱스로 장치 하한을 올리는 작업은 그 뒤에 한다. 이 두 기록 사이에서 재부팅이 일어나면 실제로 어떤 차이가 나는지 짚어 봤다. [AOSP의 A/B 부팅 절차](https://source.android.com/docs/security/features/verifiedboot/boot-flow#flow-for-a-b-devices)

## 서명한 예전 이미지도 하한에서 걸린다

Android Verified Boot(AVB)의 서명 검증은 장치가 신뢰하는 키로 VBMeta에 서명했는지 확인한다. 그 메타데이터에 담긴 해시나 해시 트리 루트가 파티션 내용을 검사하는 기준이 된다. 근데 예전에 같은 키로 서명한 정상 이미지라도 이 검사는 통과할 수 있다. 그래서 어느 시점의 이미지까지 허용할지는 별도 값인 `rollback_index`로 가른다. [AVB의 VBMeta와 롤백 보호](https://android.googlesource.com/platform/external/avb/+/6f4de31814296d4ab315c497c33483ef3e2eac8d/README.md#rollback-protection)

장치는 변조를 감지할 수 있는 저장소에 인덱스 하한을 보관해 둔다. 검증을 강제하는 잠긴 장치라면 이미지가 쓰는 각 위치 `n`마다 `rollback_index[n] >= stored_rollback_index[n]` 조건을 맞춰야 한다. 아래 예제에서는 위치 하나만 놓고 본다. A의 인덱스와 장치 하한은 7이고 B에는 인덱스 8짜리 이미지가 들어 있는 상태다.

여기서 7과 8은 장치가 비교하는 보안 인덱스다. 두 릴리스가 똑같이 인덱스 7을 쓰면 배포 날짜가 더 이른 이미지도 하한 7을 그냥 통과한다. 반대로 하한이 8로 올라가면 인덱스 7인 이미지는 서명이 유효하고 버전 문자열이 아무리 높아도 여기서 걸러진다. 특정 보안 수정 이전 릴리스를 막으려면 수정본을 만들 때 어느 인덱스를 올릴지부터 먼저 정해 둬야 한다.

## B를 선택한 시점과 A로 돌아갈 수 없는 시점

Legacy A/B에서 `active`는 다음 부팅 때 먼저 시도할 슬롯을 뜻한다. 새 슬롯을 활성화하면 부트로더가 제한된 횟수만큼 부팅을 시도한다. 그동안 시스템이 Boot Control HAL의 `markBootSuccessful()`을 호출해 현재 슬롯의 성공을 기록한다. 끝내 성공을 못 찍고 시도 횟수를 다 쓰면 부트로더는 다른 부팅 가능 슬롯을 찾는다. 아래 표는 A가 이미 부팅에 성공했고 두 이미지의 서명과 무결성도 정상인 조건을 기준으로 정리했다. [AOSP의 슬롯 상태와 업데이트 수명 주기](https://source.android.com/docs/core/ota/ab#life-of-an-a-b-update)

| 재부팅 직전까지 끝난 작업 | B의 성공 표시 | 저장된 하한 | 재부팅 후 A(인덱스 7)의 상태 |
| --- | --- | ---: | --- |
| B 설치 후 다음 부팅 대상으로 선택 | 없음 | 7 | 하한을 통과한다. B의 시험 부팅을 시작한다. |
| B의 커널은 시작했지만 기동 검사에 실패 | 없음 | 7 | B의 시도 횟수를 소진하면 A가 복귀 후보가 된다. |
| B의 기동 검사 통과 후 성공 표시 저장 | 있음 | 7 | A도 아직 하한을 통과한다. 다음에 검증한 B로 하한을 올릴 수 있다. |
| B의 검증된 인덱스 8을 하한으로 저장 | 있음 | 8 | A는 하한에서 탈락한다. 슬롯 우선순위를 바꿔도 결과는 같다. |

두 번째 행에서 B가 진짜 성공했는지 판정하는 근거는 장비마다 다르다. 데이터 파티션이 필요한 장비라면 마운트가 끝나고 주 서비스가 데이터를 읽어 들일 때까지 기다릴 수 있다. 데몬이 떴다는 로그만 보고 성급히 성공을 기록해 버리면 바로 뒤이어 처리해야 할 마운트 오류를 놓칠 수 있다. 서비스가 요청을 받을 준비가 됐음을 알리는 방식은 [systemd의 기동 순서와 준비 상태](/posts/system-engineering/server-infra/systemd-ordering-readiness-watchdog/)에서 따로 다뤘다.

세 번째 행은 성공 표시만 저장하고 하한을 쓰기 직전에 전원이 끊긴 경우다. 이래도 다음 부팅에서 B의 성공 표시를 읽고 B를 다시 검증하면 하한 갱신을 재시도할 수 있다. 근데 네 번째 행까지 넘어가면 복구 정책도 달라진다. A의 파일이 온전히 남아 있다는 것만으로는 복구를 보장할 수 없다. 나중에 B가 고장 날 상황까지 대비하려면 새 하한에서 검증을 통과하는 복구 이미지나 슬롯이 따로 필요하다.

이 순서는 Android처럼 새 업데이트가 시험 부팅에 실패했을 때 복귀하는 정책에 맞춰져 있다. 만약 성공을 확정한 뒤에도 이전 슬롯으로 돌아갈 수 있어야 하는 제품이라면 선택이 달라진다. AVB 문서는 이런 경우 모든 부팅 가능 슬롯이 통과할 수 있는 범위에서 하한을 최대한 올리는 방법을 설명한다. 위 예에서 A까지 살려 두려면 하한은 7에 묶여 있어야 한다. 대신 다른 인덱스 7 이미지도 하한 검사만으로는 막지 못한다. [AVB의 저장된 롤백 인덱스 갱신 정책](https://android.googlesource.com/platform/external/avb/+/6f4de31814296d4ab315c497c33483ef3e2eac8d/README.md#updating-stored-rollback-indexes)

## 재부팅 경계를 Python으로 확인하기

아래 코드는 A와 B의 이미지 검증은 끝난 상태라고 보고 재부팅을 넘겨 남는 두 값만 추려 본 모델이다. `successful`이 B의 성공 표시이고 `floor`가 장치에 기록한 하한이다. 기동 검사에 실패한 경우와 성공 표시 직후 재부팅한 경우를 나눠서 확인한다.

```python
from dataclasses import dataclass, replace


@dataclass(frozen=True)
class State:
    successful: bool
    floor: int


def update_floor(state, verified_index):
    if state.successful and verified_index > state.floor:
        return replace(state, floor=verified_index)
    return state


a_index, b_index = 7, 8
trial = State(successful=False, floor=7)

# 시험 부팅에 실패했다. 다음 부팅이 하한 갱신을 시도해도 A가 남는다.
after_failure = update_floor(trial, b_index)
assert after_failure == trial
assert a_index >= after_failure.floor

# B가 기동 검사를 통과했다. 성공 표시만 저장한 지점에서 재부팅한다.
confirmed = replace(trial, successful=True)
assert a_index >= confirmed.floor

# 재부팅 후 검증한 B의 인덱스를 저장한다. 이제 A는 하한에 걸린다.
committed = update_floor(confirmed, b_index)
assert a_index < committed.floor == b_index
assert update_floor(committed, b_index) == committed
```

돌려 보면 성공 표시만 찍은 직후에는 A가 여전히 조건을 만족하고 하한을 8로 올린 뒤 같은 작업을 반복해도 값은 8에 머문다. 다만 이 모델은 각각의 쓰기가 온전히 끝난 경계에서만 실행을 끊는다. 저장 도중 전원이 꺼져 기록이 일부만 남거나 여러 인덱스를 올리다 중단되는 상황은 보드의 저장 방식에 달려 있다. 실제 전원 차단 시험에서는 다시 읽힌 성공 표시와 위치별 하한, 부트로더가 고른 슬롯을 함께 기록해야 어느 쓰기까지 살아남았는지 판단할 수 있다.
