---
title: "[Secure Boot] 11. 출하 펌웨어를 빌드하는 사람에게 필요한 권한"
published: 2026-12-07
description: "빌드 담당자가 바뀌어도 출하 파일을 만들 수 있도록 SDK, 서명 요청, 승인과 검증 과정을 나눈다. KMS와 오프라인 서명에서 남길 기록을 예제로 비교한다."
image: "./pingu-11.jpg"
tags: [Secure Boot, AWS KMS, Firmware, Yocto, Release Engineering]
category: "Protocol & Security"
categoryPath:
  - "Embedded System"
  - "Protocol & Security"
draft: false
lang: "ko"
---

내 PC에서 출하 펌웨어를 한 번 만드는 것보다, 다른 개발자가 빈 PC에서 같은 파일을 만드는 일이 더 신경 쓰였다. 저장소를 새로 받고 SDK를 설치하면 컴파일은 된다. 그런데 이미지를 조립하는 중간에 어디선가 개인키 파일을 찾기 시작하면 그때부터는 빌드 담당자에게 전화를 해야 한다.

휴가 중인 사람의 PC를 찾지 않고도 출하 빌드가 돌아가야 한다. 그렇다고 개인키 파일을 팀원 수만큼 복사해 두면 사람이 바뀔 때마다 사본이 어디에 남아 있는지 찾아다녀야 한다. 내가 검토한 방법은 서명이 필요한 단계를 빌드에서 꺼내 요청과 응답으로 남기는 것이다.

## 같은 빌드라도 누가 어느 파일을 바꾸는지

부트로더에 공개키를 넣는 작업과 최종 패키지에 서명하는 작업을 한 스크립트가 처리하면 둘 다 개인키가 필요한 것처럼 보인다. 입력부터 적어 보면 분리할 자리가 나온다.

| 작업 | 입력 | 남겨 둘 결과 |
| --- | --- | --- |
| 앱 컴파일 | 소스 리비전, SDK, 빌드 설정 | 실행 파일과 빌드 기록 |
| 검증기 조립 | 승인된 공개키와 정책 | 검증기가 포함된 바이너리, 키 지문 |
| 서명 요청 | 확정한 파일, 용도, 대상 기종과 버전 | 승인할 내용과 그 해시 |
| 패키지 발행 | 서명 응답, 원본 파일 | 재검증 결과와 최종 패키지 해시 |

부트 이미지와 TA, 웹 업데이트 파일은 서명이 필요한 시점이 서로 다르다. 예를 들어 TA 서명은 rootfs를 압축하기 전에 끝내야 한다. 압축한 이미지의 해시를 업데이트 매니페스트에 넣는다면 매니페스트 서명은 그 뒤에 해야 한다. 각 단계가 소비하는 파일부터 고정하면 어디에서 서명 응답을 기다려야 할지 보인다.

![TA 서명 뒤 rootfs를 압축하고 그 해시를 넣은 매니페스트에 서명하는 순서](./release-order.png)

## 출하 서명 요청을 받는 쪽에서 할 일

[AWS KMS의 Sign API](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html)를 쓰면 키를 골라 메시지나 다이제스트에 서명할 수 있다. AWS KMS에서 생성한 [비대칭 키의 개인키](https://docs.aws.amazon.com/kms/latest/developerguide/symmetric-asymmetric.html)는 KMS 안에서 사용한다. 개발 PC에는 호출 자격과 검증에 필요한 공개키를 준비한다.

여기서 `kms:Sign`을 누가 호출하는지에 따라 결과가 달라진다. 호출자가 임의의 해시를 넘길 수 있다면 승인한 빌드에서 나온 해시인지 KMS가 구분해 주기는 어렵다. 예를 들어 서명 서비스가 승인된 저장 위치에서 직접 파일을 가져와 해시를 다시 계산하고 요청에 적힌 기종과 보안 버전을 대조한 뒤 해당 용도의 키를 쓰도록 구성할 수 있다. 운영 키 변경과 복구용 서명은 승인 경로도 나눠 둔다.

[서명기와 C 검증기에서 44바이트를 맞춘 글](/posts/embedded-system/protocol-security/firmware-kms-signature-contract/)에서는 서명을 걸 입력을 다뤘다. 이번에 보고 싶은 건 서명을 받은 뒤 그 입력이 조립 단계에서 바뀌는 경우다.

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

첫 검사는 `Verified OK`, 두 번째는 `Verification failure`였다. 18바이트 파일 끝에 줄바꿈이 하나 더 붙었다. 이 예제는 로컬에서 서명한 짧은 파일로 재검증 위치를 확인한다. 운영 환경에서는 대응하는 이미지 해시를 포함해 서명할 항목과 직렬화 형식을 정의해야 한다.

오프라인 PC에서 서명해도 반환받은 서명을 최종 파일에 대조하는 단계는 같다. 의뢰할 때는 승인 번호, 입력 해시, 키의 용도와 공개키 지문을 남긴다. 돌려받은 뒤에는 배포 파일에서 검증 대상 바이트를 다시 읽는다. [CloudTrail의 KMS 호출 기록](https://docs.aws.amazon.com/kms/latest/developerguide/logging-using-cloudtrail.html)에 빌드 기록의 요청 ID를 연결해 두면 누가 호출했는지와 어떤 파일을 내보냈는지를 함께 찾을 수 있다.

새 PC에서 마지막 시험은 서명 권한이 없는 개발자 계정으로 시작한다. 어디까지 혼자 빌드할 수 있고 어느 파일을 넘기면 출하 승인을 요청할 수 있는지 확인한다. 담당자가 바뀌어도 이 절차가 유지돼야 개인키를 담은 폴더를 인수인계 목록에서 뺄 수 있다.

---

[이전 글 · 개발 보드에서 통과한 펌웨어를 출하 보드에 올릴 때](/posts/embedded-system/protocol-security/secure-boot-dev-production-keys/)

<a href="/posts/embedded-system/protocol-security/secure-boot-boot-rom-public-key/#연재-목록" data-no-swup>연재 목록</a>

[다음 글 · 첫 부팅 도중 전원이 끊긴 장치의 키 등록](/posts/embedded-system/protocol-security/secure-boot-first-boot-enrollment/)
