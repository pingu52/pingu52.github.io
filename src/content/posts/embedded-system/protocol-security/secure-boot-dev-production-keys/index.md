---
title: "[Secure Boot] 10. 개발 보드에서 통과한 펌웨어를 출하 보드에 올릴 때"
published: 2026-12-05
description: "개발키와 출하키로 같은 파일에 서명해 검증키 두 개를 교차 대입해 봤다. QA 시료가 어떤 키와 부팅 정책을 쓰느냐에 따라 시험 범위가 어떻게 달라지는지도 함께 정리했다."
image: "./pingu-10.jpg"
tags: [Secure Boot, Firmware, QA, Key Management, Embedded Linux]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

QA에 넘길 펌웨어를 만들 때는 코드 한 줄 고쳐서 확인하는 일이 제일 번거로웠다. 개발 보드야 방금 만든 이미지를 바로 올리면 그만이다. 근데 QA가 들고 있는 장비가 출하키를 신뢰하는 상태라면 얘기가 달라진다. 똑같은 코드를 빌드해도 개발용 서명으로는 업데이트가 막힌다.

고칠 때마다 출하 서명을 요청해야 한다면 차라리 키를 하나로 합치자는 얘기도 나올 만하다. 나도 그 방법을 두고 고민해 봤다. 그래서 키를 합쳤을 때 편해지는 쪽과 개발 중인 파일이 고객 장비로 넘어갔을 때 벌어질 일을 같은 표에 나란히 적어 봤다.

## 두 장의 공개키로 네 번 검사하기

직접 비교해 보려고 펌웨어 역할을 대신할 파일 하나를 만들었다. 개발 개인키와 출하 개인키로 각각 서명을 붙이고 검증하는 쪽은 자기 환경 공개키 하나만 받게 뒀다. 아래에서 뽑는 개인키는 빈 디렉터리에서 시험용으로만 쓴다.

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

결과를 보면 개발 보드가 출하 이미지를 막는 칸도 나온다. 두 환경이 서로 다른 키 하나씩만 받아들이도록 정해 뒀으니 그렇게 찍히는 거다. 만약 개발 보드가 두 키를 다 허용하게 해 두면 둘째 줄 `dev <- prod`도 `accept`로 뜬다. 근데 이 네 줄 가운데 내가 진짜로 지키려는 조건은 세 번째 줄이다. 개발 서명 권한만 갖고 현장 장비가 받아들이는 파일을 만들 수 없어야 한다.

[Android의 릴리스 서명 문서](https://source.android.com/docs/core/ota/sign_builds)에서도 공개된 테스트 키로 만든 이미지를 그대로 출하할 때 생기는 위험을 짚는다. 설령 테스트 키를 조직 안에서만 쓴다 해도 그 키에 접근할 수 있는 사람이나 자동화 작업의 범위는 출하 서명 쪽과 다를 수 있다.

## QA 시료를 구분하는 기준

개발하는 동안에는 영상이 정상으로 돌아오는지 빠르게 반복해서 확인하는 시험이 많다. 이럴 땐 개발키를 받는 장비가 훨씬 편하다. 그러다 릴리스 후보를 추렸으면 출하 정책을 적용한 별도 시료에서 고객과 똑같은 업데이트 경로를 타 본다. 같은 수정이라도 여기까지 와야 확인되는 항목들이 있다.

| 시험 | 반복 개발용 보드 | 출하 조건의 QA 시료 |
| --- | --- | --- |
| 앱 수정 후 영상 확인 | 개발 서명으로 반복 | 후보 버전에서 재확인 |
| 개발 서명 이미지 제출 | 정상 통과 기대 | 설치 거부와 기존 버전 유지 확인 |
| 고객용 업데이트 | 보드의 허용 키에 따라 결정 | 설치, 재부팅, 서비스 기동 확인 |
| 이전 버전에서 전환 | 개발 환경 상태에 영향받음 | 실제 출하 버전부터 시작 |

여기서 하나 더 봐야 할 게 있다. 업데이트 패키지를 검사하는 프로그램이랑 전원을 켰을 때 첫 이미지를 검사하는 코드는 서로 다른 키를 쓸 수 있다. 웹 업로드 단계에서 바로 막혀 버리면 부트로더는 그 이미지를 읽어 볼 기회조차 없다. 어느 단계에서 거부됐는지까지 적어 둬야 앞에서 말한 세 번째 줄의 의미가 살아난다.

## SDK를 두 벌로 나누는 문제

서명키를 두 개로 나누고 나서도 의문이 하나 남았다. 그럼 개발자마다 툴체인이랑 sysroot까지 두 벌씩 깔아야 하는 걸까? 같은 ABI와 헤더를 쓴다면 컴파일 도구는 같이 쓰고 검증키가 들어가는 바이너리와 서명 작업 출력 디렉터리만 나눠 써도 된다. 반대로 OP-TEE 코어의 TA 검증키나 커널 설정 자체가 달라진다면 그 차이가 반영되는 산출물은 따로 관리해야 한다.

QA에 파일을 넘길 때는 커밋 ID만 적지 않고 시료가 허용하는 키 지문이랑 최종 패키지 해시까지 같이 남긴다. 그래야 같은 커밋에서 뽑은 파일 두 개 가운데 뭘 어느 보드에 올렸는지 다음 수정이 들어온 날에도 바로 찾아볼 수 있다.

---

[이전 글 · SquashFS의 한 블록을 바꿔 본 dm-verity 실험](/posts/embedded-system/protocol-security/secure-boot-dm-verity-squashfs/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 출하 펌웨어를 빌드하는 사람에게 필요한 권한](/posts/embedded-system/protocol-security/secure-boot-release-signing/)
