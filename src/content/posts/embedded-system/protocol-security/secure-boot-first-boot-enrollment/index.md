---
title: "[Secure Boot] 12. 첫 부팅 도중 전원이 끊긴 장치의 키 등록"
published: 2026-12-09
description: "기기별 키를 만드는 시점과 공장 기록이 남는 시점 사이의 빈틈을 살핀다. 같은 작업을 재시도할 때 기존 객체와 인증서의 일치 여부로 다음 동작을 결정한다."
image: "./pingu-12.jpg"
tags: [Secure Boot, Provisioning, OP-TEE, Secure Element, TLS]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

공장에서 MAC 주소를 기록한 다음 키를 넣는 공정을 하나 더 만들지, 펌웨어가 처음 켜질 때 키를 만들지 검토했다. 처음에는 작업자 입장에서 케이블을 한 번 더 연결해야 하는지가 관심사였다. 순서를 적다 보니 첫 전원이 어디에서 들어오는지부터 확인할 필요가 생겼다.

플래시 기록 직후 검사 장비가 전원을 넣을 수도 있고 생산 라인에서 영상 검사를 하려고 켤 수도 있다. 어느 쪽이든 전원을 한 번 넣었다는 사실만으로 등록을 끝냈다고 보기 어렵다. 장치 안의 키 생성과 서버의 발급 기록은 서로 다른 곳에 남기 때문이다.

## 등록을 마쳤다는 표시가 사라진 경우

보안 칩 안에서 키 쌍을 만들고 공개키를 읽었다. 발급 서버는 인증서를 발급했다. 응답을 장치에 저장하기 직전에 전원이 끊겼다고 하자. 장치의 완료 파일은 비어 있고 서버에는 발급 내역이 있다.

다음 부팅에서 키를 다시 만들면 기존 인증서는 새 키와 짝이 맞지 않는다. 키 생성 횟수나 객체 수에 제한이 있는 칩이라면 시험 도중 저장 공간부터 소진할 수도 있다. 재시도할 때는 기존 키로 무엇을 끝냈는지부터 확인한다.

![키 생성 뒤 전원이 끊겨도 장치 식별자와 공개키 지문을 대조해 발급 내역을 다시 찾는 흐름](./enrollment.png)

## 장치와 공장에 각각 남기는 값

공장에는 장치의 제조 식별자, 작업 ID, 키의 용도, 공개키 지문, 발급한 인증서 일련번호와 검사 결과를 남긴다. 장치에는 키를 다시 찾을 참조와 활성 인증서, 필요한 등록 상태를 보관한다. 원장에 개인키를 복사해 둘 이유는 없다.

같은 등록 작업에서 이미 발급한 인증서를 찾아 돌려주려면 서버에서도 중복 요청을 구별해야 한다. 장치와 작업이 같고 공개키 지문까지 일치하면 이전 결과를 조회한다. 같은 장치의 요청인데 키가 달라졌다면 교체를 승인한 기록이 있는지 확인한다. 인증서 만료와 폐기 여부도 확인 대상이다.

[EST의 등록과 재등록 절차](https://www.rfc-editor.org/rfc/rfc7030.html#section-4.2)는 처음 인증서를 받을 때와 갱신할 때의 인증을 구분한다. 아래 표는 생산 라인에서 내가 구분하고 싶은 경우다. 작업을 시작할 자격과 장치 신원은 별도로 확인했다고 가정한다.

| 장치에서 읽은 값 | 해당 작업의 발급 기록 | 할 일 |
| --- | --- | --- |
| 키 없음 | 없음 | 등록 승인 후 키 생성 |
| 공개키 A | 없음 | A로 CSR 작성 |
| 공개키 A | 공개키 A에 발급 | 기존 결과 조회 후 설치 상태 확인 |
| 공개키 B | 공개키 A에 발급 | 중단 후 교체 이력 확인 |
| 키 없음 | 공개키 A에 발급 | 분실·보드 교체 여부 확인 |

## 생성 횟수보다 재시도 결과를 센다

다음은 인증서 저장 직전에 끊긴 경우를 줄인 Python 예제다. A와 B는 공개키 지문을 대신한다. 메모리 안의 사전 두 개에 장치 상태와 서버 기록을 나눠 담았다.

```python
device, ledger = {}, {}

def enroll(job, key, interrupt=False):
    if job in ledger and ledger[job][0] != key:
        return "review"
    if key is None:
        return "create"
    if job not in ledger:
        ledger[job] = (key, len(ledger) + 1)
    if interrupt:
        return "power cut"
    device[job] = ledger[job]
    return "installed"

job = ("camera-01", "tls", "batch-7")
assert enroll(job, None) == "create"
assert enroll(job, "A", True) == "power cut"
assert job not in device and len(ledger) == 1
assert enroll(job, "A") == "installed"
assert enroll(job, "A") == "installed"
assert enroll(job, "B") == "review"
assert enroll(job, None) == "review"
print(device[job], len(ledger))
```

출력은 `('A', 1) 1`이다. 같은 작업을 다시 요청해도 발급 기록은 한 건이고 장치가 저장한 일련번호도 1이다. 이 모델은 순서만 확인한다. 서버에 동시 요청이 들어오는 환경에서는 작업 키에 유일성 제약을 두고 발급 처리 중에 재시작하는 경우까지 다뤄야 한다.

실물 시험에서는 전원을 끊을 지점을 더 잘게 나눈다. 키 객체를 만든 직후, CSR을 보낸 직후, 인증서를 저장한 직후, 활성 객체를 바꾼 직후다. 재부팅 뒤에는 원장의 지문과 실제 TLS 서명에 쓴 키가 맞는지 대조한다. [OP-TEE 저장소와 롤백 방지](/posts/embedded-system/protocol-security/optee-ree-fs-rpmb-rollback/)에서 다룬 것처럼 예전 완료 파일이 복원되는 경우도 이때 함께 시험할 수 있다.

---

[이전 글 · 출하 펌웨어를 빌드하는 사람에게 필요한 권한](/posts/embedded-system/protocol-security/secure-boot-release-signing/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · OTP 잠금 전후의 출하 검사표](/posts/embedded-system/protocol-security/secure-boot-otp-production-checks/)
