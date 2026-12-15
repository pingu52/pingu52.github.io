---
title: "[Secure Boot] 14. 서명키를 폐기하기 전에 남겨 둘 부팅 경로"
published: 2026-12-13
description: "키를 교체하는 동안 현장 장치와 복구 이미지가 수용할 서명을 표로 대조한다. STM32MP의 공개 사례를 참고해 키 인덱스와 이미지 버전의 영향을 구분한다."
image: "./pingu-14.jpg"
tags: [Secure Boot, Key Rotation, OTP, OTA, Bootloader]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

서명키를 교체하는 계획을 세우다 보니 새 이미지보다 오래된 파일 하나가 신경 쓰였다. 수리할 때 쓰려고 보관해 둔 복구 이미지다. 출시 당시에는 부팅이 됐고 그 뒤로 파일을 건드린 적도 없다. 그런데 파일을 보관한 사이 장치가 허용하는 키는 바뀐다.

현장 장비를 모두 회수하기 힘들다면 기존 장비가 다음 버전으로 건너가는 방법과, 건너간 뒤 서비스센터가 쓸 방법을 같이 준비해야 한다.

## 유출된 키가 서명한 대상을 찾는다

부트 ROM이 신뢰하는 루트 키, OP-TEE가 TA를 검사할 때 쓰는 키, 업데이트 설치기가 신뢰하는 서명키는 검증을 맡은 코드부터 다르다. 예를 들어 새 TA 검증키를 OP-TEE 코어에 넣는 설계라면 그 코어를 승인하는 상위 부팅 단계의 서명이 필요하다. 루트 키를 바꿀 때는 ROM이 지원하는 교체 방식과 장치에 남겨 둔 신뢰 기준이 관건이다.

유출 사고에서는 노출된 키로 서명한 교체 요청의 진위부터 문제가 된다. 사고 전에 등록해 둔 독립된 신뢰 기준이나 별도 승인 경로가 있는지 확인한다. 현장 장치가 받아들일 안전한 교체 경로가 없다면 물리적인 서비스 절차까지 검토해야 한다.

## 키 번호와 펌웨어 버전을 나눠 보기

[ST의 STM32MP25 보안 지침 9쪽](https://www.st.com/resource/en/user_manual/um3370-stm32mp25xx-security-guidance-for-sesip-3-certification-stmicroelectronics.pdf#page=9)은 공개키의 해시를 모은 테이블과 그 테이블의 해시를 설명한다. [같은 문서의 15쪽](https://www.st.com/resource/en/user_manual/um3370-stm32mp25xx-security-guidance-for-sesip-3-certification-stmicroelectronics.pdf#page=15)에는 서명에 쓰는 키 번호와 첫 부트로더의 버전을 관리하는 규칙이 나온다. 더 높은 인덱스가 반영되면 낮은 번호의 키로 서명한 첫 단계 부트로더는 이후 검사에서 거절된다.

여기서는 이 비교만 빌려서 키 하한과 펌웨어 버전 하한을 분리했다. 예제의 숫자는 설명용이다. 실제 칩이 카운터를 갱신하는 시점과 예외 조건은 해당 ROM 사양을 따라야 한다.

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

![최소 키 번호와 버전이 올라가면서 기존 설치본과 복구본을 차례로 거절하는 예](./key-floor.png)

`service-old`는 버전이 10으로 가장 높다. 그래도 키 하한이 2가 되면 빠진다. 새 키로 서명한 `service-new`도 버전 하한이 9가 되는 순간 빠진다. 후보 이미지와 복구 이미지의 서명이 모두 유효하고 각 키가 사전 등록됐다고 가정한 결과다. 실제 서명을 검증하거나 OTP를 갱신하는 코드는 포함하지 않았다.

## 웹 업데이트로 바꿀 수 있는 범위

업데이트 패키지에 새 루트 키로 서명한 파일을 넣는 일과, 설치기가 그 파일을 해당 부팅 영역에 쓸 수 있는 일은 각각 확인해야 한다. 특정 제품에서 업데이트 대상이 rootfs뿐이라면 첫 부트로더를 바꿀 방법이 따로 필요하다. 설치 전에 기존 검증기가 새 패키지를 수용하는지도 확인한다.

키 교체 계획에는 **출발 상태와 도착 상태를 한 쌍으로** 적는다. 장기간 꺼져 있던 장비가 중간 릴리스를 건너뛸 때, 새 파일을 쓰다 전원이 끊겼을 때, 새 키를 수용한 뒤 이전 슬롯을 골랐을 때를 따로 적는다. [A/B 부팅 확정 시점](/posts/embedded-system/bsp-build-system/ab-trial-boot-rollback-index/)처럼 부팅 소프트웨어가 정하는 시점과 ROM이 자체적으로 바꾸는 시점도 구별한다.

마지막 시험에는 서비스센터가 보관한 복사본을 쓴다. 빌드 서버에 새 복구 이미지를 만들었어도 현장에서 꺼내 쓰는 파일이 그대로라면 교체 일정은 아직 남아 있다.

---

[이전 글 · OTP 잠금 전후의 출하 검사표](/posts/embedded-system/protocol-security/secure-boot-otp-production-checks/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · eMMC 복구 시험에서 발견한 예전 접속 기록](/posts/embedded-system/protocol-security/secure-boot-rma-recovery/)
