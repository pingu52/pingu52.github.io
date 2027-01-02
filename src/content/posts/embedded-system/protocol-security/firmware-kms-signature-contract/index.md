---
title: "AWS KMS 펌웨어 서명과 C 검증기의 44바이트 입력 맞추기"
published: 2026-11-25
description: "펌웨어 서명용 44바이트 레코드를 잡고 AWS KMS의 RAW·DIGEST 입력 차이를 비교했다. OpenSSL C 검증기에 넣어서 엔디언, 이중 해시, 공개키가 어긋날 때 어떻게 갈리는지도 같이 확인했다."
image: "./kms-signature-cover.jpg"
tags: [AWS KMS, Firmware, ECDSA, OpenSSL, Embedded Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

펌웨어 서명기를 AWS KMS로 옮길 때 제일 먼저 걸렸던 건 하나였다. 장치 쪽 C 검증 코드가 새 서명을 그대로 받아 줄까? 양쪽 설정에 똑같이 'ECDSA, SHA-256'이라고 적어 놔도 서명기가 파일 끝 줄바꿈 하나를 빼먹거나 이미 뽑아 둔 해시를 한 번 더 해시하면 검증은 바로 깨진다.

서명 대상이 어디서 어긋나는지 뜯어보려고 작은 예제를 만들었다. 아래 예제에서 펌웨어 본문은 줄바꿈까지 합쳐 15바이트다. 서명기는 여기서 44바이트짜리 레코드를 만들고 검증기는 받은 본문만으로 같은 레코드를 다시 만든다. 두 프로그램이 처음부터 같은 레코드 파일을 읽게 해 두면 직렬화 차이를 아예 잡아낼 수 없다.

## 레코드의 8번째 바이트는 0이다

예제로 쓸 본문은 `hello firmware\n`이다. 눈으로 보기엔 마지막 `\n`이 두 글자 같지만 실제로는 LF 한 바이트(`0a`)다. 여기서 쓸 서명 레코드 `M`은 아래 세 필드를 순서대로 이어 붙인 44바이트 덩어리다.

| 오프셋 | 길이 | 필드 | 예제 값 |
| --- | ---: | --- | --- |
| 0–7 | 8 | 형식 식별자 | ASCII `FWDEMO1` 일곱 글자와 끝의 `00` |
| 8–11 | 4 | 본문 길이 | 부호 없는 32비트 빅엔디언 `00 00 00 0f` |
| 12–43 | 32 | 본문의 SHA-256 | `03 f4 36 eb … 0d 82` |

서명 값은 따로 보관한다. 레코드에 들어가는 본문 해시는 바이너리 32바이트다. 터미널에 찍히는 64자리 16진수 문자열을 그대로 복사해 넣으면 당장 필드 길이부터 틀어진다. C 구조체를 메모리 모양 그대로 저장해 버리면 정수 바이트 순서를 CPU에 맡기는 셈이 된다.

아래 코드로 서명기 쪽 입력을 뽑아 둔다. 이때 찍히는 `SHA256(M)` 값을 고정해 두면 공개키나 서명을 꺼내 오기 전에도 양쪽 구현의 직렬화 결과부터 맞춰 볼 수 있다.

```python
from hashlib import sha256
from pathlib import Path

payload = b"hello firmware\n"
record = b"FWDEMO1\0" + len(payload).to_bytes(4, "big") + sha256(payload).digest()

Path("record.bin").write_bytes(record)
Path("record.sha256").write_bytes(sha256(record).digest())
print(len(record), sha256(record).hexdigest())
```

```text
44 cfab8d9c79ab1e014f38592d1af789249e76b65f3124a69a48fc27d282af346e
```

## KMS에 맡길 해시는 어느 쪽인가

KMS 키는 `KeyUsage=SIGN_VERIFY`인 `ECC_NIST_P256`을 쓰고 서명 알고리즘은 `ECDSA_SHA_256`으로 고정한다. 이 조합에서 `MessageType`이 정하는 건 딱 하나다. 레코드의 SHA-256을 누가 계산할지다. 본문 해시 자체는 어느 쪽을 고르든 이미 레코드 마지막 32바이트에 들어가 있다. [AWS KMS 키 사양](https://docs.aws.amazon.com/kms/latest/developerguide/symm-asymm-choose-key-spec.html) · [AWS KMS Sign](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html)

| KMS `MessageType` | `Sign.Message`에 넘길 바이트 | ECDSA가 서명할 다이제스트 |
| --- | --- | --- |
| `RAW` | `M` 전체, 44바이트 | KMS가 계산한 `SHA256(M)` |
| `DIGEST` | 호출자가 계산한 `SHA256(M)`, 32바이트 | 받은 32바이트 그대로 |

KMS `Sign`의 메시지 입력 한도는 4,096바이트다. 이 구조는 펌웨어가 아무리 커도 본문 해시로 먼저 요약해 44바이트 레코드에 담으니까 `RAW`로도 서명할 수 있다. 이미 레코드 다이제스트까지 뽑아 둔 서명기라면 `DIGEST`를 명시한다. 근데 그 32바이트를 실수로 `RAW`로 넘기면 어떻게 될까? 서명 대상이 `SHA256(SHA256(M))`로 한 번 더 감싸진다. 원래 32바이트짜리 원문도 정상 입력으로 치니까 KMS는 입력 길이만 보고 이 실수를 잡아낼 수 없다. [AWS KMS Sign](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html)

## 장치에서 본문을 다시 읽어 검증하기

장치에는 신뢰하는 P-256 공개키가 미리 심어져 있다고 본다. KMS의 `GetPublicKey`가 내주는 공개키는 DER로 인코딩된 `SubjectPublicKeyInfo`다. `Sign`이 돌려주는 ECDSA 서명 역시 DER 인코딩이고 두 정수 `r`과 `s`를 담는 구조라 길이가 조금씩 달라질 수 있다. HTTP API나 AWS CLI의 JSON 응답에서는 이 두 바이너리 값이 모두 Base64로 나온다. C 검증기로 넘길 때는 쓰는 인터페이스에 맞춰 Base64를 먼저 풀고 실제 DER 서명 길이도 같이 넘긴다. [AWS KMS GetPublicKey](https://docs.aws.amazon.com/kms/latest/APIReference/API_GetPublicKey.html) · [AWS KMS Sign](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html)

검증기는 받은 본문의 길이를 직접 세고 해시도 새로 계산한다. 아래는 로컬에서 컴파일한 OpenSSL 3 검증기의 함수 두 개다. 여기서 `trusted_pub`는 검증기가 따로 보관해 둔 공개키다. 업데이트 파일 안에 같이 들어 온 키를 그냥 여기에 넣어 버리면 서명한 쪽이 진짜 릴리스 권한이 있는 키인지 가릴 근거가 없어진다.

```c
#include <stdint.h>
#include <string.h>
#include <openssl/evp.h>

enum { RECORD_SIZE = 44 };

int make_record(const unsigned char *payload, size_t len,
                unsigned char record[RECORD_SIZE])
{
    if (len > UINT32_MAX)
        return 0;
    memcpy(record, "FWDEMO1", 8);  /* 끝의 NUL도 포함 */
    record[8]  = (unsigned char)(len >> 24);
    record[9]  = (unsigned char)(len >> 16);
    record[10] = (unsigned char)(len >> 8);
    record[11] = (unsigned char)len;
    size_t digest_len = 0;
    return EVP_Q_digest(NULL, "SHA256", NULL, payload, len,
                        record + 12, &digest_len) == 1 && digest_len == 32;
}

int verify_record(EVP_PKEY *trusted_pub, const unsigned char record[RECORD_SIZE],
                  const unsigned char *der_sig, size_t sig_len)
{
    EVP_MD_CTX *ctx = EVP_MD_CTX_new();
    if (ctx == NULL)
        return 0;
    int ok = EVP_DigestVerifyInit(ctx, NULL, EVP_sha256(), NULL, trusted_pub) == 1
          && EVP_DigestVerify(ctx, der_sig, sig_len, record, RECORD_SIZE) == 1;
    EVP_MD_CTX_free(ctx);
    return ok;
}
```

`EVP_DigestVerify()`에는 두 서명 방식 모두 44바이트 원문을 그대로 넣는다. `EVP_DigestVerifyInit()`에서 SHA-256을 지정해 뒀으니까 함수가 알아서 레코드 해시를 계산한다. KMS에서 `DIGEST`를 썼다고 해서 이 함수에까지 32바이트 다이제스트를 밀어 넣으면 검증 쪽에서 해시를 한 번 더 돌리게 된다. 이 예제는 반환값이 `1`일 때만 서명을 통과시킨다. [OpenSSL EVP_DigestVerifyInit](https://docs.openssl.org/3.0/man3/EVP_DigestVerifyInit/)

## 서명을 두 방식으로 만들어 같은 C 코드에 넣은 결과

테스트용 P-256 임시 키는 OpenSSL 3.0.13으로 뽑았다. 아래 명령 세 개는 각각 역할이 다르다. 첫 번째는 원문을 해시해서 서명하고 두 번째는 이미 뽑아 둔 다이제스트에 바로 서명한다. 세 번째는 그 다이제스트를 한 번 더 해시해 버린 경우다. `pkeyutl -sign`은 여기처럼 `-rawin` 없이 돌리면 입력을 계산 끝난 다이제스트로 취급한다. [OpenSSL pkeyutl](https://docs.openssl.org/3.0/man1/openssl-pkeyutl/)

```sh
# 테스트용 키 생성
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out a.pem
openssl pkey -in a.pem -pubout -out a.pub

# 세 가지 서명 입력
openssl dgst -sha256 -sign a.pem -out raw.sig record.bin
openssl pkeyutl -sign -inkey a.pem -pkeyopt digest:sha256 \
  -in record.sha256 -out digest.sig
openssl dgst -sha256 -sign a.pem -out double.sig record.sha256

# 같은 공개키와 원문으로 검증기를 대조할 때
openssl dgst -sha256 -verify a.pub -signature digest.sig record.bin
```

| 서명기와 검증기에 넣은 입력 | C 검증 결과 |
| --- | --- |
| 원문 레코드 서명(`raw.sig`), 원래 본문과 공개키 | 수락 |
| 다이제스트 직접 서명(`digest.sig`), 같은 본문과 공개키 | 수락 |
| `raw.sig` 그대로, 본문 첫 글자만 `h`에서 `H`로 변경 | 거부 |
| `raw.sig` 그대로, 본문 끝의 LF 제거 | 거부 |
| 서명기만 길이를 `0f 00 00 00`으로 기록 | 거부 |
| 레코드 다이제스트를 한 번 더 해시한 서명(`double.sig`) | 거부 |
| `raw.sig` 그대로, 다른 P-256 공개키로 검증 | 거부 |

여기서 두 번째 행을 볼 때 비교할 건 서명 바이트가 아니라 C 검증기의 반환값이다. ECDSA는 같은 키와 메시지로 서명해도 매번 쓰는 일회성 값 때문에 서명 바이트 자체는 달라질 수 있다. 반면 고정해 둔 예제의 `SHA256(M)`은 언제 다시 계산해도 위에서 나온 `cfab8d9c…`와 똑같아야 한다.

이 표는 호스트에서 임시 키와 OpenSSL로 돌려 본 결과다. KMS 호출과 보드 부팅은 시험 범위에서 뺐다. 실제 연동 중에 서명이 거부되면 우선 양쪽에서 `M`의 길이와 해시부터 맞춰 볼 수 있다. 그게 똑같은데도 깨진다면 `MessageType`, 신뢰하는 공개키, JSON에서 꺼낸 DER 서명과 그 길이 순으로 좁혀 나가면 된다.

이 44바이트 안에 들어가는 건 형식 식별자, 본문 길이, 본문 해시뿐이다. 장치가 호환 모델이나 릴리스 버전을 보고 설치 여부를 결정한다면 그 값도 서명할 레코드에 같이 넣고 검증을 마친 뒤 장치 쪽 설치 정책과 대조해야 한다. 이전 슬롯이 새 버전 하한을 통과하는 조건은 [A/B 시험 부팅과 롤백 인덱스 확정 시점](/posts/embedded-system/bsp-build-system/ab-trial-boot-rollback-index/)에서 따로 다뤘다.
