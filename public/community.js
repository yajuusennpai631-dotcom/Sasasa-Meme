(() => {
const collectionValue = () => new URLSearchParams(location.search).get("collection") === "craft" ? "craft" : "sasa";
const request = async (url, options = {}) => {
  const response = await fetch(url, { ...options, headers: { ...(options.headers || {}), ...(options.body ? { "Content-Type": "application/json" } : {}) } });
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) throw new Error(data.error || "処理に失敗しました。");
  return data;
};
const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const authLink = () => location.href = "/auth/discord";

const headerActions = document.querySelector(".header-actions");
const communityActions = make("div", "community-actions");
const notifyButton = make("button", "community-header-button", "通知");
notifyButton.type = "button";
const collectionButton = make("button", "community-header-button", "マイコレクション");
collectionButton.type = "button";
communityActions.append(notifyButton, collectionButton);
headerActions?.prepend(communityActions);

const notificationPanel = make("section", "community-panel");
notificationPanel.hidden = true;
notificationPanel.setAttribute("aria-label", "通知とタグフォロー");
notificationPanel.append(make("h3", "", "通知"));
const notificationList = make("div", "community-notifications");
notificationPanel.append(notificationList);
communityActions.append(notificationPanel);

async function loadNotifications() {
  try {
    const data = await request("/api/notifications");
    notifyButton.textContent = data.unread ? "通知 " + data.unread : "通知";
    notificationList.replaceChildren();
    if (!data.notifications.length) notificationList.append(make("p", "", "通知はありません。"));
    const followHeading = make("h4", "", "フォロー中のタグ");
    notificationList.append(followHeading);
    const follows = await request("/api/follows");
    for (const follow of follows.follows) {
      const row = make("div", "notification-row", "#" + follow.tag + " · " + follow.collection);
      const remove = make("button", "text-button", "解除");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        await request("/api/follows/" + encodeURIComponent(follow.tag) + "?collection=" + follow.collection, { method: "DELETE" });
        loadNotifications();
      });
      row.append(remove); notificationList.append(row);
    }
    for (const item of data.notifications) {
      const row = make("button", "notification-row" + (item.read_at ? "" : " unread"), item.message);
      row.type = "button";
      row.addEventListener("click", async () => {
        if (item.meme_id) location.href = "/meme/" + encodeURIComponent(item.meme_id) + (item.collection === "craft" ? "?collection=craft" : "");
      });
      notificationList.append(row);
    }
    await request("/api/notifications/read", { method: "POST" });
  } catch {
    notifyButton.textContent = "通知（ログイン）";
    notificationList.replaceChildren(make("p", "", "通知を使うにはDiscordログインが必要です。"));
  }
}
notifyButton.addEventListener("click", () => {
  notificationPanel.hidden = !notificationPanel.hidden;
  if (!notificationPanel.hidden) loadNotifications();
});
document.addEventListener("click", event => {
  if (!notificationPanel.contains(event.target) && event.target !== notifyButton) notificationPanel.hidden = true;
});

const collectionDialog = document.createElement("dialog");
collectionDialog.className = "community-dialog";
const collectionTitle = make("h2", "", "マイコレクション");
const collectionForm = document.createElement("form");
collectionForm.className = "community-form";
const collectionName = document.createElement("input");
collectionName.className = "text-input"; collectionName.maxLength = 40; collectionName.placeholder = "コレクション名"; collectionName.required = true;
const collectionDescription = document.createElement("input");
collectionDescription.className = "text-input"; collectionDescription.maxLength = 160; collectionDescription.placeholder = "説明（任意）";
const collectionVisibility = document.createElement("select");
collectionVisibility.className = "text-input";
collectionVisibility.add(new Option("非公開", "private")); collectionVisibility.add(new Option("公開", "public"));
const collectionSubmit = make("button", "primary-button", "作成する"); collectionSubmit.type = "submit";
const collectionList = make("div", "community-collection-list");
const collectionClose = make("button", "secondary-button", "閉じる"); collectionClose.type = "button";
collectionClose.addEventListener("click", () => collectionDialog.close());
collectionForm.append(collectionName, collectionDescription, collectionVisibility, collectionSubmit);
collectionDialog.append(collectionTitle, collectionForm, collectionList, collectionClose);
document.body.append(collectionDialog);

async function loadCollections() {
  try {
    const data = await request("/api/collections");
    collectionList.replaceChildren();
    if (!data.collections.length) collectionList.append(make("p", "", "コレクションはまだありません。"));
    for (const item of data.collections) {
      const row = make("article", "community-collection");
      row.append(make("strong", "", item.name), make("span", "", item.item_count + "件 · " + (item.visibility === "public" ? "公開" : "非公開")));
      const link = make("a", "", "開く");
      link.href = "/collection/" + encodeURIComponent(item.id);
      row.append(link);
      collectionList.append(row);
    }
  } catch {
    collectionList.replaceChildren(make("p", "", "コレクションを使うにはDiscordログインが必要です。"));
  }
}
collectionForm.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    await request("/api/collections", { method: "POST", body: JSON.stringify({ name: collectionName.value, description: collectionDescription.value, visibility: collectionVisibility.value, collection: collectionValue() }) });
    collectionName.value = ""; collectionDescription.value = "";
    await loadCollections();
  } catch (error) { alert(error.message); }
});
collectionButton.addEventListener("click", () => { collectionDialog.showModal(); loadCollections(); });

const viewer = document.querySelector("#viewer");
const viewerInfo = viewer?.querySelector(".viewer-info");
const commentsSection = make("section", "community-comments");
commentsSection.append(make("h3", "", "コメント"));
const commentsList = make("div", "community-comment-list");
const commentForm = document.createElement("form");
commentForm.className = "community-form";
const commentInput = document.createElement("textarea");
commentInput.className = "text-input"; commentInput.maxLength = 500; commentInput.rows = 3; commentInput.placeholder = "コメントを書く（Discordログインが必要です）";
const commentSubmit = make("button", "primary-button", "コメントする"); commentSubmit.type = "submit";
commentForm.append(commentInput, commentSubmit);
const commentStatus = make("p", "community-status");
commentsSection.append(commentsList, commentForm, commentStatus);
const detailsBar = make("div", "community-details");
viewerInfo?.append(detailsBar, commentsSection);

let activeMeme = null;
let replyTarget = null;

async function loadComments(meme) {
  commentsList.replaceChildren(make("p", "", "読み込み中…"));
  try {
    const data = await request("/api/memes/" + encodeURIComponent(meme.id) + "/comments");
    commentsList.replaceChildren();
    if (!data.comments.length) commentsList.append(make("p", "", "コメントはまだありません。"));
    for (const item of data.comments) {
      const row = make("article", "community-comment");
      const meta = make("div", "community-comment-meta", item.username + " · " + item.created_at);
      const body = make("p", "", item.body);
      row.append(meta, body);
      if (item.parent_id === null) {
        const reply = make("button", "text-button", "返信");
        reply.type = "button";
        reply.addEventListener("click", () => {
          replyTarget = item.id;
          commentInput.placeholder = item.username + " への返信";
          commentInput.focus();
        });
        row.append(reply);
      }
      commentsList.append(row);
    }
  } catch (error) { commentsList.replaceChildren(make("p", "", error.message)); }
}
commentForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!activeMeme || !commentInput.value.trim()) return;
  try {
    await request("/api/memes/" + encodeURIComponent(activeMeme.id) + "/comments", { method: "POST", body: JSON.stringify({ body: commentInput.value, parentId: replyTarget }) });
    commentInput.value = ""; replyTarget = null; commentInput.placeholder = "コメントを書く（Discordログインが必要です）";
    commentStatus.textContent = "コメントを投稿しました。";
    await loadComments(activeMeme);
  } catch (error) {
    commentStatus.textContent = error.message;
    if (error.message.includes("Discordログイン")) authLink();
  }
});

async function showProfile(posterId) {
  const dialog = document.createElement("dialog");
  dialog.className = "community-dialog";
  const close = make("button", "secondary-button", "閉じる");
  close.addEventListener("click", () => dialog.close());
  dialog.append(make("h2", "", "投稿者プロフィール"), make("p", "", posterId));
  const list = make("div", "community-profile-list");
  dialog.append(list, close);
  document.body.append(dialog);
  try {
    const data = await request("/api/profile/" + encodeURIComponent(posterId));
    const name = data.user?.username || "匿名投稿者";
    dialog.querySelector("h2").textContent = name;
    list.append(make("p", "", "投稿数：" + data.stats.posts));
    const badgeSection = make("div", "community-badges");
    badgeSection.append(make("strong", "", "獲得バッジ"));
    if (data.badges?.length) {
      for (const badge of data.badges) {
        const chip = make("span", "creator-badge", badge.icon + " " + badge.name);
        chip.title = badge.description;
        badgeSection.append(chip);
      }
    } else {
      badgeSection.append(make("span", "community-status", "獲得したバッジはありません。"));
    }
    list.append(badgeSection);
    for (const item of data.items) {
      const link = make("a", "community-profile-post", item.title);
      link.href = "/meme/" + encodeURIComponent(item.id) + (item.collection === "craft" ? "?collection=craft" : "");
      list.append(link);
    }
  } catch (error) { list.append(make("p", "", error.message)); }
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}

const gallery = document.querySelector("#gallery-grid");
const layoutButton = make("button", "community-header-button", "Masonry表示");
layoutButton.type = "button";
document.querySelector(".toolbar")?.append(layoutButton);
layoutButton.addEventListener("click", () => {
  const enabled = gallery.classList.toggle("is-masonry");
  layoutButton.textContent = enabled ? "グリッド表示" : "Masonry表示";
});

function enhanceCard(card) {
  if (card.dataset.communityReady) return;
  card.dataset.communityReady = "1";
  const author = card.querySelector(".poster-id, .poster-filter-button");
  const posterId = author?.textContent.replace("投稿者ID：", "").trim();
  if (posterId && posterId !== "旧投稿") {
    const profile = make("button", "text-button", "プロフィール");
    profile.type = "button";
    profile.addEventListener("click", event => { event.stopPropagation(); showProfile(posterId); });
    author?.after(profile);
  }
}
new MutationObserver(records => {
  for (const record of records) for (const node of record.addedNodes) {
    if (node instanceof HTMLElement && node.classList.contains("meme-card")) enhanceCard(node);
  }
}).observe(gallery, { childList: true });

window.addEventListener("meme-open", async event => {
  activeMeme = event.detail;
  if (!activeMeme) return;
  detailsBar.replaceChildren();
  const viewCount = make("span", "", "閲覧数を取得中…");
  detailsBar.append(viewCount);
  try {
    const views = await request("/api/memes/" + encodeURIComponent(activeMeme.id) + "/views");
    viewCount.textContent = "閲覧数：" + views.views;
  } catch { viewCount.textContent = ""; }
  const profile = make("button", "text-button", "投稿者プロフィール");
  profile.type = "button";
  profile.addEventListener("click", () => showProfile(activeMeme.posterId));
  detailsBar.append(profile);
  const followTags = make("div", "community-follow-tags");
  for (const tag of activeMeme.tags || []) {
    const button = make("button", "text-button", "#" + tag + " をフォロー");
    button.type = "button";
    button.addEventListener("click", async () => {
      try { await request("/api/follows", { method: "POST", body: JSON.stringify({ tag, collection: collectionValue() }) }); button.textContent = "#" + tag + " フォロー中"; }
      catch (error) { alert(error.message); if (error.message.includes("Discordログイン")) authLink(); }
    });
    followTags.append(button);
  }
  detailsBar.append(followTags);
  const addToCollection = make("button", "text-button", "マイコレクションに追加");
  addToCollection.type = "button";
  addToCollection.addEventListener("click", async () => {
    try {
      const data = await request("/api/collections");
      if (!data.collections.length) { collectionDialog.showModal(); return; }
      const selected = prompt("追加先の番号を入力してください。\n" + data.collections.map((item, index) => (index + 1) + ". " + item.name).join("\n"));
      const index = Number(selected) - 1;
      if (!Number.isInteger(index) || !data.collections[index]) return;
      await request("/api/collections/" + encodeURIComponent(data.collections[index].id) + "/items", { method: "POST", body: JSON.stringify({ memeId: activeMeme.id }) });
      alert("コレクションに追加しました。");
    } catch (error) { alert(error.message); if (error.message.includes("Discordログイン")) authLink(); }
  });
  detailsBar.append(addToCollection);
  loadComments(activeMeme);
});
loadNotifications();


async function renderCollectionPage(id) {
  const main = document.querySelector("main");
  if (!main) return;
  main.replaceChildren();
  const section = make("section", "public-collection-page");
  section.append(make("p", "eyebrow", "SAVED COLLECTION"), make("h1", "", "コレクション"), make("p", "community-status", "読み込み中…"));
  main.append(section);
  try {
    const data = await request("/api/collections/" + encodeURIComponent(id));
    section.querySelector("h1").textContent = data.collection.name;
    section.querySelector(".community-status").textContent = data.collection.description || data.items.length + "件の投稿";
    const grid = make("div", "gallery");
    for (const item of data.items) {
      const link = make("a", "community-profile-post", item.title);
      link.href = "/meme/" + encodeURIComponent(item.id) + (item.source_collection === "craft" ? "?collection=craft" : "");
      const media = document.createElement(item.media_type === "video" ? "video" : "img");
      media.src = item.url; media.loading = "lazy";
      if (media.tagName === "VIDEO") { media.muted = true; media.preload = "metadata"; }
      else media.alt = item.title;
      link.prepend(media); grid.append(link);
    }
    section.append(grid);
    if (!data.items.length) section.append(make("p", "", "このコレクションには投稿がありません。"));
  } catch (error) { section.querySelector(".community-status").textContent = error.message; }
}

async function renderProfilePage(posterId) {
  const main = document.querySelector("main");
  if (!main) return;
  main.replaceChildren();
  const section = make("section", "public-collection-page");
  section.append(make("p", "eyebrow", "CREATOR PROFILE"), make("h1", "", "投稿者プロフィール"), make("p", "community-status", "読み込み中…"));
  main.append(section);
  try {
    const data = await request("/api/profile/" + encodeURIComponent(posterId));
    section.querySelector("h1").textContent = data.user?.username || "匿名投稿者";
    section.querySelector(".community-status").textContent = posterId + " · 投稿数 " + data.stats.posts;
    const badges = make("div", "community-badges");
    for (const badge of data.badges || []) {
      const chip = make("span", "creator-badge", badge.icon + " " + badge.name);
      chip.title = badge.description;
      badges.append(chip);
    }
    if (!data.badges?.length) badges.append(make("span", "community-status", "獲得したバッジはありません。"));
    section.append(badges);
    const grid = make("div", "gallery");
    for (const item of data.items) {
      const link = make("a", "community-profile-post", item.title);
      link.href = "/meme/" + encodeURIComponent(item.id) + (item.collection === "craft" ? "?collection=craft" : "");
      const media = document.createElement(item.media_type === "video" ? "video" : "img");
      media.src = item.url; media.loading = "lazy";
      if (media.tagName === "VIDEO") { media.muted = true; media.preload = "metadata"; } else media.alt = item.title;
      link.prepend(media); grid.append(link);
    }
    section.append(grid);
  } catch (error) { section.querySelector(".community-status").textContent = error.message; }
}

const collectionRoute = location.pathname.match(/^\/collection\/([a-f0-9-]{20,40})$/i);
const profileRoute = location.pathname.match(/^\/profile\/(MK-[A-F0-9]{16})$/i);
if (collectionRoute) renderCollectionPage(collectionRoute[1]);
if (profileRoute) renderProfilePage(profileRoute[1]);


})();
