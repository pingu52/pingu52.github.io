---
title: "[Secure Boot] 07. 펌웨어 한 벌에 서명키와 암호화 키가 함께 쓰이는 이유"
published: 2026-11-29
description: "배포 파일의 서명, 본문 암호화, 콘텐츠 키 보호를 왜 따로 떼어 두는지 짚어 봤다. 한 번 암호화한 예제 본문을 두 장치에 넘기고 키를 바꿨을 때 어디가 달라지는지 코드로 확인한다."
image: "./pingu-07.jpg"
tags: [Secure Boot, Firmware, OTA, AES-GCM, Key Management]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

업데이트 파일에 서명을 붙이다 보니 복호화 키를 어디에 둘지도 같이 정해야 했다. 서명용 개인키는 그냥 빌드 쪽에 두면 된다. 근데 본문까지 암호화하면 카메라 쪽에서 그걸 풀 수 있어야 한다. 기기마다 키가 다르면 같은 펌웨어를 대수만큼 매번 새로 암호화해야 하나 싶었다.

막상 해 보면 본문은 한 번만 암호화하면 된다. 카메라 두 대에 같은 파일을 보낸다고 쳐도 장치마다 달라지는 건 작은 키 묶음 하나다.

## 파일 크기보다 먼저 정할 키의 범위

먼저 콘텐츠 암호화 키(DEK)로 본문을 암호화한다. 장치 A와 B에는 각자 다른 키 암호화 키(KEK)가 들어 있다. 배포자는 이 A용 KEK와 B용 KEK로 똑같은 DEK를 각각 감싸는데 이걸 키 래핑이라고 부른다.

![배포자가 암호문 하나를 만들고 같은 콘텐츠 키를 장치 A용과 B용으로 각각 감싸는 과정](./envelope.png)

근데 여기서 짚고 넘어갈 게 있다. 장치별 KEK를 따로 써도 같은 본문을 읽는 두 장치는 결국 똑같은 DEK를 얻는다. 한 장치에서 DEK가 새어 나가면 그 키로 보호한 본문의 기밀성도 영향을 받는다. 거기다 DEK를 알고 있으면 새 인증 태그까지 직접 만들 수 있다. 그래서 배포자는 별도 개인키로 배포 정보에 서명을 붙이고 장치는 미리 신뢰해 둔 공개키로 서명을 맞춰 봐서 누가 보낸 파일인지 가린다.

## 16바이트 본문을 두 장치에서 풀어 보기

Python `cryptography` 패키지로 [AES-GCM](https://cryptography.io/en/latest/hazmat/primitives/aead/)과 [AES Key Wrap](https://cryptography.io/en/latest/hazmat/primitives/keywrap/)을 써서 간단히 돌려 봤다. 키는 실행할 때마다 새로 뽑고 암호화에는 같은 키에서 다시 쓰지 않을 12바이트 nonce를 넣었다.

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

결과를 보면 16바이트 본문에 16바이트 GCM 태그가 붙어 암호문이 32바이트가 됐고 두 장치에 넘길 키 묶음은 각각 40바이트로 나왔다. 참고로 여기서 찍힌 길이에는 nonce와 추가 인증 데이터(AAD), 서명, 헤더는 빠져 있다. 예제에서 쓴 AAD는 같은 모델과 릴리스를 가리키는 공통 값이다. 장치 B에 A의 키 묶음을 넘겨 보니 본문에 닿기도 전에 키를 푸는 단계에서 바로 막혔다.

## 배포자가 서명할 범위

실제 배포 파일을 짤 때는 모델과 보안 버전, 이미지 종류와 길이, 암호문과 nonce, 키 식별자까지 서로 어긋나지 않게 한꺼번에 묶어야 한다. 장치별 키 묶음을 따로 내려주는 구조라면 그게 어느 본문과 어느 수신자 몫인지도 함께 인증한다. 호환성 조건이나 페이로드 다이제스트 항목을 잡을 때는 [RFC 9124의 펌웨어 매니페스트 정보 모델](https://www.rfc-editor.org/rfc/rfc9124.html)을 참고하기 좋다.

위 예제는 키 래핑과 본문 복호화까지만 떼어 놓고 돌려 본 거다. 실제 서명 입력을 어떻게 맞추는지는 [KMS와 C 검증기를 맞춘 글](/posts/embedded-system/protocol-security/firmware-kms-signature-contract/)에 따로 정리해 뒀다.

보안 칩을 붙일 때 내가 눈여겨볼 지점은 `recovered` 변수다. 예제에서는 여기에 평문 DEK가 그대로 담긴다. 제품에서 KEK를 칩 안에 넣어 둬도 래핑을 푼 결과를 Linux로 넘겨주면 DEK는 어차피 프로세스 메모리에 들어온다. 칩이 키 객체를 넘겨주는지 그냥 바이트로 돌려주는지에 따라 복호화를 어디서 돌릴지도 달라지고 처리량 측정 구간도 바뀐다.

---

[이전 글 · 카메라마다 다른 TLS 개인키와 인증서](/posts/embedded-system/protocol-security/secure-boot-device-tls-keys/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · U-Boot FIT에 커널과 DTB를 한 쌍으로 서명하기](/posts/embedded-system/protocol-security/secure-boot-u-boot-fit-configuration/)
