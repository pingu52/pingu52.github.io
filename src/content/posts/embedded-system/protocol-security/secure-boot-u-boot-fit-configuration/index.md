---
title: "[Secure Boot] 08. U-Boot FIT에 커널과 DTB를 한 쌍으로 서명하기"
published: 2026-12-01
description: "mkimage로 FIT configuration에 서명하고 커널과 DTB의 개별 해시, configuration 참조, U-Boot 제어용 DTB에 들어간 검증키를 호스트에서 직접 대조해 봤다."
image: "./pingu-08.jpg"
tags: [Secure Boot, U-Boot, FIT, Device Tree, Embedded Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

배포 폴더에 커널과 DTB를 복사한 뒤 각각 해시를 대조했다. 둘 다 빌드 서버에 있던 원본과 같았다. 근데 같은 커널을 쓰는 보드 A와 B의 DTB가 같이 들어 있으면 어떨까? 두 DTB 모두 원본과 일치해도 보드 A에서 B용 DTB를 골라 부팅할 수 있다.

U-Boot FIT에서는 `images`에 개별 파일을 넣어 두고 `configurations`에서 부팅에 쓸 조합을 고른다. [Signed Configurations](https://docs.u-boot.org/en/latest/usage/fit/sign-configs.html) 문서를 읽다가 이 참조가 실제로 서명 범위에 들어가는지 호스트에서 직접 확인해 봤다.

## 커널용 DTB와 U-Boot 제어용 DTB

여기서 쓰는 DTB는 용도가 갈린다. `board.dtb`와 `other.dtb`는 각각 보드 A, B에서 Linux에 넘길 장치 트리고 `control.dtb`에는 U-Boot가 검증에 쓸 공개키를 넣는다. 실제 제품이라면 이 제어용 DTB를 앞선 부팅 단계의 인증 범위에 둬야 한다.

도구는 [U-Boot v2025.10](https://github.com/u-boot/u-boot/tree/v2025.10/tools)에서 빌드한 `mkimage`와 `fit_check_sign`을 썼다. 여기에 `dtc`, `fdtget`, `fdtput`, OpenSSL도 필요하다. 커널 자리에는 실험용 문자열을 넣었고 주소는 예제용 메타데이터다.

우선 빈 디렉터리에 `pair.its`를 만들어 둔다.

```text
/dts-v1/;
/ {
    description = "Demo boot pair";
    #address-cells = <1>;
    images {
        linux {
            description = "Kernel sample";
            data = /incbin/("kernel.bin");
            type = "kernel";
            arch = "arm64";
            os = "linux";
            compression = "none";
            load = <0x40000000>;
            entry = <0x40000000>;
            hash-1 { algo = "sha256"; };
        };
        board {
            description = "Board DTB";
            data = /incbin/("board.dtb");
            type = "flat_dt";
            arch = "arm64";
            compression = "none";
            hash-1 { algo = "sha256"; };
        };
        other {
            description = "Second DTB";
            data = /incbin/("other.dtb");
            type = "flat_dt";
            arch = "arm64";
            compression = "none";
            hash-1 { algo = "sha256"; };
        };
    };
    configurations {
        default = "boot";
        boot {
            description = "Linux with board";
            kernel = "linux";
            fdt = "board";
            signature-1 {
                algo = "sha256,rsa2048";
                key-name-hint = "lab";
                sign-images = "kernel", "fdt";
            };
        };
    };
};
```

## 공개키가 들어간 위치 확인

```bash
set -euo pipefail
umask 077
mkdir keys
printf 'kernel sample' > kernel.bin
printf '/dts-v1/; / { model = "board A"; };' |
    dtc -I dts -O dtb -o board.dtb
printf '/dts-v1/; / { model = "board B"; };' |
    dtc -I dts -O dtb -o other.dtb
printf '/dts-v1/; / { };' |
    dtc -I dts -O dtb -p 4096 -o control.dtb
openssl req -new -x509 -newkey rsa:2048 -nodes -subj /CN=lab \
    -keyout keys/lab.key -out keys/lab.crt 2>keygen.log
mkimage -f pair.its -k keys -K control.dtb -r boot.itb > mkimage.log
fdtget -t s control.dtb /signature/key-lab required
fdtget -t s boot.itb /configurations/boot/signature-1 hashed-nodes
fit_check_sign -f boot.itb -k control.dtb -c boot
```

`-k`로 서명키가 있는 디렉터리를 넘기고 `-K`로 검증키를 넣을 제어용 DTB를 지정했다. 여기에 `-r` 옵션까지 주니 제어용 DTB 안의 `required` 값이 `conf`로 찍혔다. 이어서 두 번째 `fdtget`을 돌려 보면 서명 도구가 기록한 노드 목록이 그대로 나온다.

```text
/ /configurations/boot /images/linux /images/linux/hash-1 /images/board /images/board/hash-1
```

커널과 DTB 본문은 각각의 `hash-1` 값으로 대조하고 configuration 서명이 그 해시 노드와 이미지 참조까지 한꺼번에 묶는다. `hashed-nodes`를 출력해 보면 어느 노드가 서명 대상에 들어갔는지 바로 읽힌다. 검증 자체는 U-Boot 도구로 돌렸다.

## 참조 한 곳을 바꾼 뒤

```bash
cp boot.itb changed.itb
fdtput -t s changed.itb /configurations/boot fdt other
for file in boot.itb changed.itb; do
    fdtget -t x "$file" /images/linux/hash-1 value
done
if fit_check_sign -f changed.itb -k control.dtb -c boot; then
    echo 'unexpected acceptance'
    exit 1
fi
```

두 파일에서 뽑아 본 커널 해시는 똑같았다. `other` 역시 원본 FIT 안에 들어 있던 이미지였지만 `boot`가 묶어 둔 서명 대상 목록에는 빠져 있었다. 결과도 바로 갈렸다. 원래 FIT에서는 `Signature check OK`가 떴는데 DTB 참조만 `board`에서 `other`로 바꾸니 `Signature check bad`로 떨어졌다. 다만 실제 부팅 이미지에는 보드마다 허용할 configuration을 고르는 정책도 따로 필요하다. 유효하게 서명한 조합이 여러 개면 그중에서 부트로더가 이 보드에 맞는 조합을 고른다.

[U-Boot의 FIT 서명 문서](https://docs.u-boot.org/en/v2025.10/usage/fit/signature.html)를 보면서 보드에 적용한 버전의 설정도 같이 확인한다. 이 실험의 `control.dtb`는 호스트에 만든 파일이다. 실제 제품에서는 부트로더에 최종 반영한 공개키와 검증 필수 설정, 모든 부팅 경로의 실패 처리까지 보드에서 직접 확인해야 한다.

---

[이전 글 · 펌웨어 한 벌에 서명키와 암호화 키가 함께 쓰이는 이유](/posts/embedded-system/protocol-security/secure-boot-firmware-envelope/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · SquashFS의 한 블록을 바꿔 본 dm-verity 실험](/posts/embedded-system/protocol-security/secure-boot-dm-verity-squashfs/)
