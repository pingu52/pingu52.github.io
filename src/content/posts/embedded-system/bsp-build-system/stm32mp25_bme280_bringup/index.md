---
title: "[STM32MP25] BME280 Bring-up: DTS 패치 + Yocto 커널 모듈 추가"
published: 2026-01-08
image: ./images/09_linux_kernel_config.png
description: "STM32MP257F-DK(STM32MP25-DISCO) 보드에 BME280을 붙이는 전 과정이다. Device Tree 패치부터 Yocto(OpenSTLinux) bmp280 커널 모듈 빌드, SD 카드 플래시, 부팅 후 IIO(sysfs) 값 확인까지 다뤘다."
tags: [Linux, Yocto, OpenEmbedded, OpenSTLinux, STM32MP25, DeviceTree, I2C, BME280]
category: "BSP & Build"
draft: false
---

STM32MP257F-DK(빌드 머신 `stm32mp25-disco`)에 BME280 센서(I2C0, 주소 `0x76`)를 붙여서 실제 센서 값까지 읽어 내는 전체 흐름을 정리했다.

- Device Tree(DTS)에 노드 추가
- Yocto에서 커널 드라이버(bmp280)를 모듈로 켜기
- 이미지 빌드 → SD 카드 플래시 → 부팅
- IIO(`/sys/bus/iio`)에서 온도·기압·습도 값 읽기

그대로 따라 치면 보드에서 바로 값이 찍히게 순서를 맞췄다.

---

## 구성 개요

- **커널 소스에 직접 손대지 않기**: `meta-myboard` 레이어에서 `bbappend + patch`로 관리한다.
- **드라이버는 모듈로**: `bmp280_i2c.ko`를 `modprobe`로 올린다.
- **런타임 검증은 IIO sysfs**: `in_temp_input`, `in_pressure_input`, `in_humidityrelative_input` 값을 직접 읽는다.

---

## 전제 조건

- ST Distribution-Package(OpenSTLinux) 기준이다.
- 일단 빌드 환경은 이렇게 잡혀 있다고 보고 진행한다.

```bash
# 예시
DISTRO=openstlinux-weston
MACHINE=stm32mp25-disco
source layers/meta-st/scripts/envsetup.sh
```

- 커스텀 레이어(예: `~/work/stm32mp257/stm32mp257f-bsp-lab/yocto/meta-myboard`)가 이미 있고 `bblayers.conf`에도 들어가 있어야 한다.

```bash
bitbake-layers show-layers | grep -E "meta-myboard|meta-st" || true
```

---

## 1. meta-myboard 레이어 준비

### 1.1 파일 배치 위치

레이어에 넣을 파일은 딱 세 개다.

- `linux-stm32mp_%.bbappend`
- `0001-...bme280...patch` (DTS 수정 패치)
- `bmp280.cfg` (커널 config fragment)

![meta-myboard 레이어 구조](./images/01_meta_myboard_tree.png)

> 여기서는 `openstlinux-weston` 환경에만 먹도록 `linux-stm32mp/openstlinux-weston/` 아래에 파일을 뒀다.

---

## 2. Device Tree 수정 패치 만들기

커널이 BME280을 알아서 잡게 하려면 보드 DTS에 I2C 디바이스 노드를 넣어 줘야 한다.  
Yocto devshell은 따로 띄우지 않고 현재 빌드 환경(Distribution-Package) 안에서 커널 소스 트리 경로를 바로 찾아낸 뒤 변경분을 패치 파일(0001-*.patch)로 뽑아 `meta-myboard`에 넣는 식으로 간다.

### 2.1 커널 소스 트리 경로를 확정(S 변수)

Yocto에서 커널 소스 디렉토리는 레시피 변수 `S`를 찍어 보면 바로 나온다.

```bash
# (이미 envsetup.sh로 Yocto bash 환경을 올린 상태에서)
KSRC=$(bitbake -e virtual/kernel | sed -n 's/^S="\([^"]*\)".*/\1/p')
echo "KSRC=$KSRC"
ls -la "$KSRC"
```

만약 `$KSRC`가 비어 있거나 디렉토리가 아직 안 만들어져 있으면 소스부터 당겨 와야 한다.

```bash
bitbake -c fetch  virtual/kernel
bitbake -c unpack virtual/kernel
bitbake -c patch  virtual/kernel
```

### 2.2 DTS 원본 백업

패치 만들 때 /tmp 같은 바깥 경로로 diff를 뜨면 patch 헤더에 `/tmp/...` 경로가 박혀 버린다. 그러면 `do_patch` 단계에서 파일을 못 찾는 문제가 꽤 자주 터진다.  
그래서 원본 백업도 아예 커널 트리 안쪽에 둔다.

```bash
cd "$KSRC"
DTS=arch/arm64/boot/dts/st/stm32mp257f-dk.dts

# 원본 백업(같은 디렉토리 안에 둠)
cp -v "$DTS" "${DTS}.orig"
```

### 2.3 DTS에 BME280 노드 추가

I2C 디바이스 노드 이름은 보통 `<device>@<addr>` 꼴로 쓴다.  
주소가 0x76이면 `bme280@76`처럼 적는 식인데 이 노드 이름은 그냥 사람 보기 좋으라고 붙이는 거고 실제 드라이버 매칭은 `compatible`과 `reg` 값으로 갈린다.

![stm32mp257f-dk.dts](./images/02_dts_bme280_node.png)

&i2c2 블록을 찾아서 안에 bme280 노드를 넣어 준다.

```ini

&i2c2 {
    status = "okay";

    bme280@76 {
        compatible = "bosch,bme280";
        reg = <0x76>;
    };
};
```

:::tip
주소가 0x77인 모듈도 있으니까 하드웨어 SDO 설정이나 모듈 스펙에 맞춰 `reg` 값을 정하면 된다.
:::

### 2.4 커널 소스 트리에서 `git commit` 후 `git format-patch -1`로 패치 만들기

여기서 잡는 `KSRC`는 반드시 `git status`가 먹히는 경로여야 한다.

```bash

# 커널 소스 트리 경로(예: 현재 사용 중인 kernel-source)
KSRC=$(bitbake -e virtual/kernel | sed -n 's/^S="\([^"]*\)".*/\1/p')

cd "$KSRC"
git status
```

DTS에 노드는 아까 넣어 뒀다[(2.3)](###-2.3-DTS에-BME280-노드-추가). 이제 딱 3줄만 치면 패치가 뽑힌다.

```bash
cd "$KSRC"

git add arch/arm64/boot/dts/st/stm32mp257f-dk.dts
git commit -m "arm64: dts: stm32mp257f-dk: add bme280 on i2c2@0x76"
git format-patch -1
```

뽑힌 패치 파일 이름은 커밋 제목에 따라 달라질 수 있다. 레이어에서 계속 쓰려면 파일 이름을 고정해 두는 편이 낫다.

```bash
# 방금 생성된 patch 파일을 찾아 파일명 고정
PATCH_OUT=$(ls -t 0001-*.patch | head -n 1)
mv -v "$PATCH_OUT" 0001-stm32mp257f-dk-add-bme280-i2c2-0x76.patch
PATCH_OUT="$KSRC/0001-stm32mp257f-dk-add-bme280-i2c2-0x76.patch"
```

:::tip
(선택) 커널 소스 트리에 로컬 커밋을 남기기 싫다면 패치 파일만 레이어로 복사해 둔 뒤 이렇게 되돌릴 수 있다.
:::

```bash

# 주의: 로컬 커밋/변경이 없을 때만
git reset --hard HEAD~1
```

### 2.5 meta-myboard로 패치 이관

```bash
DST_DIR=~/work/stm32mp257/stm32mp257f-bsp-lab/yocto/meta-myboard/recipes-kernel/linux/linux-stm32mp/openstlinux-weston
install -d "$DST_DIR"
cp -v "$PATCH_OUT" "$DST_DIR/"
```

:::note
DTS에서는 `&i2c2`에 달았는데 막상 부팅해 보면 런타임 버스 번호가 `i2c-0`처럼 다르게 잡힐 수 있다.  
그래도 sysfs에 `0-0076`으로 뜨면 정상이다. 버스 번호보다 Device Tree의 `compatible/reg`와 드라이버가 제대로 매칭되는지 보는 게 핵심이다.
:::

## 3. meta-myboard에서 패치 적용(bbappend)

### 3.1 linux-stm32mp_%.bbappend 작성

`meta-myboard` 안에 `linux-stm32mp_%.bbappend`를 만들고 2장에서 뽑은 patch를 `SRC_URI`에 걸어 준다.

파일: `yocto/meta-myboard/recipes-kernel/linux/linux-stm32mp_%.bbappend`

```ini

FILESEXTRAPATHS:prepend := "${THISDIR}/${PN}:"

SRC_URI:append = " \
    file://0001-stm32mp257f-dk-add-bme280-i2c2-0x76.patch \
"
```

:::note
`local.conf`에 대충 밀어 넣으면 당장은 편해 보여도 빌드 디렉토리 로컬 설정에 묶여 버려 재현이나 공유가 까다로워진다.
DTS나 커널 수정은 `bbappend + patch`로 레이어에 올려 두는 편이 BSP 실습이든 협업이든 나중에 다시 꺼내 보기 훨씬 낫다.
:::

### 3.2 패치 파일 배치 확인

patch 파일은 `FILESEXTRAPATHS`가 가리키는 디렉토리(여기서는 `${THISDIR}/${PN}` 계열) 안에 들어가 있어야 한다.

```bash
ls -l ~/work/stm32mp257/stm32mp257f-bsp-lab/yocto/meta-myboard/recipes-kernel/linux/linux-stm32mp/openstlinux-weston/
```

### 3.3 bbappend가 실제로 먹는지 확인

```bash
bitbake-layers show-appends | grep -i "linux-stm32mp" || true

# SRC_URI에 patch가 실제로 포함됐는지 확인
bitbake -e virtual/kernel | egrep '^(FILESEXTRAPATHS=|SRC_URI=)' | sed -n '1,160p'
```

(옵션) `do_patch`만 강제로 한 번 돌려 보면 패치가 깔끔하게 먹는지 빠르게 확인할 수 있다.

```bash
bitbake -c patch virtual/kernel -f
```

## 4. 커널 설정: BMP280 드라이버를 모듈로 활성화

리눅스 커널에는 BME280 전용 이름의 드라이버가 따로 있지 않고 보통 `bmp280` 드라이버가 습도 채널까지 묶어서 BME280을 같이 지원한다.  
그래서 커널 설정에서도 BMP280과 I2C transport를 모듈로 켜 주면 된다.

### 4.1 menuconfig 실행(virtual/kernel)

envsetup.sh를 불러온 현재 빌드 환경에서 바로 돌린다.

```bash
bitbake -c menuconfig virtual/kernel
```

### 4.2 활성화할 Kconfig 포인트(모듈 기준)

menuconfig에서 해당 항목을 찾아 **M(모듈)** 으로 바꾼다(메뉴 경로는 커널 버전에 따라 조금씩 다를 수 있다).

- Device Drivers --->
- < * > Industrial I/O support --->
- Pressure sensors --->
- < M > Bosch ...

![kernel config](./images/09_linux_kernel_config.png)
![bosch config](./images/10._bosch_config.png)

### 4.3 diffconfig로 fragment.cfg 추출

menuconfig에서 바꾼 차이만 config 파일로 뽑아내려면 diffconfig를 돌리면 된다.

```bash
bitbake -c diffconfig virtual/kernel
```

### 4.4 fragment.cfg 위치 찾기

diffconfig 결과물은 보통 커널 WORKDIR 아래에 떨어진다. 매번 뒤지지 않게 경로를 변수로 바로 잡는다.

```bash
KWORKDIR=$(bitbake -e virtual/kernel | sed -n 's/^WORKDIR="\([^"]*\)".*/\1/p')
FRAG=$(find "$KWORKDIR" -maxdepth 5 -name "fragment.cfg" | head -n 1)
echo "FRAG=$FRAG"
```

### 4.5 fragment를 레이어에 고정(bmp280.cfg)

```bash
CFG_DST=~/work/stm32mp257/stm32mp257f-bsp-lab/yocto/meta-myboard/recipes-kernel/linux/linux-stm32mp/openstlinux-weston/bmp280.cfg
install -d "$(dirname "$CFG_DST")"
cp -v "$FRAG" "$CFG_DST"
```

(옵션) fragment.cfg를 아예 손으로 직접 만들고 싶다면 최소한 이 3줄만 넣어도 동작한다.

```ini
# bme280.cfg

CONFIG_IIO=y
CONFIG_BMP280=m
CONFIG_BMP280_I2C=m
```

### 4.6 bbappend로 cfg를 실제 빌드에 반영

`KERNEL_CONFIG_FRAGMENTS`는 보통 `${WORKDIR}`에서 cfg 파일을 찾는다.  
그래서 **cfg를 반드시 `SRC_URI`에도 넣어 줘야** `do_configure` 단계에서 파일을 못 찾는 에러를 피할 수 있다.

`meta-myboard/recipes-kernel/linux/linux-stm32mp_%.bbappend` 예시다.

```ini

FILESEXTRAPATHS:prepend := "${THISDIR}/${PN}:"

SRC_URI:append = " \
    file://bmp280.cfg \
"

KERNEL_CONFIG_FRAGMENTS:append = " \
    file://bmp280.cfg \
"
```

![bbappend_src_uri_cfg](./images/03_bbappend_src_uri_and_cfg.png)

제대로 먹었는지 보려면 `tmp-glibc/work/.../linux-stm32mp/.../temp/log.do_configure.*`를 열어 보면 된다.  
`NOTE: file = file://bmp280.cfg` 뒤에 “Could not find …”가 안 뜨면 정상이다.

### 4.7 사용 중인 커널 설정 변수 확인

레시피나 클래스에 따라 cfg를 합치는 데 쓰는 변수가 다를 수 있다. 빌드 트리에서 실제로 뭘 쓰는지 먼저 찍어 보고 가면 bbappend를 잘못 건드릴 일이 확 줄어든다.

```bash
bitbake -e virtual/kernel | egrep '^(PN=|PREFERRED_PROVIDER_virtual/kernel=|S=|KERNEL_CONFIG_FRAGMENTS=|KERNEL_FEATURES=|KCONFIG_MODE=|KBUILD_DEFCONFIG=)'
```

- `KERNEL_CONFIG_FRAGMENTS`가 있으면 4.6처럼 cfg를 `SRC_URI`로 가져온 뒤 fragments에 붙이는 쪽이 보통 맞다.
- `KERNEL_FEATURES` 같은 다른 방식을 쓰고 있다면 방금 찍어 본 출력에서 힌트를 잡아서 그 변수에 맞게 넣어 주면 된다.

## 5. 커널/이미지 빌드 & deploy 산출물 확인

### 5.1 커널만 재빌드

```bash
bitbake linux-stm32mp -c cleansstate
bitbake linux-stm32mp -c compile
bitbake linux-stm32mp -c deploy
```

이미지까지 통째로 뽑으려면 이 명령으로 가면 된다.

```bash
bitbake st-image-weston
```

### 5.2 deploy 결과 확인

```bash
ls -al tmp-glibc/deploy/images/stm32mp25-disco | head
ls -al tmp-glibc/deploy/images/stm32mp25-disco/*.dtb 2>/dev/null || true
```

---

## 6. SD 카드 플래시

### 6.1 FlashLayout TSV 선택

`deploy/images/<MACHINE>` 아래에 flashlayout TSV 파일이 만들어진다.

```bash
cd tmp-glibc/deploy/images/stm32mp25-disco
find flashlayout_st-image-weston -maxdepth 2 -type f -name "FlashLayout_sdcard*.tsv" -print
```

- OpenSTLinux Weston + OP-TEE 조합이라면 보통 `optee/FlashLayout_sdcard_...-optee.tsv`를 쓴다.

### 6.2 raw 이미지 생성

ST에서 같이 넣어 주는 스크립트로 TSV를 raw 이미지로 바꾼다.

```bash
cd tmp-glibc/deploy/images/stm32mp25-disco

# 예시: optee FlashLayout
TSV=flashlayout_st-image-weston/optee/FlashLayout_sdcard_stm32mp257f-dk-optee.tsv

./scripts/create_sdcard_from_flashlayout.sh "$TSV"
ls -al *.raw 2>/dev/null || true
```

### 6.3 dd로 SD 카드에 기록

먼저 SD 카드 장치 이름이 뭔지 확실하게 확인부터 한다.

```bash
lsblk -p
```

마운트된 파티션이 있으면 풀고 raw 이미지를 밀어 넣는다.

```bash
SD=/dev/sdX   # 반드시 본인 SD 카드 디바이스로 변경
sudo umount ${SD}?* 2>/dev/null || true

RAW=$(ls -t *.raw | head -n 1)
sudo dd if="$RAW" of="$SD" bs=8M conv=fsync status=progress
sync
```

### 6.4 파티션 확인

```bash
sudo partprobe "$SD" || true
lsblk "$SD"
```

---

## 7. 부팅 후 BME280(IIO) 검증

### 7.1 I2C 디바이스 노드 확인

BME280 노드가 제대로 올라오면 보통 `0-0076`이 잡힌다.

```bash
ls -l /sys/bus/i2c/devices/0-0076
cat /sys/bus/i2c/devices/0-0076/modalias
cat /sys/bus/i2c/devices/0-0076/of_node/compatible 2>/dev/null || true
```

![런타임 i2c 디바이스 확인](./images/05_runtime_model_and_i2c_devices.png)

### 7.2 모듈 존재 확인 + 로드

```bash
find /lib/modules/$(uname -r) -name "*bmp280*" | head
modprobe bmp280_i2c
```

![bmp280 모듈 로드 후 IIO 디바이스 생성](./images/06_module_and_iio_device.png)

### 7.3 드라이버 바인딩 확인

```bash
ls -l /sys/bus/i2c/devices/0-0076/driver 2>/dev/null || echo "NOT BOUND"
ls /sys/bus/i2c/drivers | grep -E "bmp280|bme280" || true
```

![드라이버 바인딩 + IIO 목록](./images/07_driver_bound_and_iio_list.png)

### 7.4 IIO 값 읽기 (온도/기압/습도)

`/sys/bus/iio/devices/iio:device*/name`에서 `bme280`을 찾아 값을 읽어 본다.

```bash
DEV=$(for d in /sys/bus/iio/devices/iio:device*; do
  [ "$(cat "$d/name")" = "bme280" ] && echo "$d" && break
done)

echo "DEV=$DEV"

cat "$DEV/in_temp_input"
cat "$DEV/in_pressure_input"
cat "$DEV/in_humidityrelative_input" 2>/dev/null || true
```

![IIO 값 읽기](./images/08_read_values_script.png)
