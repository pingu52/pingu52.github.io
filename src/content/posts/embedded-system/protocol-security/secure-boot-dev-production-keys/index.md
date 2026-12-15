---
title: "[Secure Boot] 10. 개발 보드에서 통과한 펌웨어를 출하 보드에 올릴 때"
published: 2026-12-05
description: "개발키와 출하키로 같은 파일에 서명한 뒤 두 검증키를 교차 대입한다. QA 시료가 어떤 키와 부팅 정책을 쓰는지에 따라 달라지는 시험 범위를 정리한다."
image: "./pingu-10.jpg"
tags: [Secure Boot, Firmware, QA, Key Management, Embedded Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

QA에 전달할 펌웨어를 만들 때는 수정 한 줄을 확인하기가 가장 번거로웠다. 개발 보드에선 방금 만든 이미지를 올리면 된다. QA가 들고 있는 장비가 출하키를 신뢰한다면 같은 코드를 빌드해도 개발용 서명으로는 업데이트가 막힌다.

수정할 때마다 출하 서명을 요청해야 한다고 하면 키를 하나로 합치자는 의견도 나올 만하다. 나도 그 방법을 놓고 고민했다. 키를 합치면 편해지는 일과, 개발 중인 파일이 고객 장비에 도달했을 때 생기는 일을 같은 표에 적어 봤다.

## 두 장의 공개키로 네 번 검사하기

비교를 위해 펌웨어 역할을 하는 파일 하나를 만들었다. 개발 개인키와 출하 개인키로 각각 서명하고 검증하는 쪽은 자기 환경의 공개키 하나만 신뢰한다. 아래 개인키는 빈 디렉터리에서 시험에만 쓴다.

```bash
set -euo pipefail
umask 077
printf 'same camera app' > app.bin
for env in dev prod; do
    openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 \
        -out "$env.key"
    openssl pkey -in "$env.key" -pubout -out "$env.pub"
    openssl dgst -sha256 -sign "$env.key" -out "$env.sig" app.bin
done
for board in dev prod; do
    for signer in dev prod; do
        if openssl dgst -sha256 -verify "$board.pub" \
            -signature "$signer.sig" app.bin >/dev/null 2>&1; then
            result=accept
        else
            result=reject
        fi
        echo "$board <- $signer $result"
    done
done
```

```text
dev <- dev accept
dev <- prod reject
prod <- dev reject
prod <- prod accept
```

개발 보드가 출하 이미지를 거절하는 칸도 있다. 두 환경에서 서로 다른 키 하나씩만 받아들이기로 정했기 때문이다. 개발 보드가 두 키를 허용한다면 둘째 줄의 `dev <- prod`도 `accept`가 된다. 이 표에서 내가 지키려는 조건은 세 번째 줄이다. 개발 서명 권한만으로 현장 장비가 받아들이는 파일을 만들 수 없어야 한다.

[Android의 릴리스 서명 문서](https://source.android.com/docs/core/ota/sign_builds)에도 공개된 테스트 키로 만든 이미지를 출하할 때의 위험이 나온다. 테스트 키를 조직 안에서만 써도 접근 가능한 사람과 자동화 작업의 범위는 출하 서명과 다를 수 있다.

## QA 시료를 구분하는 기준

개발 중에는 영상이 정상으로 돌아오는지 빠르게 반복해서 보는 시험이 많다. 이때는 개발키를 받는 장치가 편하다. 릴리스 후보를 골랐으면 출하 정책을 적용한 별도 시료에서 고객과 같은 업데이트 경로를 거친다. 같은 수정이라도 여기서야 확인할 수 있는 항목이 있다.

| 시험 | 반복 개발용 보드 | 출하 조건의 QA 시료 |
| --- | --- | --- |
| 앱 수정 후 영상 확인 | 개발 서명으로 반복 | 후보 버전에서 재확인 |
| 개발 서명 이미지 제출 | 수용을 기대 | 설치 거절과 기존 버전 유지 확인 |
| 고객용 업데이트 | 보드의 허용 키에 따라 결정 | 설치, 재부팅, 서비스 기동 확인 |
| 이전 버전에서 전환 | 개발 환경 상태에 영향받음 | 실제 출하 버전부터 시작 |

업데이트 패키지를 검사하는 프로그램과 전원을 켰을 때 첫 이미지를 검사하는 코드는 서로 다른 키를 쓸 수 있다. 웹 업로드 단계에서 거절되면 부트로더는 그 이미지를 읽을 기회조차 없다. 어느 단계에서 거절됐는지 적어야 세 번째 줄의 의미가 살아난다.

## SDK를 두 벌로 나누는 문제

서명키 두 개를 정하고 나서도 남은 질문이 있었다. 개발자마다 툴체인과 sysroot도 두 벌씩 설치해야 하는지였다. 같은 ABI와 헤더를 쓴다면 컴파일 도구는 공유하고 검증키가 들어가는 바이너리와 서명 작업의 출력 디렉터리를 나눌 수 있다. 반대로 OP-TEE 코어의 TA 검증키나 커널 설정이 달라지면 그 차이가 들어간 산출물은 따로 관리해야 한다.

QA에 파일을 보낼 때는 커밋 ID에 더해 시료가 허용하는 키의 지문과 최종 패키지 해시를 남긴다. 같은 커밋으로 만든 두 파일 가운데 무엇을 어느 보드에 올렸는지, 다음 수정이 들어온 날에도 찾을 수 있다.

---

[이전 글 · SquashFS의 한 블록을 바꿔 본 dm-verity 실험](/posts/embedded-system/protocol-security/secure-boot-dm-verity-squashfs/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 출하 펌웨어를 빌드하는 사람에게 필요한 권한](/posts/embedded-system/protocol-security/secure-boot-release-signing/)
