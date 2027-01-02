---
title: "[GitLab CI] MR 증분 리뷰: 마지막 검토 SHA로 범위 정하기"
published: 2026-10-15
description: "GitLab CI에서 MR에 push할 때마다 전체를 다시 리뷰해야 할까? 마지막으로 리뷰를 끝낸 SHA를 기준으로 증분 범위를 잡고 실패한 실행의 변경까지 다음 리뷰에 묶는 법을 다룬다. rebase 때 전체 리뷰로 돌아가는 조건과 인라인 댓글의 diff 좌표를 따로 둬야 하는 이유도 함께 짚는다."
image: "./gitlab-mr-incremental-review-cover.png"
tags: [GitLab, CI/CD, Git, Code Review]
category: "Server & Infra"
categoryPath:
  - "System Engineering"
  - "Server & Infra"
draft: false
lang: "ko"
---

GitLab CI에 MR(Merge Request) 자동 리뷰를 붙여 놓으면 금방 거슬리는 상황이 생긴다. 오타 하나 고쳐서 push했는데 MR 전체를 처음부터 다시 훑으면 이미 끝낸 검토에 시간을 또 쓰게 된다. 같은 지적이 다시 올라올 수도 있다.

증분 리뷰를 붙이려면 비교 기준부터 딱 정해야 한다. 마지막으로 리뷰를 끝낸 커밋 SHA를 저장해 두고 그 뒤에 쌓인 변경만 다음 검토 대상으로 잡는다. 중간 실행이 실패했다면? 기준을 옮기지 않고 그대로 둔다. 그래야 다음 push 때 못 읽고 넘어간 변경까지 한꺼번에 같이 훑을 수 있다.

기준 환경은 일반 MR 파이프라인인 `detached` 유형이다. merged results 파이프라인은 소스와 대상 브랜치를 합친 임시 커밋을 검사해서 `CI_COMMIT_SHA`를 소스 브랜치의 head로 가정하면 안 된다. [GitLab merged results 파이프라인](https://docs.gitlab.com/ci/pipelines/merged_results_pipelines/)

## MR에서 이전 push SHA를 바로 쓸 수 있을까?

변수 이름만 보면 `CI_COMMIT_BEFORE_SHA`를 바로 쓰면 될 것 같다. 근데 GitLab 문서를 보면 MR 파이프라인에서는 이 값이 전부 0인 SHA로 채워진다.

그럼 `CI_MERGE_REQUEST_DIFF_BASE_SHA`는 어떨까? 이건 MR diff의 시작점이라 매번 여기부터 비교하면 결국 MR 전체를 계속 다시 읽게 된다. GitLab이 잡는 diff 기준과 우리 리뷰가 어디까지 끝났는지는 아예 따로 관리해야 한다. [GitLab 사전 정의 변수](https://docs.gitlab.com/ci/variables/predefined_variables/)

검토의 끝점은 `CI_COMMIT_SHA`다. 앞에서 전제로 둔 detached MR 파이프라인에서는 이 값을 소스 브랜치의 검토 head로 쓴다.

| 값 | 나타내는 것 | 용도 |
| --- | --- | --- |
| 현재 head | 이번에 검사할 커밋 | 검토의 끝점 |
| MR diff base | MR 전체 변경의 시작점 | 전체 검토의 기준 |
| 이전 push 변수 | MR에서는 0으로 채워짐 | 증분 기준으로 쓰지 않음 |
| 완료 기록 | 마지막으로 검토를 끝낸 커밋 | 증분 검토의 기준 |

완료 기록을 담는 `last_reviewed_sha`는 직접 정의해서 쓰는 저장 필드다. 리뷰 작업이 끝날 때 이 값을 저장해 둔다.

## 실패한 실행에서는 체크포인트를 옮기지 않는다

커밋이 `A → B → C` 순서로 올라온 상황을 보면 바로 이해된다. A는 리뷰를 무사히 끝냈는데 B 리뷰 도중 오류가 났다. 이때 C를 push하면 어디서부터 다시 봐야 할까?

```text
커밋:          A -------- B -------- C
리뷰 결과:     완료        실패        다음 실행
체크포인트:    A           A

C의 검토 범위: A..C
```

B 리뷰가 실패했는데도 체크포인트를 B로 올려 버리면 다음 실행은 `B..C`만 읽는다. 그러면 B에서 새로 들어간 변경이 검토도 못 받고 그냥 지나갈 수 있다. 기준을 A로 묶어 둬야 `A..C` 범위에 B 변경까지 빠짐없이 들어온다.

| 실행 결과 | 체크포인트 | 다음 실행에서 할 일 |
| --- | --- | --- |
| 정해 둔 범위의 검토 완료, 결과 저장 완료 | 검토한 head로 이동 | 그 이후 변경 검토 |
| 오류·시간 초과·취소·일부 파일만 검토 | 이전 값 유지 | 미완료 범위까지 다시 검토 |
| 검토와 결과 저장 완료, 댓글 게시 실패 | 검토한 head로 이동 | 저장된 결과의 게시를 별도로 재시도 |
| 지적 사항을 남기고 검토 완료 | 검토한 head로 이동 | 미해결 지적 상태는 별도로 유지 |

요청한 범위를 끝까지 읽고 결과를 다시 꺼내 쓸 수 있게 저장했을 때만 리뷰 완료로 찍는다. 지적이 남았을 때 머지를 막는 정책과 검토를 마쳤다는 완료 기록은 따로 떼어 봐야 한다.

댓글 게시에 실패하더라도 저장해 둔 결과가 남아 있어야 리뷰를 처음부터 다시 돌리지 않고 게시만 재시도할 수 있다. 반대로 결과 저장 자체가 실패했다면 완료로 기록하면 안 된다.

## 저장한 SHA를 믿기 전에 확인할 것

체크포인트는 최소한 프로젝트와 MR 단위로 나눠 저장해야 한다. MR 번호는 프로젝트 안에서만 고유해서 `!12` 같은 번호만 키로 쓰면 다른 프로젝트 기록이 섞여 버릴 수 있다.

저장된 기록을 꺼내 쓰기 전에 대상 프로젝트·브랜치, MR diff base, 리뷰 규칙 버전까지 같이 대조한다. 여기서는 이 중 하나라도 달라지면 바로 전체 재검토로 돌리는 기준으로 잡았다.

그다음 볼 게 커밋 관계다. 저장해 둔 SHA가 현재 head의 조상이어야 그 뒤에 붙은 변경만 딱 추려 낼 수 있다. Git의 `merge-base --is-ancestor`는 조상 관계가 맞으면 0, 아니면 1을 돌려준다. [Git merge-base 문서](https://git-scm.com/docs/git-merge-base)

```bash title="review-base.sh"
#!/usr/bin/env bash
set -euo pipefail

: "${MR_BASE:?MR diff base가 필요합니다}"
: "${REVIEW_HEAD:?검토할 head가 필요합니다}"

mr_base=$(git rev-parse --verify --end-of-options "${MR_BASE}^{commit}")
head=$(git rev-parse --verify --end-of-options "${REVIEW_HEAD}^{commit}")

if ! git merge-base --is-ancestor "$mr_base" "$head"; then
    printf 'MR base와 head의 이력을 먼저 확인하세요.\n' >&2
    exit 1
fi

base=$mr_base
if [[ ${FULL_REVIEW:-0} != 1 && -n ${LAST_REVIEWED_SHA:-} ]]; then
    if last=$(git rev-parse --verify --end-of-options \
        "${LAST_REVIEWED_SHA}^{commit}" 2>/dev/null); then
        if git merge-base --is-ancestor "$mr_base" "$last" &&
            git merge-base --is-ancestor "$last" "$head"; then
            base=$last
        fi
    fi
fi

printf '%s\n' "$base"
```

이 스크립트가 하는 일은 비교 시작 SHA 하나 고르는 것뿐이다. 저장 기록의 프로젝트·MR·대상 브랜치·규칙 버전·diff base가 현재 값과 맞는지 확인하는 일은 호출하는 쪽에서 먼저 끝내고 `LAST_REVIEWED_SHA`를 넘겨야 한다. 기록이 없거나 문맥이 달라졌다면 변수를 그냥 비워 둔다.

detached MR 작업 안에서는 이렇게 호출하면 된다. `LAST_REVIEWED_SHA`에는 앞 단계 검증을 통과한 값이 이미 들어 있다고 본다.

```bash
export MR_BASE="$CI_MERGE_REQUEST_DIFF_BASE_SHA"
export REVIEW_HEAD="$CI_COMMIT_SHA"

review_base=$(bash review-base.sh)
git diff --name-status -z --no-renames "$review_base" "$REVIEW_HEAD" --
```

물론 `MR_BASE`와 head 커밋은 로컬에 꼭 있어야 한다. shallow clone 때문에 필요한 커밋이 안 보이면 먼저 해당 이력을 fetch해 와야 한다. 저장된 체크포인트만 못 찾은 거라면 MR 전체 검토로 물러나면 된다. 근데 MR base조차 없는데 오류를 덮어 두고 빈 diff를 성공으로 넘겨 버리면 절대 안 된다.

rebase나 force push가 들어온 뒤에도 저장 SHA가 현재 head의 조상인지 다시 체크한다. 이력 연결이 끊겼다면 전체 범위로 돌아간다. `FULL_REVIEW=1`을 주면 기록이 멀쩡해도 전체 검토를 강제로 돌린다.

## 증분 파일 목록과 검토할 문맥을 구분한다

우선 `A..C`에서 바뀐 파일부터 추린 뒤 그 파일의 현재 MR 변경과 주변 함수·호출부를 같이 읽는 식으로 시작할 수 있다.

가령 B에서 함수 인자를 고치고 C에서 호출부를 맞췄다면 둘을 떨어뜨려 봐선 안 된다. 삭제한 파일이나 이전 변경을 되돌린 파일도 챙겨야 한다. 현재 MR diff에서 없어졌다고 해서 그 파일에 남아 있던 예전 지적을 그대로 방치하면 안 된다.

스크립트로 넘길 파일 목록에는 `-z` 옵션을 붙인다. 공백이나 줄바꿈이 섞인 파일명도 NUL 구분자로 안전하게 자를 수 있다. 위 예제에서는 이름 변경을 삭제와 추가로 나눠 받게 `--no-renames`도 같이 넣었으니 목록을 읽는 쪽에서도 두 상태를 다 처리해야 한다. [Git diff 문서](https://git-scm.com/docs/git-diff)

공통 헤더나 빌드 설정을 건드렸을 땐 영향이 수정 파일 바깥으로 퍼질 수 있다. 이런 변경을 아예 전체 재검토 조건으로 잡을지 관련 호출부까지 범위를 넓힐지도 미리 정해 둬야 한다. 증분으로 파일 목록을 줄였을 때 이런 주변 문맥이 빠지지 않는지 꼭 확인해야 한다.

## 인라인 댓글에는 MR diff의 좌표를 사용한다

비교 base를 증분으로 바꿨다면 댓글 올리는 코드도 같이 뜯어봐야 한다. GitLab diff 댓글은 `base_sha`, `start_sha`, `head_sha`에 파일·줄 위치까지 맞춰서 보낸다. 공식 문서 예제도 MR diff 버전 응답에서 꺼낸 SHA를 그대로 게시 요청에 넣는다. [GitLab Discussions API](https://docs.gitlab.com/api/discussions/#create-a-new-thread-in-the-merge-request-diff)

그렇다고 검토 범위가 `A..C`니까 댓글의 `base_sha`도 A로 바꿔 넣으면? 당연히 어긋난다. **리뷰 범위와 댓글이 붙을 MR diff 버전은 따로 보관해야 한다.**

```text
review_range
  base: 마지막 검토 완료 SHA 또는 전체 검토 base
  head: 이번에 검토한 소스 head

mr_diff_position
  base_sha:  선택한 MR diff 버전의 base_commit_sha
  start_sha: 선택한 MR diff 버전의 start_commit_sha
  head_sha:  선택한 MR diff 버전의 head_commit_sha
```

실제 게시 직전에는 검토한 head와 짝이 맞는 diff 버전인지 확인하고 파일·줄 번호도 그 버전에 맞춘다. 만약 리뷰를 돌리는 사이에 새 push가 들어왔다면 새 diff 줄 번호에 이전 결과를 억지로 붙이면 안 된다. 최신 head를 다시 확인해 재검토로 넘기거나 검토한 커밋을 적은 요약 댓글로 남길 수 있다.

## 이전 결과를 어디에 저장할까?

규모가 크지 않다면 완료 기록과 리뷰 결과를 job artifact에 얹어 둘 수 있다. 이때 MR 파이프라인 artifact를 조회하는 ref는 `refs/merge-requests/:iid/head`다. [GitLab Job Artifacts API](https://docs.gitlab.com/api/job_artifacts/#using-branch-names-with-merge-request-pipelines)

최신 성공 파이프라인을 찾았더라도 안쪽 파일을 열어 완료 상태, 검토 head, MR 식별자, 규칙 버전까지 제대로 맞춰 봐야 한다. artifact가 만료됐거나 기록을 못 읽겠으면 그냥 전체 검토로 돌아간다. 한 가지 더 걸리는 지점이 있다. 리뷰 자체는 끝났는데 지적 사항 때문에 뒤쪽 머지 검사 작업이 실패하는 경우다. 이럴 때 전체 파이프라인 성공 여부만 보고 기록을 찾으면 이미 끝난 리뷰를 놓치게 된다.

작업이 겹쳐 돌 때도 체크포인트가 거꾸로 감기면 안 된다. C 리뷰가 먼저 끝나 저장했는데 뒤늦게 끝난 B 작업이 덮어써 버리면 기준이 도로 뒤로 간다. GitLab의 `resource_group`으로 같은 MR 작업을 직렬화할 수는 있지만 기본 처리 모드 자체가 실행 순서까지 보장해 주지는 않는다. 댓글 게시와 기록 저장 직전에 현재 head를 한 번 더 확인해서 오래된 작업이 최신 기록을 덮지 못하게 막아야 한다. [GitLab resource group](https://docs.gitlab.com/ci/resource_groups/)

체크포인트 쓰기 권한도 리뷰 결과를 저장하는 작업으로만 좁혀 둔다. MR 안에서 누구나 고칠 수 있는 파일에 적힌 SHA나 성공 표시를 그대로 믿으면 안 된다. 외부 기여 MR에 쓰기 토큰이 새지 않게 실행 권한을 나누는 건 별도 전제로 챙겨야 한다.

## 로컬 예제로 확인한 범위

위의 `review-base.sh`를 독립된 로컬 Git 저장소에서 직접 돌려 보며 몇 가지 경우를 확인했다.

| 입력 상태 | 선택할 비교 base |
| --- | --- |
| 이전 완료 기록이 없음 | MR diff base |
| A 완료 뒤 B 실패, 현재 head는 C | A |
| C까지 검토 완료, 현재 head도 C | C, 새 파일 변경 없음 |
| 현재 이력에 없는 이전 체크포인트 | MR diff base |
| 존재하지 않는 저장 SHA | MR diff base |
| `FULL_REVIEW=1` | MR diff base |
| MR base나 head가 잘못됨 | 오류로 중단 |

B에서 새로 넣은 파일이 C의 증분 목록에도 그대로 살아 있는지, 삭제 파일이나 공백·줄바꿈이 섞인 파일명도 안 깨지는지까지 점검했다. 다만 여기까지 확인한 건 로컬 Git의 범위 선택과 파일 목록 추출 단계다. 실제 Runner에서 artifact를 이어받는 흐름과 MR에 인라인 댓글을 올리는 부분은 따로 검증해야 한다.

핵심은 하나다. 체크포인트에는 어느 커밋까지 리뷰를 끝냈는지만 남긴다. 실패한 실행에서 그 값을 옮기지 않고 붙잡아 두는 것부터 챙긴 뒤 파일 범위를 좁히고 댓글 게시를 붙이면 된다.

## 함께 읽기

- [FOSSA 정리와 Astro 마이그레이션 과정에서 CI 확인하기](/posts/system-engineering/server-infra/fossa-astro6-migration/)
