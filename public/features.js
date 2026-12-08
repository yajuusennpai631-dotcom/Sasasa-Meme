(() => {
const toolbar = document.querySelector(".toolbar");
const form = document.querySelector("#upload-form");
const grid = document.querySelector("#gallery-grid");
const collectionSwitch = document.querySelector("#collection-switch");
const filter = { category: "", tag: "", poster: "", album: "" };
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
const albumFilter = document.createElement("select");
albumFilter.className = "text-input toolbar-select";
albumFilter.setAttribute("aria-label", "アルバム");
albumFilter.add(new Option("全アルバム", ""));
toolbar.append(categoryFilter, tagFilter, posterFilter, albumFilter);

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
const albumLabel = document.createElement("label");
albumLabel.className = "field-label"; albumLabel.htmlFor = "post-album"; albumLabel.textContent = "アルバム（任意）";
const albumInput = document.createElement("input");
albumInput.id = "post-album"; albumInput.name = "album"; albumInput.className = "text-input"; albumInput.maxLength = 40; albumInput.placeholder = "例：文化祭・日常";
form.querySelector("#title").before(albumLabel, albumInput);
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
      if (filter.album) url.searchParams.set("album", filter.album);
      input = url.href;
    }
  }
  return originalFetch(input, init);
};

function refreshFilters() {
  filter.category = categoryFilter.value;
  filter.tag = tagFilter.value.trim().replace(/^#/, "");
  filter.poster = posterFilter.value.trim().toUpperCase();
  filter.album = albumFilter.value;
  document.querySelector("#search-input").dispatchEvent(new Event("input", { bubbles: true }));
}
categoryFilter.addEventListener("change", refreshFilters);
tagFilter.addEventListener("change", refreshFilters);
posterFilter.addEventListener("change", refreshFilters);
albumFilter.addEventListener("change", refreshFilters);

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
  albumFilter.value = "";
  filter.category = filter.tag = filter.poster = filter.album = "";
  document.querySelector("#search-input").dispatchEvent(new Event("input", { bubbles: true }));
  showDailyPick();
});
showDailyPick();


async function loadAlbums() {
  try {
    const response = await originalFetch("/api/albums?collection=" + collectionSwitch.value);
    const data = await response.json();
    const selected = albumFilter.value;
    albumFilter.replaceChildren(new Option("全アルバム", ""));
    for (const album of data.albums || []) albumFilter.add(new Option(album.album + " (" + album.count + ")", album.album));
    albumFilter.value = selected;
  } catch {}
}

const ranking = document.createElement("section");
ranking.className = "ranking-section";
ranking.innerHTML = '<div class="ranking-heading"><div><p class="eyebrow">POPULAR</p><h2>人気ランキング</h2></div><select id="ranking-period" class="text-input"><option value="day">今日</option><option value="week" selected>週間</option><option value="month">月間</option></select></div><ol id="ranking-items" class="ranking-items"><li>読み込み中…</li></ol>';
daily.after(ranking);

async function loadRanking() {
  const period = document.querySelector("#ranking-period").value;
  const target = document.querySelector("#ranking-items");
  try {
    const response = await originalFetch("/api/memes/ranking?collection=" + collectionSwitch.value + "&period=" + period);
    const data = await response.json();
    target.replaceChildren();
    if (!data.items?.length) { target.textContent = "まだランキング対象の投稿がありません。"; return; }
    for (const item of data.items.slice(0, 10)) {
      const link = document.createElement("a");
      link.href = "/meme/" + encodeURIComponent(item.id) + (collectionSwitch.value === "craft" ? "?collection=craft" : "");
      const title = document.createElement("strong"); title.textContent = item.title;
      const count = document.createElement("span"); count.textContent = "★ " + item.reactions;
      link.append(title, count);
      const li = document.createElement("li"); li.append(link); target.append(li);
    }
  } catch { target.textContent = "ランキングを読み込めませんでした。"; }
}
document.querySelector("#ranking-period").addEventListener("change", loadRanking);

const draftKey = "sasa-meme-draft-v1";
const draftFields = ["#title", "#description", "#post-category", "#post-tags", "#post-album"];
try {
  const draft = JSON.parse(localStorage.getItem(draftKey) || "{}");
  for (const selector of draftFields) {
    const field = document.querySelector(selector);
    if (field && typeof draft[selector] === "string" && !field.value) field.value = draft[selector];
    field?.addEventListener("input", () => {
      const value = {};
      for (const key of draftFields) value[key] = document.querySelector(key)?.value || "";
      try { localStorage.setItem(draftKey, JSON.stringify(value)); } catch {}
    });
  }
  form.addEventListener("reset", () => localStorage.removeItem(draftKey));
} catch {}

collectionSwitch.addEventListener("change", () => {
  loadAlbums();
  loadRanking();
});
loadAlbums();
loadRanking();

})();
