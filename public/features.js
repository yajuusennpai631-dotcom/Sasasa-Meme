const toolbar = document.querySelector(".toolbar");
const form = document.querySelector("#upload-form");
const grid = document.querySelector("#gallery-grid");
const collectionSwitch = document.querySelector("#collection-switch");
const filter = { category: "", tag: "", poster: "" };
const originalFetch = window.fetch.bind(window);
const categories = ["画像ネタ", "動画ネタ", "日常", "学校", "その他"];

const categoryFilter = document.createElement("select");
categoryFilter.className = "text-input toolbar-select";
categoryFilter.setAttribute("aria-label", "カテゴリ");
categoryFilter.add(new Option("全カテゴリ", ""));
categories.forEach(value => categoryFilter.add(new Option(value, value)));
const tagFilter = document.createElement("input");
tagFilter.className = "text-input toolbar-select";
tagFilter.placeholder = "タグで絞り込み";
tagFilter.maxLength = 30;
const posterFilter = document.createElement("input");
posterFilter.className = "text-input toolbar-select";
posterFilter.placeholder = "投稿者IDで絞り込み";
posterFilter.maxLength = 40;
toolbar.append(categoryFilter, tagFilter, posterFilter);

const categoryLabel = document.createElement("label");
categoryLabel.className = "field-label";
categoryLabel.htmlFor = "post-category";
categoryLabel.textContent = "カテゴリ";
const categoryInput = document.createElement("select");
categoryInput.id = "post-category";
categoryInput.name = "category";
categoryInput.className = "text-input";
categories.forEach(value => categoryInput.add(new Option(value, value)));
form.querySelector("#title").before(categoryLabel, categoryInput);
const tagsLabel = document.createElement("label");
tagsLabel.className = "field-label";
tagsLabel.htmlFor = "post-tags";
tagsLabel.textContent = "タグ（カンマ区切り・10個まで）";
const tagsInput = document.createElement("input");
tagsInput.id = "post-tags";
tagsInput.name = "tags";
tagsInput.className = "text-input";
tagsInput.maxLength = 300;
tagsInput.placeholder = "例：日常, おもしろ, 学校";
form.querySelector("#description").before(tagsLabel, tagsInput);

const daily = document.createElement("section");
daily.className = "today-section";
daily.innerHTML = '<div><p class="eyebrow">DAILY PICK</p><h2>今日のミーム</h2><p>日替わりで投稿を紹介します。</p></div><div id="today-content">読み込み中…</div>';
document.querySelector(".hero").after(daily);

window.fetch = (input, init) => {
  if (typeof input === "string") {
    const url = new URL(input, location.origin);
    if (url.pathname === "/api/memes") {
      if (filter.category) url.searchParams.set("category", filter.category);
      if (filter.tag) url.searchParams.set("tag", filter.tag);
      if (filter.poster) url.searchParams.set("poster", filter.poster);
      input = url.href;
    }
  }
  return originalFetch(input, init);
};

function refreshFilters() {
  filter.category = categoryFilter.value;
  filter.tag = tagFilter.value.trim().replace(/^#/, "");
  filter.poster = posterFilter.value.trim().toUpperCase();
  document.querySelector("#search-input").dispatchEvent(new Event("input", { bubbles: true }));
}
categoryFilter.addEventListener("change", refreshFilters);
tagFilter.addEventListener("change", refreshFilters);
posterFilter.addEventListener("change", refreshFilters);

async function showDailyPick() {
  const target = document.querySelector("#today-content");
  try {
    const response = await originalFetch("/api/memes/today?collection=" + collectionSwitch.value);
    const data = await response.json();
    target.replaceChildren();
    if (!data.item) { target.textContent = "まだ投稿がありません。"; return; }
    const item = data.item;
    const link = document.createElement("a");
    link.className = "today-card";
    link.href = "/meme/" + encodeURIComponent(item.id) + "?collection=" + collectionSwitch.value;
    const media = document.createElement(item.media_type === "video" ? "video" : "img");
    media.src = item.url;
    if (media.tagName === "VIDEO") { media.muted = true; media.preload = "metadata"; }
    else media.alt = item.title;
    const title = document.createElement("strong");
    title.textContent = item.title;
    const meta = document.createElement("span");
    meta.textContent = (item.category || "その他") + " · " + (item.posterId || "旧投稿");
    link.append(media, title, meta);
    target.append(link);
  } catch { target.textContent = "今日のミームを読み込めませんでした。"; }
}

const observer = new MutationObserver(records => {
  for (const record of records) for (const card of record.addedNodes) {
    if (!(card instanceof HTMLElement) || !card.classList.contains("meme-card") || card.dataset.featured) continue;
    card.dataset.featured = "1";
    const info = card.querySelector(".card-info");
    const author = card.querySelector(".poster-id");
    if (author) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "poster-filter-button";
      button.textContent = author.textContent;
      button.addEventListener("click", event => {
        event.stopPropagation();
        posterFilter.value = author.textContent.replace("投稿者ID：", "").trim();
        refreshFilters();
      });
      author.replaceWith(button);
    }
    const category = document.createElement("span");
    category.className = "meme-category";
    category.textContent = card.dataset.category || "その他";
    info.prepend(category);
    for (const tag of JSON.parse(card.dataset.tags || "[]")) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "tag-chip";
      chip.textContent = "#" + tag;
      chip.addEventListener("click", event => {
        event.stopPropagation();
        tagFilter.value = tag;
        refreshFilters();
      });
      info.append(chip);
    }
  }
});
observer.observe(grid, { childList: true });
collectionSwitch.addEventListener("change", () => {
  categoryFilter.value = "";
  tagFilter.value = "";
  posterFilter.value = "";
  filter.category = filter.tag = filter.poster = "";
  showDailyPick();
});
showDailyPick();
