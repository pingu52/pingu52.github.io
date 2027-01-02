---
title: "[STM32MP25] OpenSTLinux Wi‑Fi 설정: wpa_supplicant + systemd-networkd"
published: 2026-01-05
description: "STM32MP25(OpenSTLinux) 보드에서 wpa_supplicant로 wlan0을 무선망에 붙이고 systemd-networkd로 DHCP IP까지 자동으로 받는 설정 과정을 정리했다."
tags: [OpenSTLinux, STM32MP25, Wi-Fi, WLAN, wlan0, wpa_supplicant, systemd-networkd, systemd, Linux]
category: "BSP & Build"
image: "./images/08-networkctl-routable.png"
draft: false
---

STM32MP25-DISCO(OpenSTLinux)에서 Wi‑Fi(WLAN)를 잡아 두고 부팅할 때마다 `wlan0`가 알아서 붙게 만드는 설정이다.

ST Wiki 가이드를 따라가면서 실제 보드에서 찍은 로그와 스크린샷을 같이 남겼다.

---

## 구성 개요

- **wpa_supplicant**: SSID/PSK 무선 인증과 AP 연결 담당
- **systemd-networkd**: 링크 관리와 DHCP(IPv4) IP 할당 담당

---

## 전제 조건

- OpenSTLinux 부팅이 끝나 있고 root 쉘에 접근할 수 있어야 한다.
- 무선 인터페이스가 `wlan0`로 잡혀 있어야 한다(환경에 따라 `wlan1`일 수도 있으니 실제 이름부터 확인한다).

---

## 1. wlan0 상태 확인 및 UP

일단 인터페이스가 잡히는지부터 확인한다.

```bash
ifconfig -a
# 또는
ip link
```

`ifconfig wlan0` 출력에 `UP`이 안 보이면 아직 내려가 있는 상태다.

![ifconfig wlan0 출력 예시 (UP 없음)](./images/03-ifconfig-wlan0-down.png)

바로 올려 준다.

```bash
ifconfig wlan0 up
# 또는
ip link set wlan0 up
```

![ifconfig wlan0 출력 예시 (UP 상태)](./images/04-ifconfig-wlan0-up.png)

---

## 2. SSID 스캔으로 무선 동작 확인

주변 AP 목록이 뜨면 드라이버·펌웨어·안테나 쪽은 일단 1차로 정상일 가능성이 높다.

```bash
iw dev wlan0 scan | grep SSID
```

![iw scan으로 SSID 목록 확인](./images/05-iw-scan-ssid.png)

---

## 3. systemd-networkd: wlan0 DHCP(IPv4) 설정

`systemd-networkd`가 `wlan0`에 DHCP를 물려 주게 `.network` 파일을 하나 만들어 둔다.

```ini
# /lib/systemd/network/51-wireless.network
[Match]
Name=wlan0

[Network]
DHCP=ipv4
```

잘 들어갔는지 확인한다.

```bash
cat /lib/systemd/network/51-wireless.network
```

![51-wireless.network에 DHCP=ipv4 설정](./images/02-networkd-51-wireless-network.png)

---

## 4. wpa_supplicant: SSID/PSK 설정

`/etc/wpa_supplicant/wpa_supplicant-wlan0.conf`를 만든다.

```ini
# /etc/wpa_supplicant/wpa_supplicant-wlan0.conf

ctrl_interface=/var/run/wpa_supplicant
eapol_version=1
ap_scan=1
fast_reauth=1

network={
    ssid="<YOUR_SSID>"
    psk="<YOUR_PSK>"
    key_mgmt=WPA-PSK
}
```

![wpa_supplicant-wlan0.conf 편집 화면](./images/07-wpa_supplicant-wlan0-conf.png)

:::tip
실무에서는 `wpa_passphrase "<SSID>" "<PASS>"`로 `psk=`를 뽑아서 붙여 넣는 편이 안전하다. 따옴표나 이스케이프 실수를 막아 준다.
:::

---

## 5. 자동 연결: 서비스 enable + 재시작

```bash
systemctl enable wpa_supplicant@wlan0.service

systemctl restart systemd-networkd.service
systemctl restart wpa_supplicant@wlan0.service
```

![wpa_supplicant@wlan0 enable 및 재시작](./images/01-systemctl-enable-wpa_supplicant.png)

---

## 6. 연결 상태 확인

### networkctl로 한 번에 보기

```bash
networkctl --no-pager
```

아직 연결 전이라면 `wlan0`가 `no-carrier / unmanaged` 상태로 뜰 수 있다.

![networkctl 예시: wlan0 no-carrier/unmanaged](./images/06-networkctl-unmanaged.png)

제대로 붙고 나면 `wlan0`가 `routable / configured`로 바뀐다.

![networkctl 예시: wlan0 routable/configured](./images/08-networkctl-routable.png)

### 추가 확인(필요 시)

```bash
iw wlan0 link
ip addr show wlan0
ip route
ping -c 3 8.8.8.8
ping -c 3 google.com
```

---

## 7. 자주 보는 문제와 점검 포인트

### 7.1 IP가 안 잡힐 때

- `wpa_supplicant`가 AP에 실제로 붙었는지 로그부터 본다.

```bash
systemctl status wpa_supplicant@wlan0 --no-pager
journalctl -u wpa_supplicant@wlan0 -b --no-pager | tail -n 200
```

- `systemd-networkd`가 DHCP를 제대로 돌리는지 확인한다.

```bash
systemctl status systemd-networkd --no-pager
journalctl -u systemd-networkd -b --no-pager | tail -n 200
```

### 7.2 SSID 스캔이 안 될 때

- 인터페이스가 UP 상태인지 다시 본다.
- rfkill이 깔려 있으면 무선 차단이 걸려 있는지 확인한다.

```bash
rfkill list
```

- 드라이버나 펌웨어 쪽 에러 로그를 본다.

```bash
dmesg | grep -iE "wlan|wifi|firmware|cfg80211" | tail -n 200
```

---

## 참고

- ST Wiki: How to setup a WLAN connection  
  <https://wiki.st.com/stm32mpu/index.php?title=How_to_setup_a_WLAN_connection&sfr=stm32mpu>
