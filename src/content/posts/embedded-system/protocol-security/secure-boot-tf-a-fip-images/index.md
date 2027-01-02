---
title: "[Secure Boot] 02. TF-A의 BL2가 FIP에서 읽는 것들"
published: 2026-11-19
description: "fiptool로 BL31, BL32, BL33 자리에 작은 파일을 직접 넣어 FIP를 만들어 봤다. 목차 오프셋을 따라가면서 각 이미지 위치와 인증서가 맡는 역할까지 나눠서 정리했다."
image: "./pingu-02.jpg"
tags: [Secure Boot, TF-A, FIP, Bootloader, OP-TEE]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

전엔 커널 바꿀 때 `Image`와 DTB만 챙기면 됐다. 근데 부팅 구성에 OP-TEE가 들어가고 나니 넘겨받은 파일 목록에 `fip.bin`이 하나 더 생겼다. 부트 로그에는 BL31, BL32, BL33이 따로 찍히는데 막상 복사하는 파일은 `fip.bin` 하나뿐이었다. 우선 그 안에서 내가 다시 빌드한 OP-TEE가 어디 들어 있는지부터 찾아봤다.

## BL 번호를 파일명과 맞추기

Arm의 Trusted Firmware-A(TF-A)에서 쓰는 FIP는 Firmware Image Package의 줄임말이다. AArch64 환경에서 BL32로 OP-TEE, BL33으로 U-Boot를 쓰는 구성이라면 각 항목이 이렇게 맞물린다. 물론 보드에서 어떤 부트로더와 펌웨어 구성을 쓰느냐에 따라 들어가는 항목은 달라진다.

| fiptool 인자 | TF-A 이름 | 이 구성에서 맡는 일 |
| --- | --- | --- |
| `--soc-fw` | BL31 | EL3에서 실행할 런타임 펌웨어 |
| `--tos-fw` | BL32 | Secure World에서 실행할 OP-TEE |
| `--nt-fw` | BL33 | 일반 운영체제의 부팅을 이어 갈 U-Boot |

BL2가 필요한 이미지를 메모리에 올리고 나면 BL31은 실행을 넘겨받은 뒤에도 EL3에 그대로 남아서 런타임 서비스를 처리한다. 이 구성에선 U-Boot가 Linux 커널을 읽어 들인다. 만약 BL33을 커널이라고 잘못 적어 두면 커널만 바꿀 때도 FIP를 매번 새로 만들어야 한다는 오해가 생긴다. 전체 부팅 흐름은 [TF-A 부팅 설계](https://tf-a.docs.trustedfirmware.org/en/latest/design/firmware-design.html) 문서에서 확인할 수 있다.

## 네 바이트씩 넣어 만든 FIP

[TF-A v2.12.0 소스](https://github.com/ARM-software/arm-trusted-firmware/tree/v2.12.0/tools/fiptool)에서 `make -C tools/fiptool`로 호스트 도구부터 빌드했다. 실행 파일이 들어 있는 디렉터리를 `PATH`에 넣고 빈 디렉터리에서 바로 테스트해 봤다. 파일 내용에 아예 자기 번호를 적어 두면 나중에 바이너리 안에서 위치를 찾아보기 편하다.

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

기본 정렬로 만든 이 예제에선 첫 데이터가 `0xB0`, 십진수로 176바이트 지점에서 시작한다. 왜 하필 176일까? [FIP 헤더 구조](https://github.com/ARM-software/arm-trusted-firmware/blob/v2.12.0/include/tools_share/firmware_image_package.h)를 열어 보면 목차 앞에 16바이트짜리 헤더가 붙고 목차 항목 하나당 40바이트를 차지한다. 이미지 세 개에 목차 끝을 표시하는 항목 하나까지 더하면 딱 `16 + 4 × 40 = 176`이 나온다.

![헤더와 네 개의 목차 항목 뒤 0xB0에서 시작하는 예제 FIP의 데이터 배치](./fip-layout.png)

목차는 각 이미지를 UUID로 구분한다. 입력 파일 이름을 `bl32.bin`에서 `tee.bin`으로 바꿔도 `--tos-fw` 옵션으로 넘기면 똑같은 종류의 항목으로 들어간다. OP-TEE 헤더와 본문을 나눠 쓰는 구성이라면 `--tos-fw-extra1`, `--tos-fw-extra2`도 같이 확인한다.

## 패키지를 열었을 때 남는 질문

근데 가만 보면 `fiptool info`는 고작 네 글자짜리 파일도 버젓이 Secure Payload로 찍어 준다. 목차에 어느 종류로 들어갔는지만 그대로 읽어서 보여 주는 셈이다. 이 출력만 봐서는 OP-TEE가 제대로 실행될지, 인증 결과는 어떨지까지 알 수 없다.

TF-A의 [TBBR 인증 체인](https://tf-a.docs.trustedfirmware.org/en/latest/design/trusted-board-boot.html)에선 키 인증서가 다음 검증에 쓸 공개키를 이어 주고 콘텐츠 인증서가 이미지 해시를 담고 있다. BL2가 BL32를 읽을 때도 믿을 수 있는 키로 이어지는 인증서를 먼저 검증하고 메모리에 올린 이미지 해시를 인증서 값과 맞춘다. 아까 만든 예제 FIP에는 이런 인증서가 한 장도 안 들어 있다.

실제 빌드에서 OP-TEE를 바꾼 뒤에는 배포할 FIP에서 해당 항목을 직접 다시 꺼내 본다. 빈 폴더에서 `fiptool unpack --tos-fw extracted.bin sample.fip`로 꺼낸 파일은 이 예제의 `bl32.bin`과 똑같다. 중간에 압축이나 암호화 단계가 들어가는 빌드라면 그 처리를 마치고 패키지에 넣은 파일과 비교한다. 원본 ELF부터 바로 비교하면 헤더가 왜 달라졌는지부터 쫓게 된다.

인수인계 문서의 FIP 파일명 옆에 한 줄만 더 적혀 있으면 좋겠다. BL32를 바꾸면 어느 작업이 FIP를 다시 만드는지, 최종 이미지 조립 단계에선 그 파일을 어디서 가져오는지 딱 그 두 가지다.

---

[이전 글 · Boot ROM이 처음 믿는 공개키](/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · Linux에서 OP-TEE로 넘어가는 호출 한 번](/posts/embedded-system/protocol-security/secure-boot-trustzone-optee-call/)
