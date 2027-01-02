---
title: "FOSSA dependency audit 대응과 Astro 6 마이그레이션"
published: 2026-07-04
updated: 2026-07-04
draft: false
description: "FOSSA와 pnpm audit에서 잡힌 의존성 이슈를 줄이면서 Astro 6 마이그레이션, content collection 수정, slug·이미지 경로 처리, pnpm overrides까지 손본 기록이다."
image: "./astro.svg"
tags:
  - Astro
  - FOSSA
  - pnpm
  - Security
  - Dependency
  - TypeScript
  - Migration
category: "Server & Infra"
---

`pingu52.github.io`에 FOSSA를 붙이고 나니 dependency 이슈가 꽤 많이 잡혔다.

처음엔 그냥 패키지 버전 몇 개만 올리면 끝날 줄 알았다. 근데 막상 손을 대니 Astro 6 마이그레이션에 content collection 구조 변경, slug 처리, 이미지 경로 문제까지 줄줄이 따라왔다.

## 문제 상황

FOSSA에서 걸린 이슈는 크게 두 갈래였다.

- 오래된 dependency
- vulnerability가 있는 transitive dependency

처음 FOSSA 화면을 열었을 때 수십 개의 dependency issue가 떠 있었고 로컬에서 `pnpm audit`을 돌려 봐도 취약점이 여럿 나왔다.

```bash
pnpm audit
```

경고 대부분은 직접 깐 패키지보다 몇 단계 아래에서 끌려오는 간접 의존성 쪽에서 터졌다.

```text
@swup/astro
└─ @swup/parallel-plugin
   └─ @swup/plugin
      └─ microbundle
         └─ rollup-plugin-terser
            └─ serialize-javascript
```

가령 `serialize-javascript` 경고 하나를 없애려 해도 `@swup/astro`부터 내려가며 어느 패키지가 그 버전을 물고 있는지 일일이 따라가야 했다.

## 1차 목표

첫 PR은 로컬 취약점 정리와 Astro 6 전환까지 끝내고 main에 바로 머지할 수 있는 선으로 잘랐다.

- pnpm audit 기준 취약점 제거
- Astro 6으로 dependency 업데이트
- Astro 6에서 깨지는 content API 수정
- build/check/type-check/lint 통과
- FOSSA에 남는 transitive/outdated 항목은 별도 PR로 분리

FOSSA UI에 뜨는 transitive dependency까지 한꺼번에 밀어 넣으면 PR 덩치가 너무 커진다. 일단 로컬 audit과 빌드 안정화부터 마무리하고 남은 FOSSA 항목은 후속 브랜치로 넘기기로 했다.

## dependency 업데이트

우선 주요 dependency부터 최신 범위로 올렸다.

```json
{
  "dependencies": {
    "astro": "^6.4.8",
    "@astrojs/check": "^0.9.9",
    "@astrojs/rss": "^4.0.19",
    "@astrojs/svelte": "^7.2.5",
    "@tailwindcss/vite": "^4.3.2",
    "markdown-it": "^14.3.0",
    "svelte": "^5.56.4"
  }
}
```

버전을 바꾼 뒤 lockfile을 다시 뽑았다.

```bash
pnpm install
```

근데 여기서 바로 빌드가 돌지는 않았다. Astro 6에서 content collection API가 바뀌면서 바로 깨졌다.

## Astro 6 content config 마이그레이션

원래 content collection 설정은 `src/content/config.ts`에 들어 있었다. Astro 6에서는 프로젝트 루트의 `src/content.config.ts` 형태로 옮겨야 해서 새 파일을 만들고 loader 방식으로 다시 정의했다.

```ts
import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const postsCollection = defineCollection({
  loader: glob({
    pattern: "**/[^_]*.{md,mdx}",
    base: "./src/content/posts",
  }),
  schema: z.object({
    title: z.string(),
    published: z.coerce.date(),
    updated: z.coerce.date().optional(),
    draft: z.boolean().optional().default(false),
    description: z.string().optional().default(""),
    image: z.string().optional().default(""),
    tags: z.array(z.string()).optional().default([]),
    category: z.string().optional().nullable().default(""),
    categoryPath: z.array(z.string()).optional().default([]),
    lang: z.string().optional().default(""),

    prevTitle: z.string().optional().default(""),
    prevSlug: z.string().optional().default(""),
    nextTitle: z.string().optional().default(""),
    nextSlug: z.string().optional().default(""),
  }),
});

const specCollection = defineCollection({
  loader: glob({
    pattern: "**/[^_]*.{md,mdx}",
    base: "./src/content/spec",
  }),
  schema: z.looseObject({}),
});

export const collections = {
  posts: postsCollection,
  spec: specCollection,
};
```

여기서 `spec` collection도 빠뜨리면 안 됐다. `about.astro`가 `getEntry("spec", "about")`을 쓰고 있어서 `spec` collection이 Markdown 파일을 못 읽으면 `/about` 페이지 빌드가 그대로 터졌다.

## `entry.slug` 제거 대응

Astro content entry에서 예전처럼 `entry.slug`를 바로 꺼내 쓸 수 없게 됐다. 아예 post의 slug를 직접 계산하는 helper를 따로 만들었다.

```ts
import { type CollectionEntry, getCollection } from "astro:content";

export type PostEntry = CollectionEntry<"posts">;

export function getPostSlug(post: Pick<PostEntry, "id">): string {
  return post.id.replace(/\/index$/, "").replace(/\.(md|mdx)$/, "");
}
```

기존 코드에서 `entry.slug`를 쓰던 자리는 전부 이 helper 호출로 갈아 끼웠다.

```ts
getPostSlug(entry)
```

RSS 생성 코드에 적용하면 이런 모양이 된다.

```ts
const posts = attachPrevNext(sortPostsByPublishedDesc(await getAllPosts()));

return rss({
  title: siteConfig.title,
  description: siteConfig.subtitle,
  site: context.site ?? siteConfig.site,
  items: posts.map((post) => ({
    title: post.data.title,
    pubDate: post.data.published,
    description: post.data.description || "",
    link: url(`/posts/${getPostSlug(post)}/`),
  })),
});
```

## `entry.render()` 변경

예전엔 content entry에서 바로 `entry.render()`를 불렀다.

```ts
const { Content, headings } = await entry.render();
```

Astro 6에서는 `render`를 따로 import해 넘기는 방식으로 바꿨다.

```ts
import { render } from "astro:content";

const { Content, headings } = await render(entry);
```

글 본문 페이지와 카드에서 frontmatter를 렌더링하는 쪽도 똑같이 손봤다.

## 이미지 경로 문제

이미지 경로를 뽑을 때는 블로그에 글 저장 방식이 두 가지 섞여 있는 게 걸렸다.

```text
src/content/posts/computer-science/os-architecture/ostep-45-file-integrity/index.md
src/content/posts/problem-solving/boj/10773.md
```

위는 폴더 안에 `index.md`를 두는 방식이고 아래는 파일 하나짜리 flat markdown 글이다.

여기서 `entry.id`만 보고 상위 디렉터리를 계산하면 폴더형 글은 멀쩡한데 flat 글에서는 이미지 경로가 어긋날 수 있다. 그래서 `filePath`를 먼저 확인해 실제 markdown 파일 위치에서 base path를 뽑도록 고쳤다.

```ts
export function getPostContentDir(
  post: Pick<PostEntry, "id" | "filePath">,
): string {
  const normalizedFilePath = post.filePath?.replace(/\\/g, "/");

  if (normalizedFilePath) {
    const marker = "src/content/posts/";
    const relativePath = normalizedFilePath.includes(marker)
      ? normalizedFilePath.slice(
          normalizedFilePath.indexOf(marker) + marker.length,
        )
      : normalizedFilePath.replace(/^.*content\/posts\//, "");

    const lastSlash = relativePath.lastIndexOf("/");
    return lastSlash >= 0 ? relativePath.slice(0, lastSlash + 1) : "";
  }

  return `${post.id.replace(/\/index$/, "").replace(/\.(md|mdx)$/, "")}/`;
}
```

이제 post page와 post card에서 이미지 wrapper로 넘기는 base path도 이 함수로 바꿨다.

```astro
<ImageWrapper
  src={entry.data.image}
  basePath={path.join("content/posts/", getPostContentDir(entry))}
/>
```

이렇게 정리하니 `index.md`로 묶인 글이든 `boj/*.md` 같은 단일 파일 글이든 이미지 경로가 안 꼬이고 잘 잡혔다.

## ImageWrapper 방어 코드

이미지 import가 실패했을 때 빌드가 통째로 터지는 문제도 있었다.

원래 코드는 dynamic import 대상이 없는데도 그냥 함수처럼 호출해 버려서 이런 에러가 났다.

```text
TypeError: file is not a function
```

이미지 파일을 못 찾으면 빌드를 멈추는 대신 warning만 찍고 넘어가게 고쳤다.

```ts
const file = files[normalizedPath];

if (!file) {
  console.warn(
    `\n[WARN] Image file not found: ${normalizedPath.replace("../../", "src/")}`,
  );
} else {
  img = await file();
}
```

이미지가 꼭 들어가야 하는 글이면 warning 보고 바로 고치면 된다. 임시로 이미지가 비어 있는 글 하나 때문에 전체 빌드가 막히는 일은 없어졌다.

## 남은 audit 2개 처리

패키지를 쭉 올리고 나니 `pnpm audit`에 딱 두 개만 남았다.

```text
serialize-javascript <= 7.0.2
esbuild >= 0.27.3 < 0.28.1
```

둘 다 하위 의존성 경로에서 끌려 들어온 것들이라 `pnpm.overrides`로 버전을 고정했다.

```json
{
  "pnpm": {
    "overrides": {
      "rollup-plugin-terser>serialize-javascript": "7.0.3",
      "astro>esbuild": "0.28.1"
    },
    "onlyBuiltDependencies": [
      "esbuild"
    ]
  }
}
```

설정을 넣고 다시 설치한 뒤 audit을 돌려 확인했다.

```bash
pnpm install
pnpm audit
```

## type-check 이슈

중간에 `type-check`에서도 한 번 걸렸다. 기존 스크립트가 이렇게 돼 있었다.

```json
{
  "scripts": {
    "type-check": "tsc --noEmit --isolatedDeclarations"
  }
}
```

`--isolatedDeclarations` 옵션은 export하는 값의 타입을 아주 깐깐하게 요구한다. 근데 `src/content.config.ts`는 Astro의 schema inference에 기대는 구조라 여기서 부딪혔다. `postsCollection`에 억지로 넓은 타입을 씌우면 `post.data`가 통째로 `unknown`으로 무너져 버린다.

이 블로그는 Astro 앱으로 배포하고 타입 검사 스크립트도 `--noEmit`으로 결과만 확인한다. 굳이 `--isolatedDeclarations`를 끌고 갈 이유가 없어서 빼는 쪽으로 정리했다.

```json
{
  "scripts": {
    "type-check": "tsc -p tsconfig.typecheck.json --noEmit"
  }
}
```

여기에 맞춰 별도 tsconfig 파일도 하나 뒀다.

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "isolatedDeclarations": false
  },
  "exclude": [
    "dist",
    "node_modules"
  ]
}
```

이러면 Astro content schema inference는 그대로 살리면서 일반 TypeScript 검사도 계속 돌릴 수 있다.

## 테스트 stub 문제

마지막 관문은 `pnpm test`였다. 실제 `src/utils/post-utils.ts`에는 `getPostSlug`를 분명히 export해 뒀는데 테스트를 돌리면 계속 이 에러가 떴다.

```text
The requested module '@utils/post-utils' does not provide an export named 'getPostSlug'
```

이상해서 테스트 loader가 읽는 경로를 따라가 봤더니 stub 파일로 연결돼 있었다.

```text
tests/ts-loader.mjs
└─ @utils/post-utils -> tests/stubs/post-utils.ts
```

loader가 물고 있는 `tests/stubs/post-utils.ts` 쪽에도 export를 넣어 줘야 했다.

```ts
export function getPostSlug(post: { id: string }): string {
  return post.id.replace(/\/index$/, "").replace(/\.(md|mdx)$/, "");
}
```

필요하면 이미지 경로 helper도 stub에 같이 맞춰 준다.

```ts
export function getPostContentDir(post: {
  id: string;
  filePath?: string;
}): string {
  const normalizedFilePath = post.filePath?.replace(/\\/g, "/");

  if (normalizedFilePath) {
    const marker = "src/content/posts/";
    const relativePath = normalizedFilePath.includes(marker)
      ? normalizedFilePath.slice(
          normalizedFilePath.indexOf(marker) + marker.length,
        )
      : normalizedFilePath.replace(/^.*content\/posts\//, "");

    const lastSlash = relativePath.lastIndexOf("/");
    return lastSlash >= 0 ? relativePath.slice(0, lastSlash + 1) : "";
  }

  return `${post.id.replace(/\/index$/, "").replace(/\.(md|mdx)$/, "")}/`;
}
```

테스트 코드가 틀린 건 아니고 production code가 바뀐 걸 stub이 못 따라온 상황이었다. 테스트를 걷어내기보다 stub 쪽을 맞춰 주는 게 맞았다.

## 최종 검증

마지막으로 이 명령들을 순서대로 쭉 돌렸다.

```bash
pnpm lint:ci
pnpm check
pnpm type-check
pnpm build
pnpm audit
pnpm test
```

의존성 버전과 프레임워크 API를 같이 건드린 작업이라 `pnpm audit`으로 취약점을 확인하는 것과 별개로 사이트를 빌드해 본문과 카드가 제대로 렌더링되는지도 점검해야 했다.

## PR 범위 분리

여기까지 마쳐도 FOSSA 화면에는 transitive dependency 항목이 남을 수 있다. 특히 `ansi-regex`, `brace-expansion`, `commander`, `cssnano`처럼 여러 하위 패키지에서 걸려 들어오는 것들은 override로 억지 고정하다가 lockfile이 크게 흔들릴 수 있다.

그래서 이번 PR 범위는 여기까지만 잘랐다.

- Astro 6 migration
- local audit cleanup
- build/check/type-check/lint/test 안정화

FOSSA UI에 남은 목록은 별도 브랜치를 따서 따로 손보기로 했다.

```bash
git checkout main
git pull
git checkout -b chore/fossa-transitive-cleanup
```

이렇게 나눠 두면 1차 PR은 깔끔하게 리뷰하고 넘길 수 있고 2차 PR에서는 FOSSA 항목만 따로 파고들면 된다.

## 정리

- Astro 6 migration
- content collection 수정
- slug/image path 수정
- pnpm overrides
- type-check script 조정
- test stub 수정

처음엔 FOSSA 이슈 몇 개 줄여 보려고 시작했는데 결국 블로그 빌드 파이프라인 전체를 한 바퀴 훑고 점검한 셈이 됐다.

다음에도 헷갈리지 않게 세 가지만 짚어 둔다.

1. transitive vulnerability는 override 경로를 정확히 적어야 먹힌다.
2. Astro content config에서 schema inference를 깨면 post.data 타입이 unknown으로 무너진다.
3. 테스트가 alias나 stub을 물고 있으면 실제 코드 export만 고쳐서는 안 끝난다.

이번 PR부터 main에 먼저 머지해 두고 FOSSA에 남은 transitive/outdated 항목은 후속 PR에서 따로 정리할 예정이다.
