---
title: "[Secure Boot] 11. 출하 펌웨어를 빌드하는 사람에게 필요한 권한"
published: 2026-12-07
description: "빌드 담당자가 바뀌어도 출하 파일을 만들 수 있게 SDK, 서명 요청, 승인과 검증 과정을 나눴다. KMS와 오프라인 서명에서 남길 기록도 예제로 같이 비교해 본다."
image: "./pingu-11.jpg"
tags: [Secure Boot, AWS KMS, Firmware, Yocto, Release Engineering]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

내 PC에서 출하 펌웨어를 한 번 뽑아내는 것보다 다른 개발자가 빈 PC에서 똑같은 파일을 만드는 쪽이 더 신경 쓰였다. 저장소를 새로 받고 SDK를 깔면 컴파일 자체는 돌아간다. 근데 이미지를 조립하다가 중간에 어디선가 개인키 파일을 찾기 시작하면 그때부터는 빌드 담당자에게 전화를 걸어야 한다.

휴가 중인 사람 PC를 찾지 않고도 출하 빌드가 돌아가야 한다. 그렇다고 개인키 파일을 팀원 수만큼 복사해 두면 사람이 바뀔 때마다 사본이 어디 남아 있는지 찾아다녀야 한다. 그래서 내가 따져 본 방법은 서명이 필요한 단계만 빌드에서 떼어 내 요청과 응답으로 남기는 방식이다.

## 같은 빌드라도 누가 어느 파일을 바꾸는지

부트로더에 공개키를 넣는 일과 최종 패키지에 서명하는 일을 한 스크립트에 몰아넣으면 둘 다 개인키가 필요한 것처럼 보인다. 근데 입력부터 하나씩 적어 보면 끊어 낼 자리가 나온다.

| 작업 | 입력 | 남겨 둘 결과 |
| --- | --- | --- |
| 앱 컴파일 | 소스 리비전, SDK, 빌드 설정 | 실행 파일과 빌드 기록 |
| 검증기 조립 | 승인된 공개키와 정책 | 검증기가 들어간 바이너리, 키 지문 |
| 서명 요청 | 확정한 파일, 용도, 대상 기종과 버전 | 승인할 내용과 그 해시 |
| 패키지 발행 | 서명 응답, 원본 파일 | 재검증 결과와 최종 패키지 해시 |

부트 이미지, TA, 웹 업데이트 파일은 서명이 필요한 시점이 다 다르다. 예를 들어 TA 서명은 rootfs를 압축하기 전에 끝내야 한다. 압축한 이미지의 해시를 업데이트 매니페스트에 넣는다면 매니페스트 서명은 그 뒤에 해야 한다. 각 단계가 받아 쓰는 입력 파일부터 고정해 두면 어디서 서명 응답을 기다려야 할지가 눈에 들어온다.

![TA 서명 뒤 rootfs를 압축하고 그 해시를 넣은 매니페스트에 서명하는 순서](./release-order.png)

## 출하 서명 요청을 받는 쪽에서 할 일

[AWS KMS의 Sign API](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html)를 쓰면 키를 골라 메시지나 다이제스트에 서명할 수 있다. AWS KMS에서 만든 [비대칭 키의 개인키](https://docs.aws.amazon.com/kms/latest/developerguide/symmetric-asymmetric.html)는 KMS 안에서 쓴다. 개발 PC 쪽에는 호출 자격과 검증에 쓸 공개키를 준비해 둔다.

문제는 `kms:Sign`을 누가 호출하느냐다. 호출자가 아무 해시나 넘길 수 있다면 그게 승인된 빌드에서 나온 해시인지 KMS 쪽에서 가려내기는 어렵다. 예를 들어 서명 서비스가 승인된 저장 위치에서 파일을 직접 가져와 해시를 다시 계산하게 둘 수 있다. 요청에 적힌 기종과 보안 버전을 대조한 뒤 그 용도의 키로 서명하게 구성하는 식이다. 운영 키 변경과 복구용 서명은 아예 승인 경로도 따로 나눠 둔다.

[서명기와 C 검증기에서 44바이트를 맞춘 글](/posts/embedded-system/protocol-security/firmware-kms-signature-contract/)에서는 서명을 걸 입력을 다뤘다. 근데 서명을 받아 온 뒤 조립 단계에서 그 입력이 바뀌어 버리면 어떻게 될까?

## 줄바꿈 하나가 추가된 승인 파일

```bash
set -euo pipefail
umask 077
printf 'model=C\nversion=7\n' > approved.txt
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out lab.key
openssl pkey -in lab.key -pubout -out lab.pub
openssl dgst -sha256 -sign lab.key -out response.sig approved.txt

cp approved.txt packaged.txt
openssl dgst -sha256 -verify lab.pub -signature response.sig packaged.txt
printf '\n' >> packaged.txt
if openssl dgst -sha256 -verify lab.pub -signature response.sig packaged.txt; then
    exit 1
fi
wc -c approved.txt packaged.txt
```

첫 검사는 `Verified OK`, 두 번째는 `Verification failure`였다. 18바이트 파일 끝에 줄바꿈 하나가 더 붙은 것만으로 검증이 바로 떨어진다. 물론 이 예제는 로컬에서 서명한 짧은 파일로 재검증 위치만 확인해 본 거다. 운영 환경에서는 대응하는 이미지 해시까지 묶어 서명할 항목과 직렬화 형식을 정해 둬야 한다.

오프라인 PC에서 서명하더라도 받아 온 서명을 최종 파일에 다시 대조하는 절차는 똑같다. 서명을 의뢰할 때는 승인 번호, 입력 해시, 키 용도와 공개키 지문을 적어 둔다. 서명이 돌아오면 배포 파일에서 검증 대상 바이트를 다시 읽는다. [CloudTrail의 KMS 호출 기록](https://docs.aws.amazon.com/kms/latest/developerguide/logging-using-cloudtrail.html)에 빌드 기록의 요청 ID를 물려 두면 누가 호출했고 어떤 파일을 내보냈는지 같이 찾을 수 있다.

새 PC에서 마지막으로 해 보는 시험은 서명 권한이 없는 개발자 계정으로 시작한다. 어디까지 혼자 빌드할 수 있고 어느 파일을 넘기면 출하 승인을 요청할 수 있는지 직접 확인한다. 담당자가 바뀌어도 이 절차가 그대로 유지돼야 개인키가 담긴 폴더를 인수인계 목록에서 뺄 수 있다.

---

[이전 글 · 개발 보드에서 통과한 펌웨어를 출하 보드에 올릴 때](/posts/embedded-system/protocol-security/secure-boot-dev-production-keys/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 첫 부팅 도중 전원이 끊긴 장치의 키 등록](/posts/embedded-system/protocol-security/secure-boot-first-boot-enrollment/)
