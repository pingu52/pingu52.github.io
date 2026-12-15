---
title: "[Secure Boot] 09. SquashFS의 한 블록을 바꿔 본 dm-verity 실험"
published: 2026-12-03
description: "작은 SquashFS와 해시 트리를 만든 뒤 한 바이트를 바꾸고 veritysetup으로 검증한다. 부팅 때 root hash를 건네는 경로와 읽기 오류가 드러나는 시점도 살펴본다."
image: "./pingu-09.jpg"
tags: [Secure Boot, Linux, dm-verity, SquashFS, Rootfs]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

커널을 검증하고 부팅을 넘겼다. 그다음에 웹 서버와 카메라 앱을 어디서 읽어 오는지 부팅 구성을 다시 봤다. 커널과 DTB는 FIT 안에 있는데 앱은 별도 파티션의 SquashFS에 들어 있었다.

SquashFS를 올린 뒤에는 그 안의 파일에 쓰기를 시도하면 읽기 전용이라는 오류가 난다. 내가 확인하고 싶은 상황은 그보다 앞선다. 부팅 전에 저장장치에 쓴 이미지가 달라졌을 때, 커널이 그 안의 블록을 읽으면서 알아챌 수 있는지다.

## 같은 이미지로 데이터와 해시 트리 만들기

dm-verity는 블록 데이터를 해시 트리와 대조한다. 아래쪽에는 데이터 블록의 해시가 있고 위로 올라가면서 해시 여러 개를 담은 블록을 다시 해시한다. 맨 위에서 얻은 root hash를 신뢰할 수 있는 경로로 커널에 전달한다.

[squashfs-tools로 압축 방식을 비교했던 글](/posts/embedded-system/bsp-build-system/squashfs-compression-benchmark/)에서는 읽기 비용을 봤다. 이번에는 4 KiB 경계에 맞춘 작은 파일 하나를 만들었다. `veritysetup 2.7.0`과 `mksquashfs`가 있는 환경에서 일반 파일로 실행했다. 루프 장치나 관리자 권한은 필요 없다.

```bash
set -euo pipefail
export LC_ALL=C
mkdir root
dd if=/dev/urandom of=root/sample.bin bs=4096 count=64 status=none
mksquashfs root root.sqfs -noappend -quiet -no-progress
test $(( $(stat -c %s root.sqfs) % 4096 )) -eq 0
veritysetup format root.sqfs tree.bin \
    --data-block-size=4096 --hash-block-size=4096 > format.txt
root_hash=$(awk '/^Root hash:/ {print $3}' format.txt)
test -n "$root_hash"
veritysetup verify root.sqfs tree.bin "$root_hash"
echo 'original OK'
```

`root_hash`는 매번 달라진다. 입력 데이터와 `format`이 만드는 salt가 달라지기 때문이다. 명령을 재현할 때는 자기 실행에서 얻은 값을 끝까지 유지한다.

## 4,097번째 바이트를 뒤집었다

원본 복사본에서 오프셋 4096의 한 바이트를 읽고 최하위 비트만 바꿨다. 값을 0으로 덮는 방식은 원래 값이 0이면 실험 전후가 같아진다.

```bash
cp root.sqfs changed.sqfs
python3 - <<'PY'
with open("changed.sqfs", "r+b") as f:
    f.seek(4096)
    x = f.read(1)[0]
    f.seek(4096)
    f.write(bytes([x ^ 1]))
PY
if veritysetup verify changed.sqfs tree.bin "$root_hash"; then
    exit 1
else
    echo 'changed rejected'
fi
```

```text
original OK
Verification failed at position 4096.
Verification of data area failed.
changed rejected
```

오프셋 0에서 시작하는 첫 블록은 그대로다. 두 번째 블록이 달라지자 같은 해시 트리로 검증하는 데 실패했다. 이 결과는 호스트에서 `veritysetup verify`로 데이터를 검사한 기록이다.

## 부팅 시험에서 놓치기 쉬운 시점

[커널의 dm-verity 문서](https://docs.kernel.org/admin-guide/device-mapper/verity.html)에 따르면 매핑을 만든 뒤에는 블록을 읽을 때 검증한다. 부팅 직후 쓰지 않는 화면이나 언어 파일 쪽에 오류가 있으면 해당 메뉴를 열 때에야 읽기 오류가 드러날 수 있다. 전원을 켜고 로그인 화면을 한 번 본 기록과 배포 전 이미지 전체를 검사한 기록은 쓰임이 다르다.

여기까지 해 보면 `format.txt`를 두는 위치가 중요해진다. 실험에서는 같은 디렉터리에서 root hash를 읽었다. 제품에서 데이터를 바꿀 수 있는 주체가 root hash까지 정할 수 있다면 새 데이터로 트리를 다시 만들어도 검사가 통과한다. 예를 들어 서명을 검증한 initramfs 안에 대상 슬롯의 root hash와 매핑 정보를 넣는다. 초기화 코드는 그 값으로 매핑을 만든 뒤 그 장치에 rootfs를 마운트한다. 커널 명령행에서 값을 읽는 설계라면 부트로더가 최종 조립하는 인자까지 신뢰 경로를 추적한다.

카메라 설정과 녹화 데이터는 계속 바뀐다. 이런 파일을 별도 쓰기 영역에 둔 뒤 서비스가 어느 경로에서 설정과 실행 파일을 여는지도 확인한다. SquashFS 위에 겹쳐 마운트한 디렉터리는 실제 읽기 대상이 바뀔 수 있다.

---

[이전 글 · U-Boot FIT에 커널과 DTB를 한 쌍으로 서명하기](/posts/embedded-system/protocol-security/secure-boot-u-boot-fit-configuration/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 개발 보드에서 통과한 펌웨어를 출하 보드에 올릴 때](/posts/embedded-system/protocol-security/secure-boot-dev-production-keys/)
