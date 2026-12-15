---
title: "[Secure Boot] 02. TF-A의 BL2가 FIP에서 읽는 것들"
published: 2026-11-19
description: "fiptool로 BL31, BL32, BL33 자리에 작은 파일을 넣어 FIP를 만든다. 목차의 오프셋을 따라가며 이미지 위치와 인증서가 맡는 일을 구분한다."
image: "./pingu-02.jpg"
tags: [Secure Boot, TF-A, FIP, Bootloader, OP-TEE]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

커널을 교체할 때는 `Image`와 DTB를 챙겼다. 부팅 구성에 OP-TEE를 넣고 나니 전달받은 파일 목록에 `fip.bin`이 생겼다. 부트 로그에는 BL31, BL32, BL33이 따로 나오는데 복사하는 파일은 하나였다. 그 안에서 내가 다시 빌드한 OP-TEE를 찾는 일부터 시작했다.

## BL 번호를 파일명과 맞추기

Arm의 Trusted Firmware-A(TF-A)에서 FIP는 Firmware Image Package의 약자다. 아래는 AArch64에서 BL32로 OP-TEE를, BL33으로 U-Boot를 쓰는 예다. 보드가 선택한 부트로더와 펌웨어 구성에 따라 항목은 달라진다.

| fiptool 인자 | TF-A 이름 | 이 구성에서 맡는 일 |
| --- | --- | --- |
| `--soc-fw` | BL31 | EL3에서 실행할 런타임 펌웨어 |
| `--tos-fw` | BL32 | Secure World에서 실행할 OP-TEE |
| `--nt-fw` | BL33 | 일반 운영체제의 부팅을 이어 갈 U-Boot |

BL2는 필요한 이미지를 메모리에 싣는다. BL31은 실행을 넘겨받은 뒤에도 EL3에 남아서 런타임 서비스를 처리한다. 이 구성에서 Linux 커널을 읽는 주체는 U-Boot다. BL33이 커널이라고 적어 두면 커널만 교체하는 작업에도 FIP를 새로 만들어야 한다는 오해가 생긴다. [TF-A 부팅 설계](https://tf-a.docs.trustedfirmware.org/en/latest/design/firmware-design.html)

## 네 바이트씩 넣어 만든 FIP

[TF-A v2.12.0 소스](https://github.com/ARM-software/arm-trusted-firmware/tree/v2.12.0/tools/fiptool)에서 `make -C tools/fiptool`로 호스트 도구를 빌드했다. 실행 파일이 있는 디렉터리를 `PATH`에 추가하고 빈 디렉터리에서 다음 명령을 실행했다. 각 파일에 번호를 써 두면 바이너리 안에서 위치를 확인하기 편하다.

```bash
set -euo pipefail
for n in 31 32 33; do
    printf 'BL%s' "$n" > "bl$n.bin"
done
fiptool create --soc-fw bl31.bin --tos-fw bl32.bin \
    --nt-fw bl33.bin sample.fip
fiptool info sample.fip
tail -c 12 sample.fip
echo
fiptool unpack --tos-fw extracted.bin sample.fip
cmp bl32.bin extracted.bin
```

```text
EL3 Runtime Firmware BL31: offset=0xB0, size=0x4, cmdline="--soc-fw"
Secure Payload BL32 (Trusted OS): offset=0xB4, size=0x4, cmdline="--tos-fw"
Non-Trusted Firmware BL33: offset=0xB8, size=0x4, cmdline="--nt-fw"
BL31BL32BL33
```

기본 정렬로 만든 이 예제에서 첫 데이터의 위치는 `0xB0`, 십진수로 176이다. [FIP 헤더 구조](https://github.com/ARM-software/arm-trusted-firmware/blob/v2.12.0/include/tools_share/firmware_image_package.h)를 보면 목차 앞에 16바이트 헤더가 있고 항목 하나가 40바이트다. 이미지 세 개에 목차의 끝을 알리는 항목 하나까지 합치면 `16 + 4 × 40 = 176`이 나온다.

![헤더와 네 개의 목차 항목 뒤 0xB0에서 시작하는 예제 FIP의 데이터 배치](./fip-layout.png)

목차는 UUID로 각 이미지를 식별한다. 입력 파일의 이름을 `bl32.bin`에서 `tee.bin`으로 바꿔도 `--tos-fw`로 지정하면 같은 종류의 항목이 된다. OP-TEE 헤더와 본문을 분리하는 구성이라면 `--tos-fw-extra1`, `--tos-fw-extra2`도 확인한다.

## 패키지를 열었을 때 남는 질문

`fiptool info`는 네 글자짜리 파일도 Secure Payload로 표시했다. 목차에 어느 종류로 넣었는지 읽은 결과다. 이 출력에서 OP-TEE의 실행 여부나 인증 결과까지 알 수는 없다.

TF-A의 [TBBR 인증 체인](https://tf-a.docs.trustedfirmware.org/en/latest/design/trusted-board-boot.html)에서는 키 인증서가 다음 검증에 쓸 공개키를 연결한다. 콘텐츠 인증서는 이미지 해시를 담는다. BL2가 BL32를 읽을 때는 신뢰하는 키로 이어지는 인증서를 검증하고 메모리에 올린 이미지의 해시도 인증서의 값과 대조한다. 예제의 FIP에는 인증서가 한 장도 없다.

실제 빌드에서 OP-TEE를 교체한 뒤에는 배포할 FIP에서 목표 항목을 다시 꺼낸다. 빈 폴더에 `fiptool unpack --tos-fw extracted.bin sample.fip`로 꺼낸 파일은 이 예제의 `bl32.bin`과 일치한다. 압축이나 암호화 단계를 두는 빌드라면 그 처리를 마치고 패키지에 넣은 파일과 비교한다. 원본 ELF부터 비교하면 헤더가 바뀐 이유부터 찾게 된다.

인수인계 문서에는 FIP의 파일명 옆에 한 줄 더 적혀 있으면 좋겠다. BL32를 바꾸면 어느 작업이 FIP를 다시 만드는지, 최종 이미지 조립 단계에서 그 파일을 어디에서 가져오는지 말이다.

---

[이전 글 · Boot ROM이 처음 믿는 공개키](/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · Linux에서 OP-TEE로 넘어가는 호출 한 번](/posts/embedded-system/protocol-security/secure-boot-trustzone-optee-call/)
