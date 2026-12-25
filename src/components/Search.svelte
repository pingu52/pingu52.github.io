<script lang="ts">
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import Icon from "@iconify/svelte";
import { url } from "@utils/url-utils.ts";
import { onMount } from "svelte";
import type { SearchResult } from "@/global";

let keywordDesktop = "";
let keywordMobile = "";
let result: SearchResult[] = [];
let isSearching = false;
let pagefindLoaded = false;
let initialized = false;
let mobilePanelOpen = false;
let lastFocus: HTMLElement | null = null;
let searchedKeyword = ""; // keyword that `result` belongs to
let latestSearch = 0;
let searchTimer: ReturnType<typeof setTimeout> | undefined;

const fakeResult: SearchResult[] = [
	{
		url: url("/"),
		meta: {
			title: "This Is a Fake Search Result",
		},
		excerpt:
			"Because the search cannot work in the <mark>dev</mark> environment.",
	},
	{
		url: url("/"),
		meta: {
			title: "If You Want to Test the Search",
		},
		excerpt: "Try running <mark>npm build && npm preview</mark> instead.",
	},
];

const getFocusableElements = (root: HTMLElement): HTMLElement[] => {
	const selectors = [
		"a[href]",
		"button:not([disabled])",
		"input:not([disabled])",
		"select:not([disabled])",
		"textarea:not([disabled])",
		'[tabindex]:not([tabindex="-1"])',
	];
	return Array.from(
		root.querySelectorAll<HTMLElement>(selectors.join(",")),
	).filter(
		(el) =>
			!el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true",
	);
};

const setMobilePanelOpen = (open: boolean): void => {
	const panel = document.getElementById("search-panel") as HTMLElement | null;
	if (!panel) return;

	mobilePanelOpen = open;

	if (open) {
		lastFocus =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		panel.classList.remove("float-panel-closed");
		panel.setAttribute("aria-hidden", "false");
		panel.removeAttribute("inert");
		requestAnimationFrame(() => {
			const input = document.getElementById(
				"search-input-mobile",
			) as HTMLInputElement | null;
			input?.focus();
		});
	} else {
		panel.classList.add("float-panel-closed");
		panel.setAttribute("aria-hidden", "true");
		panel.setAttribute("inert", "");
		lastFocus?.focus();
		lastFocus = null;
	}
};

const togglePanel = () => {
	setMobilePanelOpen(!mobilePanelOpen);
};

const setPanelVisibility = (show: boolean, isDesktop: boolean): void => {
	const panel = document.getElementById("search-panel");
	if (!panel || !isDesktop) return;

	if (show) {
		panel.classList.remove("float-panel-closed");
		panel.setAttribute("aria-hidden", "false");
		panel.removeAttribute("inert");
	} else {
		panel.classList.add("float-panel-closed");
		panel.setAttribute("aria-hidden", "true");
		panel.setAttribute("inert", "");
	}
};

// Drop the pending and in-flight searches so they cannot reopen the panel.
const cancelSearch = (): void => {
	clearTimeout(searchTimer);
	latestSearch++;
	isSearching = false;
};

const closePanel = (): void => {
	cancelSearch();
	if (mobilePanelOpen) {
		setMobilePanelOpen(false);
	} else {
		setPanelVisibility(false, true);
	}
};

const onResultClick = (e: MouseEvent): void => {
	if (e.metaKey || e.ctrlKey || e.shiftKey) return; // opens in a new tab/window
	closePanel();
};

const queueSearch = (keyword: string, isDesktop: boolean): void => {
	cancelSearch();
	searchTimer = setTimeout(
		() => search(keyword, isDesktop),
		keyword.trim() ? 200 : 0,
	);
};

const search = async (keyword: string, isDesktop: boolean): Promise<void> => {
	cancelSearch();
	const current = latestSearch;

	if (!keyword.trim()) {
		setPanelVisibility(false, isDesktop);
		result = [];
		searchedKeyword = "";
		return;
	}

	if (!initialized) {
		return;
	}

	isSearching = true;

	try {
		let searchResults: SearchResult[] = [];

		if (import.meta.env.PROD && pagefindLoaded && window.pagefind) {
			const response = await window.pagefind.search(keyword);
			searchResults = await Promise.all(
				response.results.map((item) => item.data()),
			);
		} else if (import.meta.env.DEV) {
			searchResults = fakeResult;
		} else {
			searchResults = [];
			console.error("Pagefind is not available in production environment.");
		}

		if (current !== latestSearch) return; // a newer search has started
		result = searchResults;
		searchedKeyword = keyword;
		setPanelVisibility(true, isDesktop);
	} catch (error) {
		console.error("Search error:", error);
		if (current !== latestSearch) return;
		result = [];
		searchedKeyword = "";
		setPanelVisibility(false, isDesktop);
	} finally {
		if (current === latestSearch) isSearching = false;
	}
};

onMount(() => {
	const panel = document.getElementById("search-panel") as HTMLElement | null;
	if (panel) {
		panel.setAttribute("aria-hidden", "true");
		panel.setAttribute("inert", "");
	}

	const onDocumentKeydown = (e: KeyboardEvent) => {
		if (e.key === "Escape") cancelSearch();
		if (
			e.key === "Escape" &&
			panel &&
			!panel.classList.contains("float-panel-closed")
		) {
			e.preventDefault();
			if (!mobilePanelOpen && panel.contains(document.activeElement)) {
				document.getElementById("search-input-desktop")?.focus();
			}
			closePanel();
			return;
		}
		if (!mobilePanelOpen) return;
		if (e.key === "Tab" && panel) {
			const focusables = getFocusableElements(panel);
			if (focusables.length === 0) return;
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			if (e.shiftKey && document.activeElement === first) {
				e.preventDefault();
				last.focus();
			} else if (!e.shiftKey && document.activeElement === last) {
				e.preventDefault();
				first.focus();
			}
		}
	};

	const onDocumentPointerDown = (e: PointerEvent) => {
		if (!mobilePanelOpen) return;
		const target = e.target as Node | null;
		const btn = document.getElementById("search-switch");
		if (!panel || !target) return;
		if (panel.contains(target) || btn?.contains(target)) return;
		setMobilePanelOpen(false);
	};

	document.addEventListener("keydown", onDocumentKeydown);
	document.addEventListener("pointerdown", onDocumentPointerDown, true);

	const initializeSearch = () => {
		initialized = true;
		pagefindLoaded =
			typeof window !== "undefined" &&
			!!window.pagefind &&
			typeof window.pagefind.search === "function";
		console.log("Pagefind status on init:", pagefindLoaded);
		if (keywordDesktop) search(keywordDesktop, true);
		if (keywordMobile) search(keywordMobile, false);
	};

	if (import.meta.env.DEV) {
		console.log(
			"Pagefind is not available in development mode. Using mock data.",
		);
		initializeSearch();
	} else {
		document.addEventListener("pagefindready", () => {
			console.log("Pagefind ready event received.");
			initializeSearch();
		});
		document.addEventListener("pagefindloaderror", () => {
			console.warn(
				"Pagefind load error event received. Search functionality will be limited.",
			);
			initializeSearch(); // Initialize with pagefindLoaded as false
		});

		// Fallback in case events are not caught or pagefind is already loaded by the time this script runs
		setTimeout(() => {
			if (!initialized) {
				console.log("Fallback: Initializing search after timeout.");
				initializeSearch();
			}
		}, 2000); // Adjust timeout as needed
	}

	return () => {
		document.removeEventListener("keydown", onDocumentKeydown);
		document.removeEventListener("pointerdown", onDocumentPointerDown, true);
	};
});
</script>

<!-- search bar for desktop view -->
<div id="search-bar" class="hidden lg:flex transition-all items-center h-11 mr-2 rounded-lg
      bg-black/[0.04] hover:bg-black/[0.06] focus-within:bg-black/[0.06]
      dark:bg-white/5 dark:hover:bg-white/10 dark:focus-within:bg-white/10
">
    <Icon icon="material-symbols:search" class="absolute text-[1.25rem] pointer-events-none ml-3 transition my-auto text-black/30 dark:text-white/30"></Icon>
    <input id="search-input-desktop" placeholder="{i18n(I18nKey.search)}" bind:value={keywordDesktop} on:input={() => queueSearch(keywordDesktop, true)} on:focus={() => search(keywordDesktop, true)}
           class="transition-all pl-10 text-sm bg-transparent outline-0
         h-full w-40 active:w-60 focus:w-60 text-black/50 dark:text-white/50"
    >
</div>

<!-- toggle btn for phone/tablet view -->
<button
	type="button"
	on:click={togglePanel}
	aria-label="Search"
	aria-controls="search-panel"
	aria-expanded={mobilePanelOpen}
	id="search-switch"
        class="btn-plain scale-animation lg:!hidden rounded-lg w-11 h-11 active:scale-90">
    <Icon icon="material-symbols:search" class="text-[1.25rem]"></Icon>
</button>

<!-- search panel -->
<div
	id="search-panel"
	role="dialog"
	aria-label="Search"
	aria-hidden="true"
	tabindex="-1"
	inert
	class="float-panel float-panel-closed search-panel absolute md:w-[30rem]
top-20 left-4 md:left-[unset] right-4 shadow-2xl rounded-2xl p-2">

	<p id="search-status" class="sr-only" aria-live="polite">
		{isSearching ? "Searching" : result.length ? `${result.length} results` : searchedKeyword ? "검색 결과가 없습니다." : ""}
	</p>

    <!-- search bar inside panel for phone/tablet -->
    <div id="search-bar-inside" class="flex relative lg:hidden transition-all items-center h-11 rounded-xl
      bg-black/[0.04] hover:bg-black/[0.06] focus-within:bg-black/[0.06]
      dark:bg-white/5 dark:hover:bg-white/10 dark:focus-within:bg-white/10
  ">
        <Icon icon="material-symbols:search" class="absolute text-[1.25rem] pointer-events-none ml-3 transition my-auto text-black/30 dark:text-white/30"></Icon>
		<input id="search-input-mobile" placeholder={i18n(I18nKey.search)} bind:value={keywordMobile} on:input={() => queueSearch(keywordMobile, false)}
               class="pl-10 absolute inset-0 text-sm bg-transparent outline-0
               focus:w-60 text-black/50 dark:text-white/50"
        >
    </div>

    <!-- search results -->
    {#if searchedKeyword && result.length === 0}
        <p class="px-3 py-2 text-sm text-50">'{searchedKeyword}'에 대한 검색 결과가 없습니다.</p>
    {/if}
    {#each result as item}
        <a href={item.url} on:click={onResultClick}
           class="transition first-of-type:mt-2 lg:first-of-type:mt-0 group block
       rounded-xl text-lg px-3 py-2 hover:bg-[var(--btn-plain-bg-hover)] active:bg-[var(--btn-plain-bg-active)]">
            <div class="transition text-90 inline-flex font-bold group-hover:text-[var(--primary)]">
                {item.meta.title}<Icon icon="fa6-solid:chevron-right" class="transition text-[0.75rem] translate-x-1 my-auto text-[var(--primary)]"></Icon>
            </div>
            <div class="transition text-sm text-50">
                {@html item.excerpt}
            </div>
        </a>
    {/each}
</div>

<style>
  input:focus {
    outline: 0;
  }
  .search-panel {
    max-height: calc(100vh - 100px);
    overflow-y: auto;
  }
</style>
