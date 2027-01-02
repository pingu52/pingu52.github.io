---
title: "Astro 7과 pnpm 11로 블로그 의존성 정리하기"
description: "FOSSA와 pnpm audit 이슈를 줄이려고 Astro 7과 pnpm 11로 올리면서 만난 문제들을 정리했다."
published: 2026-07-04 17:00:00
updated: 2026-07-04 17:00:00
draft: false
image: "./astro-logo.svg"
tags:
  - Astro
  - pnpm
  - FOSSA
  - Dependency
  - Troubleshooting
category: "Server & Infra"
---

시작은 FOSSA였다. 처음에는 그냥 취약한 패키지 몇 개만 버전 올리면 끝날 줄 알았는데 막상 까 보니 직접 의존성보다 transitive dependency가 훨씬 많았다.

`pnpm audit` 기준으로는 취약점을 다 털어 낼 수 있었지만 FOSSA 화면에는 오래된 하위 의존성들이 여전히 남아 있었다. 특히 `ansi-regex`, `chalk`, `commander`, `cssnano`, `ejs`, `entities` 같은 패키지들이 계속 걸렸다.

그래서 블로그 뼈대인 Astro를 7로 올리고 패키지 관리자인 pnpm도 11로 올려서 의존성 트리를 정리했다.

## 목표

- Astro 6 → Astro 7 업그레이드
- pnpm 10 → pnpm 11 업그레이드
- pnpm audit 취약점 0개 유지
- FOSSA transitive dependency 이슈 감소
- 기존 블로그 동작과 페이지 전환 효과 유지

다만 작업 범위를 너무 크게 벌리지는 않기로 했다. `@swup/astro`를 빼 버리면 FOSSA에 남은 오래된 transitive dependency가 확 줄어들 수 있지만 지금 블로그의 페이지 전환 애니메이션이 달라질 수 있다. 그래서 이번 PR에서는 `@swup/astro`를 그대로 두고 Astro 7과 pnpm 11 업그레이드까지만 끊어서 처리했다.

우선 브랜치부터 따로 땄다.

```bash
git checkout main
git pull
git checkout -b chore/upgrade-astro-7
```

## Astro 7로 올리기

먼저 Astro와 관련 패키지들부터 올렸다.

```bash
pnpm up astro@latest \
  @astrojs/svelte@latest \
  @astrojs/rss@latest \
  @astrojs/sitemap@latest \
  @astrojs/check@latest \
  @astrojs/ts-plugin@latest
```

코드 하이라이팅·수식·이미지 처리 쪽 패키지도 같이 최신으로 올렸다.

```bash
pnpm up @expressive-code/core@latest \
  @expressive-code/plugin-collapsible-sections@latest \
  @expressive-code/plugin-line-numbers@latest \
  astro-expressive-code@latest \
  katex@latest \
  sharp@latest \
  @tailwindcss/typography@latest
```

TypeScript도 `6.x`가 보이긴 했는데 이번에는 건드리지 않았다. Astro 7과 pnpm 11만으로도 이미 변경 폭이 꽤 컸고 여기에 TypeScript major update까지 얹으면 문제가 터졌을 때 어디서 꼬였는지 갈라내기 어려워진다.

## `@astrojs/markdown-remark` 명시 추가

Astro 7로 올리고 `pnpm check`를 돌렸더니 바로 Markdown 설정 에러가 떴다.

```text
`markdown.remarkPlugins`, `markdown.rehypePlugins`, and `markdown.remarkRehype` run on the `unified` processor from `@astrojs/markdown-remark`, which is no longer installed by default now that Starlight is the default Markdown processor.
```

기존 `astro.config.mjs`에서 Markdown pipeline을 직접 엮어 쓰고 있었다.

```js
markdown: {
  remarkPlugins: [...],
  rehypePlugins: [...],
}
```

내 블로그는 `remark-math`, `rehype-katex`, `remark-directive`, `rehype-slug`, `rehype-autolink-headings` 같은 플러그인을 여럿 쓴다. 이걸 Astro 7의 새 방식으로 한 번에 갈아엎으면 작업 범위가 너무 커진다. 일단 기존 Markdown pipeline을 그대로 살리는 쪽으로 잡았다.

```bash
pnpm add @astrojs/markdown-remark@latest
```

패키지를 명시적으로 깔아 주면 기존 `remarkPlugins`, `rehypePlugins` 설정이 계속 돌아간다. 물론 Astro가 이 방식은 deprecated라며 경고는 띄운다.

```text
[astro] `markdown.remarkPlugins`, `markdown.rehypePlugins`, and `markdown.remarkRehype` are deprecated.
```

이 경고는 이번 PR에서 손대지 않았다. Markdown pipeline을 `unified({...})` 방식으로 옮기는 건 별도 PR로 빼서 처리하는 편이 낫다.

## Astro 7 빌드에서 터진 문법 오류

그다음 `pnpm build`를 돌렸는데 이번엔 이런 에러가 터졌다.

```text
[CompilerError] Unterminated regular expression
Location:
src/pages/posts/[...slug].astro:97:9
```

메시지만 보면 정규식 문제인가 싶은데 막상 열어 보니 Astro 컴포넌트의 조건부 렌더링 문법이 원인이었다. 문제가 된 코드는 이랬다.

```astro
{licenseConfig.enable && <License title={entry.data.title} slug={getPostSlug(entry)} pubDate={entry.data.published} class="mb-6 rounded-xl license-container onload-animation" />
```

끝에 `}`가 하나 빠져 있었다. Astro 7 compiler가 이 부분을 전보다 엄격하게 파싱하면서 뒤쪽 `</div>`를 엉뚱하게 읽었고 그 바람에 `Unterminated regular expression` 에러가 났다.

괄호로 깔끔하게 감싸서 고쳤다.

```astro
{
  licenseConfig.enable && (
    <License
      title={entry.data.title}
      slug={getPostSlug(entry)}
      pubDate={entry.data.published}
      class="mb-6 rounded-xl license-container onload-animation"
    />
  )
}
```

이미지 커버 조건부 렌더링도 똑같은 형태로 맞춰 뒀다.

```astro
{
  entry.data.image && (
    <ImageWrapper
      id="post-cover"
      src={entry.data.image}
      basePath={path.join("content/posts/", getPostContentDir(entry))}
      class="mb-8 rounded-xl banner-container onload-animation"
    />
  )
}
```

이렇게 괄호를 명시해 두면 Astro parser가 훨씬 안정적으로 읽는다.

## pnpm 11로 올리기

Astro 7을 마무리하고 pnpm도 11로 올렸다.

```bash
corepack enable
corepack prepare pnpm@11.9.0 --activate
pnpm -v
```

올라간 버전부터 확인했다.

```text
11.9.0
```

`package.json`에 적힌 package manager 버전도 같이 맞춰 뒀다.

```bash
pnpm pkg set packageManager=pnpm@11.9.0
```

## pnpm 설정 위치 변경

pnpm 11로 올리자마자 경고가 하나 떴다.

```text
WARN The "pnpm" field in package.json is no longer read by pnpm.
The following keys were ignored: "pnpm.overrides", "pnpm.onlyBuiltDependencies".
```

원래 `package.json` 안에 이렇게 pnpm 설정을 넣어 두고 썼다.

```json
"pnpm": {
  "overrides": {
    "rollup-plugin-terser>serialize-javascript": "7.0.7",
    "astro>esbuild": "0.28.1"
  },
  "onlyBuiltDependencies": [
    "esbuild"
  ]
}
```

근데 pnpm 11부터는 이 필드를 아예 안 읽는다. 루트에 `pnpm-workspace.yaml`을 새로 만들고 설정을 그쪽으로 옮겼다.

```yaml
packages:
  - .

overrides:
  rollup-plugin-terser>serialize-javascript: 7.0.7

allowBuilds:
  esbuild: true
```

이 버전에서는 빌드 스크립트를 허용할 패키지를 `allowBuilds` 아래에 적으면 된다.

## minimum release age 정책에 걸린 경우

pnpm 11에서 `pnpm install`을 돌렸더니 처음에는 supply-chain policy 에러에 걸렸다.

```text
[ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION]
11 lockfile entries failed verification
```

`@clack/*`, `shiki`, `@shikijs/*`, `p-queue` 같은 패키지들이 너무 최근에 publish돼서 minimum release age 정책에 막힌 거다.

이럴 때는 lockfile을 한 번 정리하고 다시 설치하면 된다.

```bash
pnpm clean --lockfile
pnpm install
```

다시 돌려 보니 깔끔하게 통과했다.

```bash
✓ Lockfile passes supply-chain policies
Done in 2.6s using pnpm v11.9.0
```

당장은 좀 귀찮아 보여도 supply-chain 공격을 막으려는 장치다. 바로 우회하기보다는 lockfile을 새로 풀거나 시간을 좀 두고 다시 설치하는 쪽이 더 안전하다.

## esbuild build script 승인

그다음에 걸린 건 이 에러다.

```text
[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: esbuild@0.28.1
```

pnpm 11에서는 dependency의 build script 실행을 전보다 훨씬 엄격하게 챙긴다. `esbuild`는 설치 뒤에 바이너리를 준비해야 해서 실행을 허용해 줘야 한다.

그래서 `pnpm-workspace.yaml`에 허용 항목을 넣어 뒀다.

```yaml
allowBuilds:
  esbuild: true
```

다시 설치를 돌리니 문제없이 넘어갔다.

```bash
pnpm install
```

## 취약 버전 확인

이번 작업에서 유독 신경 써서 본 패키지는 `serialize-javascript`와 `esbuild`다. 이전 audit에서 딱 이 둘이 계속 걸려 있었다.

실제 설치된 버전을 `pnpm why`로 까 봤다.

```bash
pnpm why serialize-javascript
pnpm why esbuild
```

뽑아 보니 버전이 이렇게 잡혔다.

```text
serialize-javascript@7.0.7
```

```text
esbuild@0.28.1
```

기존 취약 범위는 이랬다.

```text
serialize-javascript <= 7.0.2
esbuild >=0.27.3 <0.28.1
```

둘 다 취약 범위를 벗어난 patched version이다. 마지막으로 audit도 돌려 봤다.

```bash
pnpm audit
```

```text
No known vulnerabilities found
```

깔끔하게 통과했다.

## 왜 `@swup/astro`는 유지했나

FOSSA에 계속 뜨는 오래된 transitive dependency를 역추적해 보면 상당수가 `@swup/astro` 쪽에서 내려온다. 대표적인 경로가 이렇다.

```text
@swup/astro
└─ @swup/parallel-plugin
   └─ @swup/plugin
      └─ microbundle
         ├─ rollup-plugin-postcss
         ├─ cssnano
         ├─ ejs
         ├─ chalk
         └─ rollup-plugin-terser
```

`chalk`, `cssnano`, `ejs`, `commander`, `rollup-plugin-terser` 같은 오래된 패키지들이 전부 `swup → microbundle` 체인을 타고 딸려 들어오는 구조다.

처음에는 `@swup/astro`를 아예 걷어 내고 Astro 내장 View Transitions로 갈아타는 쪽도 생각해 봤다. 근데 그렇게 바꾸면 지금 블로그의 페이지 전환 애니메이션 느낌이 달라질 수 있다. 이번 PR은 Astro 7과 pnpm 11 업그레이드가 목적이었으니 UX까지 건드리는 swup 제거는 뺐다.

이번 PR에서 한 일과 안 한 일을 따로 정리해 뒀다.

이번 PR에서 한 것:

- Astro 7 업그레이드
- pnpm 11 업그레이드
- audit 취약점 0개 유지
- pnpm 설정 이전
- Astro 7 compiler 대응

이번 PR에서 하지 않은 것:

- @swup/astro 제거
- Astro ClientRouter 전환
- FOSSA transitive dependency 전체 제거
- TypeScript 6 업그레이드

## 최종 검증

마무리로 검증 명령을 한 바퀴 다 돌렸다.

```bash
pnpm lint:ci
pnpm check
pnpm type-check
pnpm build
pnpm audit
```

문제가 됐던 패키지 경로들도 다시 짚어 봤다.

```bash
pnpm why rollup-plugin-terser
pnpm why serialize-javascript
pnpm why esbuild
```

`rollup-plugin-terser`는 여전히 `@swup/astro` 체인 밑에 걸려 있다.

```text
rollup-plugin-terser@7.0.2
└─ microbundle@0.15.1
   └─ @swup/plugin@3.0.1
      └─ @swup/astro@1.8.0
```

그래도 `serialize-javascript`는 patched version으로 올라갔다.

```text
serialize-javascript@7.0.7
```

`esbuild` 역시 patched version으로 맞춰졌다.

```text
esbuild@0.28.1
```

## 정리

이번에 제대로 체감한 건 dependency cleanup이 그냥 `pnpm up` 한 번 친다고 끝나는 일이 아니라는 점이다.

`pnpm audit`은 보안 취약점 위주로 잡아내고 FOSSA는 outdated transitive dependency까지 훨씬 넓게 훑는다. 그래서 audit이 0이어도 FOSSA 쪽에는 이슈가 남아 있을 수 있다.

그리고 transitive dependency를 줄이려면 결국 부모 패키지를 뜯어봐야 한다.

```bash
pnpm why chalk
pnpm why cssnano
pnpm why ejs
pnpm why commander
```

이렇게 실제 경로를 타고 올라가 보면 문제가 어느 패키지 체인에서 터지는지 한눈에 보인다. 이번에는 꽤 많은 경로가 `@swup/astro → microbundle`로 모였다.

근데 막상 해 보니 dependency cleanup 자체보다 변경 범위를 어디서 자를지가 더 중요했다. `@swup/astro`를 빼 버리면 dependency tree는 더 깨끗해질 수 있지만 페이지 전환 UX가 달라진다. 그래서 이번에는 Astro 7과 pnpm 11까지만 끊고 swup을 뺄지 말지는 나중에 별도 작업으로 넘겨 뒀다.

Astro 7과 pnpm 11로 옮긴 뒤 최종 상태는 이 정도다.

- Astro 7 적용 완료
- pnpm 11 적용 완료
- pnpm audit 취약점 0개
- 기존 페이지 전환 유지
- FOSSA에 남은 swup 계열 transitive dependency는 별도 확인 대상으로 분리
