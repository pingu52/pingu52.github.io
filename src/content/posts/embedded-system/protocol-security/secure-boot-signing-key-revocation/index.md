---
title: "[Secure Boot] 14. 서명키를 폐기하기 전에 남겨 둘 부팅 경로"
published: 2026-12-13
description: "키를 바꾸는 동안 현장 장치와 복구 이미지가 어떤 서명을 받아들이는지 조건별로 맞춰 본다. STM32MP 공개 사례를 참고해 키 인덱스와 이미지 버전이 각각 어떻게 걸리는지 나눠 봤다."
image: "./pingu-14.jpg"
tags: [Secure Boot, Key Rotation, OTP, OTA, Bootloader]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

서명키 교체 계획을 짜다 보니 막상 새 이미지보다 오래된 파일 하나가 자꾸 걸렸다. 수리할 때 쓰려고 챙겨 둔 복구 이미지다. 출시할 때는 멀쩡히 부팅됐고 그 뒤로 파일을 건드린 적도 없다. 근데 파일을 묵혀 두는 사이 장비가 허용하는 키 쪽이 달라진다.

현장 장비를 전부 회수하기 어렵다면 기존 장비가 다음 버전으로 넘어가는 길과 넘어간 뒤 서비스센터가 쓸 복구 경로를 같이 챙겨 둬야 한다.

## 유출된 키가 서명한 대상을 찾는다

부트 ROM이 믿는 루트 키, OP-TEE가 TA를 검사할 때 쓰는 키, 업데이트 설치기가 보는 서명키는 검증을 맡은 코드부터 제각각이다. 새 TA 검증키를 OP-TEE 코어에 넣는 설계라면 그 코어를 승인하는 상위 부팅 단계의 서명이 필요하다. 루트 키를 바꿀 땐 ROM이 어떤 교체 방식을 지원하는지, 장치에 어떤 신뢰 기준을 남겨 뒀는지에 따라 방법이 갈린다.

유출 사고가 나면 제일 먼저 걸리는 게 있다. 이미 노출된 키로 서명한 교체 요청을 과연 진짜로 볼 수 있느냐는 문제다. 사고 전에 등록해 둔 독립된 신뢰 기준이나 별도 승인 경로가 있는지부터 확인한다. 현장 장치가 받아들일 안전한 교체 경로가 없다면 물리적인 서비스 절차까지 같이 따져 봐야 한다.

## 키 번호와 펌웨어 버전을 나눠 보기

[ST의 STM32MP25 보안 지침 9쪽](https://www.st.com/resource/en/user_manual/um3370-stm32mp25xx-security-guidance-for-sesip-3-certification-stmicroelectronics.pdf#page=9)을 보면 공개키 해시를 모아 둔 테이블과 그 테이블 전체의 해시 구조가 나온다. [같은 문서 15쪽](https://www.st.com/resource/en/user_manual/um3370-stm32mp25xx-security-guidance-for-sesip-3-certification-stmicroelectronics.pdf#page=15)에는 서명에 쓰는 키 번호와 첫 부트로더 버전을 관리하는 규칙이 적혀 있다. 더 높은 인덱스가 한번 반영되면 그보다 낮은 번호의 키로 서명한 첫 단계 부트로더는 다음 검사부터 바로 막힌다.

이 비교 방식만 따로 떼어 와서 키 하한과 펌웨어 버전 하한을 나눠 봤다. 예제에 쓴 숫자는 설명용이다. 실제 칩이 카운터를 언제 올리는지, 예외 조건이 뭔지는 해당 ROM 사양을 그대로 따라야 한다.

```python
images = {
    "installed": (1, 8),
    "candidate": (2, 9),
    "service-old": (1, 10),
    "service-new": (2, 8),
    "service-final": (2, 9),
}

def allowed(key_floor, version_floor):
    return [name for name, (k, v) in images.items()
            if k >= key_floor and v >= version_floor]

assert "service-old" in allowed(1, 8)
assert "service-old" not in allowed(2, 8)
assert "service-new" in allowed(2, 8)
assert allowed(2, 9) == ["candidate", "service-final"]
for limits in [(1, 8), (2, 8), (2, 9)]:
    print(limits, *allowed(*limits))
```

```text
(1, 8) installed candidate service-old service-new service-final
(2, 8) candidate service-new service-final
(2, 9) candidate service-final
```

![최소 키 번호와 버전이 올라가면서 기존 설치본과 복구본을 차례로 막는 예](./key-floor.png)

`service-old`는 버전이 10으로 제일 높다. 그래도 키 하한이 2로 올라가면 걸러진다. 반대로 새 키로 서명한 `service-new` 역시 버전 하한이 9가 되는 순간 바로 빠진다. 물론 후보 이미지와 복구 이미지 서명이 모두 유효하고 각 키도 미리 등록돼 있다는 전제에서 돌린 결과다. 실제 서명 검증이나 OTP 갱신 코드는 따로 넣지 않았다.

## 웹 업데이트로 바꿀 수 있는 범위

업데이트 패키지에 새 루트 키로 서명한 파일을 넣는 것과 설치기가 그 파일을 실제 부팅 영역에 쓸 수 있는지는 별개 문제다. 둘 다 따로 확인해야 한다. 만약 업데이트 대상이 rootfs뿐인 제품이라면 첫 부트로더를 갈아 끼울 방법부터 따로 챙겨야 한다. 설치하기 전에 기존 검증기가 새 패키지를 문제없이 받아들이는지도 빼먹지 않고 본다.

키 교체 계획을 적을 땐 출발 상태와 도착 상태를 꼭 한 쌍으로 묶는다. 오래 꺼져 있던 장비가 중간 릴리스를 건너뛰고 올라올 때, 새 파일을 쓰다가 전원이 뚝 끊겼을 때, 새 키를 받아들인 뒤 이전 슬롯을 골랐을 때도 각각 따로 적어 둔다. [A/B 부팅 확정 시점](/posts/embedded-system/bsp-build-system/ab-trial-boot-rollback-index/)처럼 부팅 소프트웨어가 정하는 시점과 ROM이 자체적으로 바꾸는 시점 역시 구분해서 본다.

마지막 시험은 꼭 서비스센터가 실제로 들고 있는 복사본으로 돌린다. 빌드 서버에 새 복구 이미지를 만들어 뒀어도 현장에서 꺼내 쓰는 파일이 그대로라면 키 교체는 아직 끝난 게 아니다.

---

[이전 글 · OTP 잠금 전후의 출하 검사표](/posts/embedded-system/protocol-security/secure-boot-otp-production-checks/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · eMMC 복구 시험에서 발견한 예전 접속 기록](/posts/embedded-system/protocol-security/secure-boot-rma-recovery/)
