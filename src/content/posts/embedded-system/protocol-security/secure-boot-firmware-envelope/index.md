---
title: "[Secure Boot] 07. 펌웨어 한 벌에 서명키와 암호화 키가 함께 쓰이는 이유"
published: 2026-11-29
description: "배포 파일의 서명, 본문 암호화, 콘텐츠 키 보호를 분리해 본다. 한 번 암호화한 예제 본문을 두 장치에 전달하고 키를 교체했을 때 바뀌는 바이트를 확인한다."
image: "./pingu-07.jpg"
tags: [Secure Boot, Firmware, OTA, AES-GCM, Key Management]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

업데이트 파일에 서명을 붙이는 작업을 하다 보니 복호화 키를 어디에 보관할지도 정해야 했다. 서명용 개인키는 빌드 쪽에 두면 되는데, 본문을 암호화하면 카메라가 그 본문을 풀 수 있어야 한다. 기기마다 키가 다르면 같은 펌웨어를 몇 번 암호화해야 할지도 궁금했다.

카메라 두 대에 같은 파일을 보낸다고 치고, 본문은 한 번만 암호화했다. 장치마다 바꾸는 건 작은 키 묶음 하나다.

## 파일 크기보다 먼저 정할 키의 범위

콘텐츠 암호화 키(DEK)로 본문을 암호화한다. 장치 A와 B에는 각각 별도의 키 암호화 키(KEK)가 있다고 가정한다. 배포자는 A용 KEK로 DEK를 감싸고 B용 KEK로도 같은 DEK를 감싼다. 이 과정을 키 래핑이라고 한다.

![배포자가 암호문 하나를 만들고 같은 콘텐츠 키를 장치 A용과 B용으로 각각 감싸는 과정](./envelope.png)

장치별 KEK를 사용해도 같은 본문을 읽는 두 장치는 같은 DEK를 얻는다. 한 장치에서 DEK가 노출되면 그 키로 보호한 본문의 기밀성이 영향을 받는다. 또 DEK를 가진 쪽은 새 인증 태그를 만들 수 있다. 그래서 배포자는 별도 개인키로 배포 정보에 서명한다. 장치는 미리 신뢰한 공개키로 서명을 확인해 누가 보낸 파일인지 판별한다.

## 16바이트 본문을 두 장치에서 풀어 보기

Python의 `cryptography` 패키지로 [AES-GCM](https://cryptography.io/en/latest/hazmat/primitives/aead/)과 [AES Key Wrap](https://cryptography.io/en/latest/hazmat/primitives/keywrap/)을 사용했다. 키는 실행할 때마다 새로 만든다. 암호화에는 같은 키에서 재사용하지 않을 12바이트 nonce를 쓴다.

```python
from os import urandom
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.keywrap import (
    aes_key_wrap, aes_key_unwrap, InvalidUnwrap,
)

body = b"camera-image-v01"
aad = b"model-C/release-7"
dek, nonce = urandom(32), urandom(12)
ciphertext = AESGCM(dek).encrypt(nonce, body, aad)
kek_a, kek_b = urandom(32), urandom(32)
a = aes_key_wrap(kek_a, dek)
b = aes_key_wrap(kek_b, dek)
assert a != b
for key, wrapped in [(kek_a, a), (kek_b, b)]:
    recovered = aes_key_unwrap(key, wrapped)
    assert AESGCM(recovered).decrypt(nonce, ciphertext, aad) == body
print(len(body), len(ciphertext), len(a), len(b))
try:
    aes_key_unwrap(kek_b, a)
except InvalidUnwrap:
    print("wrong recipient")
else:
    raise AssertionError("unexpected key")
```

```text
16 32 40 40
wrong recipient
```

16바이트 본문에 16바이트 GCM 태그가 붙었다. 두 장치에 전달할 키 묶음은 각각 40바이트다. 출력한 길이에서 nonce와 추가 인증 데이터(AAD), 서명, 헤더는 빠져 있다. 예제의 AAD는 같은 모델과 릴리스를 가리키는 공통 값이다. 장치 B에 A의 키 묶음을 넘긴 경우에는 본문을 읽기 전, 키를 푸는 단계에서 실패했다.

## 배포자가 서명할 범위

실제 배포 파일을 설계할 때는 모델과 보안 버전, 이미지의 종류와 길이, 암호문과 nonce, 키 식별자 사이의 관계를 묶어야 한다. 장치별 키 묶음을 별도 파일로 내려준다면 어느 본문과 어느 수신자를 위한 묶음인지도 인증한다. [RFC 9124의 펌웨어 매니페스트 정보 모델](https://www.rfc-editor.org/rfc/rfc9124.html)은 호환성 조건과 페이로드 다이제스트를 정할 때 참고하기 좋다.

위 코드는 키 래핑과 본문 복호화까지만 시험한다. 서명 입력을 만드는 과정은 [KMS와 C 검증기를 맞춘 글](/posts/embedded-system/protocol-security/firmware-kms-signature-contract/)에서 다뤘다.

보안 칩을 붙일 때 내가 확인할 지점은 `recovered` 변수다. 예제에서는 이 변수에 평문 DEK가 담긴다. 제품에서 KEK를 칩에 보관해도 래핑을 푼 결과를 Linux에 돌려주면 DEK는 프로세스 메모리에 들어온다. 칩이 키 객체를 반환하는지, 바이트를 반환하는지에 따라 복호화를 수행할 곳과 처리량 측정 구간이 달라진다.

---

[이전 글 · 카메라마다 다른 TLS 개인키와 인증서](/posts/embedded-system/protocol-security/secure-boot-device-tls-keys/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · U-Boot FIT에 커널과 DTB를 한 쌍으로 서명하기](/posts/embedded-system/protocol-security/secure-boot-u-boot-fit-configuration/)
