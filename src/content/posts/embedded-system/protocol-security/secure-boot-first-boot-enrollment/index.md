---
title: "[Secure Boot] 12. 첫 부팅 도중 전원이 끊긴 장치의 키 등록"
published: 2026-12-09
description: "기기별 키를 만드는 시점과 공장 기록이 남는 시점 사이에 생기는 빈틈을 따져 봤다. 첫 부팅 도중 전원이 끊겨 재시도할 때 기존 객체와 인증서가 맞는지 보고 다음 동작을 가르는 흐름을 정리했다."
image: "./pingu-12.jpg"
tags: [Secure Boot, Provisioning, OP-TEE, Secure Element, TLS]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

공장에서 MAC 주소를 써 넣고 키 주입 공정을 하나 더 얹을지, 아니면 펌웨어가 처음 켜질 때 스스로 키를 만들게 둘지 따져 봤다. 처음엔 그냥 작업자가 케이블을 한 번 더 꽂아야 하나 정도만 신경 썼다. 근데 막상 순서를 적어 내려가다 보니 애초에 첫 전원이 어디서 들어오는지부터 짚고 가야 했다.

플래시에 이미지를 쓴 직후 검사 장비가 전원을 넣을 수도 있고 생산 라인에서 영상 검사를 하려고 켤 수도 있다. 어느 쪽이든 전원이 한 번 들어왔다는 것만으로 등록을 마쳤다고 보긴 어렵다. 장치 안의 키 생성과 서버 쪽 발급 기록은 아예 서로 다른 곳에 남는다.

## 등록을 마쳤다는 표시가 사라진 경우

보안 칩 안에서 키 쌍을 뽑고 공개키까지 읽었다. 발급 서버도 인증서를 내려줬다. 근데 그 응답을 장치에 막 저장하려는 순간 전원이 끊기면 어떻게 될까? 장치 쪽 완료 파일은 비어 있는데 서버에는 이미 발급 내역이 들어 있다.

이 상태에서 다음 부팅 때 무작정 키를 새로 만들면 기존 인증서와 짝이 안 맞는다. 키 생성 횟수나 객체 수에 제한이 걸린 칩이라면 시험하다가 저장 공간부터 바닥날 수도 있다. 그래서 재시도할 때는 무조건 새로 뽑기보다 기존 키로 어디까지 마쳤는지부터 확인한다.

![키 생성 뒤 전원이 끊겨도 장치 식별자와 공개키 지문을 대조해 발급 내역을 다시 찾는 흐름](./enrollment.png)

## 장치와 공장에 각각 남기는 값

공장에는 장치 제조 식별자, 작업 ID, 키 용도, 공개키 지문, 발급한 인증서 일련번호와 검사 결과를 남긴다. 반대로 장치에는 키를 다시 찾을 참조와 활성 인증서, 필요한 등록 상태만 넣어 둔다. 원장에 굳이 개인키까지 복사해 둘 이유는 없다.

같은 등록 작업으로 재요청이 들어왔을 때 이미 발급해 둔 인증서를 찾아 돌려주려면 서버에서도 중복 요청을 가려내야 한다. 장치와 작업이 같고 공개키 지문까지 맞으면 예전 결과를 그대로 꺼내 준다. 근데 같은 장치에서 온 요청인데 키가 달라졌다면? 교체를 승인한 기록이 있는지부터 확인한다. 인증서 만료와 폐기 여부도 같이 챙긴다.

[EST의 등록과 재등록 절차](https://www.rfc-editor.org/rfc/rfc7030.html#section-4.2)에서도 처음 인증서를 받을 때와 갱신할 때의 인증을 따로 나눈다. 생산 라인에서 실제로 갈라서 처리하고 싶은 경우는 표로 정리해 봤다. 작업을 시작할 자격과 장치 신원은 이미 따로 검증해 둔 상태가 전제다.

| 장치에서 읽은 값 | 해당 작업의 발급 기록 | 할 일 |
| --- | --- | --- |
| 키 없음 | 없음 | 등록 승인 후 키 생성 |
| 공개키 A | 없음 | A로 CSR 작성 |
| 공개키 A | 공개키 A에 발급 | 기존 결과 조회 후 설치 상태 확인 |
| 공개키 B | 공개키 A에 발급 | 중단 후 교체 이력 확인 |
| 키 없음 | 공개키 A에 발급 | 분실·보드 교체 여부 확인 |

## 생성 횟수보다 재시도 결과를 센다

인증서를 막 저장하려다 끊기는 상황만 떼어 내서 짧은 Python 코드로 옮겨 봤다. A와 B는 공개키 지문을 대신하고 장치 상태와 서버 기록은 그냥 메모리 안 딕셔너리 두 개로 나눴다.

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

돌려 보면 `('A', 1) 1`이 찍힌다. 같은 작업을 몇 번 다시 던져도 발급 기록은 한 건만 남고 장치에 들어간 일련번호도 그대로 1이다. 다만 이 코드는 흐름 순서만 확인하는 단순 모델이다. 실제로 서버에 동시 요청이 들어오는 환경이라면 작업 키에 유일성 제약을 걸고 발급 처리 중에 재시작하는 상황까지 다뤄야 한다.

실물 시험에서는 전원을 끊어 볼 지점을 더 잘게 쪼갠다. 키 객체를 만든 직후, CSR을 보낸 직후, 인증서를 저장한 직후, 활성 객체를 바꾼 직후까지 구간별로 끊어 본다. 그러고 나서 재부팅한 뒤 원장의 지문과 실제 TLS 서명에 쓴 키가 같은지 대조한다. 예전 완료 파일이 되살아나는 상황도 [OP-TEE 저장소와 롤백 방지](/posts/embedded-system/protocol-security/optee-ree-fs-rpmb-rollback/)에서 다룬 것처럼 이때 같이 시험해 볼 수 있다.

---

[이전 글 · 출하 펌웨어를 빌드하는 사람에게 필요한 권한](/posts/embedded-system/protocol-security/secure-boot-release-signing/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · OTP 잠금 전후의 출하 검사표](/posts/embedded-system/protocol-security/secure-boot-otp-production-checks/)
