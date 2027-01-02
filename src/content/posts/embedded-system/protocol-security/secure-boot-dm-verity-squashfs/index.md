---
title: "[Secure Boot] 09. SquashFS의 한 블록을 바꿔 본 dm-verity 실험"
published: 2026-12-03
description: "작은 SquashFS와 해시 트리를 만들고 한 바이트만 뒤집어 veritysetup 검증이 깨지는 걸 확인했다. 부팅 때 root hash를 넘기는 경로와 읽기 오류가 뒤늦게 드러나는 시점도 같이 짚었다."
image: "./pingu-09.jpg"
tags: [Secure Boot, Linux, dm-verity, SquashFS, Rootfs]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

커널을 검증하고 부팅을 넘겼다. 그러고 나서 웹 서버와 카메라 앱을 어디서 읽어 오는지 부팅 구성을 다시 들여다봤다. 커널과 DTB는 FIT 안에 묶여 있는데 정작 앱은 별도 파티션의 SquashFS에 들어 있었다.

SquashFS는 올려 두고 나면 어차피 읽기 전용이라 안쪽 파일에 쓰려고 해도 바로 오류가 난다. 근데 막상 걸리는 건 그 앞 단계다. 아예 부팅하기 전에 저장장치에 써 둔 이미지가 바뀌어 있으면 커널이 블록을 읽다가 그걸 잡아낼 수 있을까?

## 같은 이미지로 데이터와 해시 트리 만들기

dm-verity는 블록 데이터를 해시 트리와 대조해 검증한다. 맨 아래에 데이터 블록 해시가 놓이고 위로 올라가면서 해시 여러 개를 묶은 블록을 다시 해시한다. 그렇게 꼭대기에서 나온 root hash 하나를 믿을 수 있는 경로로 커널에 넘긴다.

전에 [squashfs-tools로 압축 방식을 비교했던 글](/posts/embedded-system/bsp-build-system/squashfs-compression-benchmark/)에서는 읽기 비용을 주로 봤는데 이번엔 4 KiB 경계에 맞춘 작은 파일 하나로 SquashFS 이미지를 직접 만들어 봤다. `veritysetup 2.7.0`과 `mksquashfs`만 있으면 루프 장치나 관리자 권한 없이도 일반 파일로 바로 돌려 볼 수 있다.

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

돌릴 때마다 입력 데이터도 다르고 `format`이 뽑아내는 salt도 새로 생기니 `root_hash` 값은 매번 바뀐다. 명령을 직접 재현할 때는 자기 실행에서 나온 값을 그대로 끝까지 쓰면 된다.

## 4,097번째 바이트를 뒤집었다

원본 복사본에서 오프셋 4096의 한 바이트를 읽어 최하위 비트만 뒤집었다. 그냥 0으로 덮어쓰는 방식은 원래 값이 0이었으면 실험 전후가 똑같아져 버린다.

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

오프셋 0에서 시작하는 첫 블록은 그대로인데 두 번째 블록이 달라지자 같은 해시 트리 검증이 바로 깨졌다. 참고로 이 기록은 호스트에서 `veritysetup verify`로 데이터를 직접 검사해 본 결과다.

## 부팅 시험에서 놓치기 쉬운 시점

[커널의 dm-verity 문서](https://docs.kernel.org/admin-guide/device-mapper/verity.html)를 보면 매핑을 만든 뒤에는 블록을 실제로 읽을 때 검증이 돌아간다. 그래서 부팅 직후에는 안 쓰는 화면이나 언어 파일 쪽이 깨져 있어도 그 메뉴를 열 때에야 읽기 오류가 드러날 수 있다. 전원 켜고 로그인 화면을 한 번 띄워 본 기록과 배포 전에 이미지 전체를 훑어 둔 기록은 쓰임이 다르다.

여기까지 돌려 보고 나니 `format.txt`를 어디에 두느냐가 걸린다. 실험에서는 그냥 같은 디렉터리에서 root hash를 읽어 썼다. 근데 제품에서 데이터를 바꿀 수 있는 주체가 root hash까지 마음대로 정할 수 있으면 어떨까? 새 데이터로 트리를 다시 만들어 얹어도 검사는 멀쩡히 통과해 버린다. 그래서 보통 서명 검증을 마친 initramfs 안에 대상 슬롯의 root hash와 매핑 정보를 넣어 둔다. 초기화 코드가 그 값으로 매핑을 만들고 그 장치에 rootfs를 마운트하는 식이다. 커널 명령행에서 값을 읽어 오는 설계라면 부트로더가 최종 조립하는 인자까지 신뢰 경로를 따라가며 확인한다.

카메라 설정과 녹화 데이터는 계속 바뀌니 별도 쓰기 영역에 따로 둔다. 여기서 서비스가 실제로 어느 경로에서 설정과 실행 파일을 여는지도 같이 확인해 둔다. SquashFS 위에 겹쳐 마운트한 디렉터리가 있으면 실제 읽기 대상이 달라질 수 있다.

---

[이전 글 · U-Boot FIT에 커널과 DTB를 한 쌍으로 서명하기](/posts/embedded-system/protocol-security/secure-boot-u-boot-fit-configuration/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 개발 보드에서 통과한 펌웨어를 출하 보드에 올릴 때](/posts/embedded-system/protocol-security/secure-boot-dev-production-keys/)
