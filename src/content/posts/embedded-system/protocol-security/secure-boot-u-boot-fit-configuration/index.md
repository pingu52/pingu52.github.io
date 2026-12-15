---
title: "[Secure Boot] 08. U-Boot FIT에 커널과 DTB를 한 쌍으로 서명하기"
published: 2026-12-01
description: "mkimage로 FIT configuration에 서명한다. 커널과 DTB의 개별 해시, configuration의 참조, U-Boot 제어용 DTB에 들어간 검증키를 호스트에서 대조한다."
image: "./pingu-08.jpg"
tags: [Secure Boot, U-Boot, FIT, Device Tree, Embedded Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

커널과 DTB를 배포 폴더에 복사한 다음 각각의 해시를 비교했다. 둘 다 빌드 서버에 있던 파일과 같았다. 여기에 같은 커널을 쓰는 보드 A와 B의 DTB가 함께 들어 있다고 하자. 두 DTB가 모두 원본과 일치해도 보드 A에서 B용 DTB를 골라 부팅할 수 있다.

U-Boot FIT에서는 `images`에 개별 파일을 넣고 `configurations`에서 부팅에 쓸 조합을 고른다. [Signed Configurations](https://docs.u-boot.org/en/latest/usage/fit/sign-configs.html)를 읽다가 이 참조가 실제로 서명 범위에 들어가는지 호스트에서 확인해 봤다.

## 커널용 DTB와 U-Boot 제어용 DTB

`board.dtb`와 `other.dtb`는 각각 보드 A, B에서 Linux에 전달할 장치 트리다. `control.dtb`에는 U-Boot가 검증에 쓸 공개키를 넣는다. 제품에서는 이 제어용 DTB를 앞선 부팅 단계가 인증하는 범위에 둬야 한다.

[U-Boot v2025.10](https://github.com/u-boot/u-boot/tree/v2025.10/tools)에서 빌드한 `mkimage`와 `fit_check_sign`을 사용했다. `dtc`, `fdtget`, `fdtput`, OpenSSL도 필요하다. 커널 자리에는 실험용 문자열을 넣었다. 주소는 예제의 메타데이터다.

빈 디렉터리에 다음 내용을 `pair.its`로 저장한다.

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

`-k`에는 서명할 키가 있는 디렉터리를, `-K`에는 검증키를 넣을 제어용 DTB를 넘겼다. `-r`을 지정한 뒤 제어용 DTB의 `required` 값은 `conf`였다. 두 번째 `fdtget`의 출력은 서명 도구가 기록한 노드 목록이다.

```text
/ /configurations/boot /images/linux /images/linux/hash-1 /images/board /images/board/hash-1
```

커널과 DTB의 본문은 각 `hash-1` 값과 대조한다. configuration 서명은 그 해시 노드와 이미지 참조까지 묶는다. `hashed-nodes`를 출력하면 어떤 노드가 포함됐는지 읽을 수 있다. 검증 자체는 U-Boot 도구로 실행했다.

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

두 파일에서 읽은 커널 해시는 같았다. `other`는 원본 FIT에 들어 있었지만 `boot`가 선택한 서명 대상 목록에서는 빠져 있었다. 원래 FIT에서는 `Signature check OK`가 나왔고 DTB 참조를 `board`에서 `other`로 바꾸자 `Signature check bad`로 끝났다. 실제 부팅용 이미지에는 보드마다 허용하는 configuration을 고르는 정책도 필요하다. 유효하게 서명한 조합이 여러 개면 부트로더가 이 보드에 맞는 조합을 고른다.

[U-Boot의 FIT 서명 문서](https://docs.u-boot.org/en/v2025.10/usage/fit/signature.html)와 함께 보드에 적용한 버전의 설정을 확인한다. 이 실험의 `control.dtb`는 호스트 파일이다. 제품에서는 부트로더에 최종 반영한 공개키와 검증 필수 설정, 모든 부팅 경로의 실패 처리를 보드에서 확인해야 한다.

---

[이전 글 · 펌웨어 한 벌에 서명키와 암호화 키가 함께 쓰이는 이유](/posts/embedded-system/protocol-security/secure-boot-firmware-envelope/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · SquashFS의 한 블록을 바꿔 본 dm-verity 실험](/posts/embedded-system/protocol-security/secure-boot-dm-verity-squashfs/)
