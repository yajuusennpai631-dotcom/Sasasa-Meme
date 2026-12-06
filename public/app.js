const grid = document.querySelector("#gallery-grid");
const count = document.querySelector("#count");
const empty = document.querySelector("#empty");
const loadMore = document.querySelector("#load-more");
const form = document.querySelector("#upload-form");
const mediaInput = document.querySelector("#media");
const fileName = document.querySelector("#file-name");
const message = document.querySelector("#form-message");
const submit = document.querySelector("#submit");
const viewer = document.querySelector("#viewer");
const viewerMedia = document.querySelector("#viewer-media");
const loadingScreen = document.querySelector("#loading-screen");
let initialLoad = true;
let page = 1;
let total = 0;
let currentMeme = null;
const uploadedList = document.querySelector("#uploaded-list");
const uploadedCount = document.querySelector("#uploaded-count");
const uploadedEmpty = document.querySelector("#uploaded-empty");
const DELETE_KEYS_STORAGE = "sasa-meme-delete-keys-v1";
let currentPosterId = "";
let currentCollection = new URLSearchParams(window.location.search).get("collection") === "craft" ? "craft" : "sasa";

function getDeleteKeys() {
  try {
    const value = JSON.parse(localStorage.getItem(DELETE_KEYS_STORAGE) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function saveDeleteKeys(keys) {
  try {
    localStorage.setItem(DELETE_KEYS_STORAGE, JSON.stringify(keys));
    return true;
  } catch {
    return false;
  }
}

function formatSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function renderUploadedFiles(files) {
  uploadedList.replaceChildren();
  uploadedCount.textContent = `${files.length}件`;
  uploadedEmpty.hidden = files.length > 0;
  files.forEach(file => {
    const item = document.createElement("li");
    item.className = "uploaded-item";
    const details = document.createElement("div");
    details.className = "uploaded-details";
    const name = document.createElement("strong");
    name.textContent = file.title;
    const meta = document.createElement("span");
    const type = file.media_type === "video" ? "動画" : "画像";
    const time = new Date(file.created_at.replace(" ", "T") + "Z").toLocaleString("ja-JP", { hour12: false });
    meta.textContent = `${type} · ${formatSize(file.size)} · ${time}`;
    details.append(name, meta);
    const actions = document.createElement("div");
    actions.className = "uploaded-actions";
    const deleteToken = getDeleteKeys()[file.id];
    if (deleteToken) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "delete-button";
      remove.textContent = "削除";
      remove.addEventListener("click", () => deleteMeme(file));
      actions.append(remove);
    } else {
      const status = document.createElement("span");
      status.className = "uploaded-status";
      status.textContent = "投稿完了";
      actions.append(status);
    }
    item.append(details, actions);
    uploadedList.append(item);
  });
}

function createCard(item) {
  const card = document.createElement("article");
  card.className = "meme-card";
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  const wrap = document.createElement("div");
  wrap.className = "media-wrap";
  const media = document.createElement(item.media_type === "video" ? "video" : "img");
  media.src = item.url;
  if (item.media_type === "video") {
    media.muted = true;
    media.preload = "metadata";
    media.playsInline = true;
  } else {
    media.loading = "lazy";
    media.alt = item.title;
  }
  const kind = document.createElement("span");
  kind.className = "media-kind";
  kind.textContent = item.media_type === "video" ? "VIDEO" : "IMAGE";
  wrap.append(media, kind);
  const info = document.createElement("div");
  info.className = "card-info";
  const title = document.createElement("h3");
  title.textContent = item.title;
  const description = document.createElement("p");
  description.textContent = item.description || formatSize(item.size);
  const author = document.createElement("p");
  author.className = "poster-id";
  author.textContent = item.posterId ? `投稿者ID：${item.posterId}` : "投稿者ID：旧投稿";
  info.append(title, description, author);
  card.append(wrap, info);
  const open = () => showMeme(item);
  card.addEventListener("click", open);
  card.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open();
    }
  });
  return card;
}

function showMeme(item) {
  currentMeme = item;
  viewerMedia.replaceChildren();
  viewerMedia.className = "viewer-media";
  const media = document.createElement(item.media_type === "video" ? "video" : "img");
  media.src = item.url;
  if (item.media_type === "video") {
    media.controls = true;
    media.playsInline = true;
    media.preload = "metadata";
  } else {
    media.alt = item.title;
  }
  viewerMedia.append(media);
  document.querySelector("#viewer-title").textContent = item.title;
  document.querySelector("#viewer-description").textContent = item.description || "";
  document.querySelector("#viewer-poster").textContent = item.posterId ? `投稿者ID：${item.posterId}` : "投稿者ID：旧投稿";
  document.querySelector("#delete-button").hidden = !getDeleteKeys()[item.id];
  if (!viewer.open) viewer.showModal();
}

async function shareMeme(item) {
  const shareUrl = new URL(window.location.href);
  shareUrl.searchParams.set("meme", item.id);
  shareUrl.searchParams.set("collection", currentCollection);
  const collectionName = currentCollection === "craft" ? "ものづくり班ミーム集" : "佐々ミーム集";
  const shareData = { title: item.title, text: item.description || `${collectionName}の投稿`, url: shareUrl.href };

  try {
    if (navigator.share) {
      await navigator.share(shareData);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareUrl.href);
      window.alert("共有リンクをコピーしました。");
    } else {
      window.prompt("このリンクをコピーしてください。", shareUrl.href);
    }
  } catch (error) {
    if (error.name !== "AbortError") window.alert("共有リンクを作成できませんでした。");
  }
}

async function loadSharedMeme() {
  const id = new URLSearchParams(window.location.search).get("meme");
  if (!id) return;
  try {
    const response = await fetch(`/api/memes/${encodeURIComponent(id)}`);
    const item = await response.json();
    if (!response.ok) throw new Error(item.error || "投稿を読み込めませんでした。");
    showMeme(item);
  } catch (error) {
    message.textContent = error.message;
  }
}

async function deleteMeme(item) {
  const deleteToken = getDeleteKeys()[item.id];
  if (!deleteToken || !window.confirm("この投稿を削除しますか？この操作は取り消せません。")) return;

  try {
    const response = await fetch(`/api/memes/${encodeURIComponent(item.id)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deleteToken })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "削除に失敗しました。");

    const keys = getDeleteKeys();
    delete keys[item.id];
    saveDeleteKeys(keys);
    if (viewer.open) viewer.close();
    await loadMemes(true);
    message.textContent = "投稿を削除しました。";
  } catch (error) {
    window.alert(error.message || "削除に失敗しました。");
  }
}

async function loadPosterIdentity() {
  try {
    const response = await fetch("/api/identity", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok || !result.posterId) throw new Error("投稿者IDを取得できませんでした。");
    currentPosterId = result.posterId;
    document.querySelector("#current-poster-id").textContent = currentPosterId;
  } catch (error) {
    document.querySelector("#current-poster-id").textContent = error.message;
    submit.disabled = true;
  }
}

async function loadMemes(reset = false) {
  if (reset) {
    page = 1;
    grid.replaceChildren();
  }
  loadMore.disabled = true;
  try {
    const response = await fetch(`/api/memes?page=${page}&collection=${currentCollection}`);
    if (!response.ok) throw new Error("一覧を読み込めませんでした。");
    const data = await response.json();
    total = data.total;
    count.textContent = `${total} 件`;
    if (page === 1) renderUploadedFiles(data.items);
    data.items.forEach(item => grid.append(createCard(item)));
    empty.hidden = total !== 0;
    loadMore.hidden = !data.hasMore;
    page += 1;
  } catch (error) {
    count.textContent = error.message;
  } finally {
    loadMore.disabled = false;
    if (initialLoad) {
      initialLoad = false;
      loadingScreen.classList.add("is-hidden");
    }
  }
}

mediaInput.addEventListener("change", () => {
  const file = mediaInput.files[0];
  fileName.textContent = file ? `${file.name} · ${formatSize(file.size)}` : "画像または動画を選択してください";
});

const dropzone = document.querySelector("#dropzone");
dropzone.addEventListener("dragover", event => {
  event.preventDefault();
  dropzone.classList.add("dragging");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragging"));
dropzone.addEventListener("drop", event => {
  event.preventDefault();
  dropzone.classList.remove("dragging");
  if (event.dataTransfer.files.length) {
    mediaInput.files = event.dataTransfer.files;
    mediaInput.dispatchEvent(new Event("change"));
  }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const file = mediaInput.files[0];
  if (!file) return;
  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(file.name);
  const limit = isVideo ? 50 * 1024 * 1024 : 10 * 1024 * 1024;
  if (file.size > limit) {
    message.textContent = isVideo ? "動画は50MB以下にしてください。" : "画像は10MB以下にしてください。";
    return;
  }
  submit.disabled = true;
  submit.textContent = "アップロード中…";
  message.textContent = "ファイルを確認して投稿しています。";
  try {
    const body = new FormData(form);
    body.set("collection", currentCollection);
    const response = await fetch("/api/memes", { method: "POST", body });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "投稿に失敗しました。");
    const keys = getDeleteKeys();
    keys[result.id] = result.deleteToken;
    const deleteKeySaved = saveDeleteKeys(keys);
    form.reset();
    fileName.textContent = "画像または動画を選択してください";
    message.textContent = deleteKeySaved
      ? "投稿しました。ギャラリーに追加しました。"
      : "投稿しましたが、削除キーを保存できませんでした。このブラウザからは削除できません。";
    await loadMemes(true);
    window.location.hash = "gallery";
  } catch (error) {
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
    submit.innerHTML = '投稿する <span aria-hidden="true">↗</span>';
  }
});

function setCollection() {
  const params = new URLSearchParams(window.location.search);
  currentCollection = params.get("collection") === "craft" ? "craft" : "sasa";
  const craft = currentCollection === "craft";
  document.querySelector("#collection-switch").value = currentCollection;
  const name = craft ? "ものづくり班ミーム集" : "佐々ミーム集";
  const logo = craft ? "https://raw.githubusercontent.com/yajuusennpai631-dotcom/Sasasa-Meme/main/images%20(8).jpeg" : "/682.png";
  document.querySelector("#brand-logo").src = logo;
  document.querySelector("#loading-logo").src = logo;
  document.querySelector("#site-favicon").href = logo;
  document.querySelector("#loading-title").textContent = name;
  document.querySelectorAll(".floating-logo").forEach(image => { image.src = logo; });
  document.querySelector(".brand strong").textContent = name;
  document.querySelector(".brand small").textContent = craft ? "MONOZUKURI MEME COLLECTION" : "SASA MEME COLLECTION";
  document.querySelector("#hero-title").innerHTML = craft ? "ものづくり班の<br><span>ミームを集めよう。</span>" : "佐々木先輩の<br><span>ミームを集めよう。</span>";
  document.querySelector("#hero-copy").textContent = `${name}の画像や動画を、登録なしで投稿できるギャラリー。`;
  document.querySelector("#gallery-title").textContent = `${name}・ミーム一覧`;
  document.querySelector("#upload-title").innerHTML = `${name}に<br>投稿する。`;
  document.querySelector("#footer-brand").textContent = name;
  document.title = `${name} | ミームギャラリー`;
}

function setView() {
  const view = window.location.hash === "#upload" ? "upload" : "gallery";
  document.body.classList.toggle("view-upload", view === "upload");
  document.body.classList.toggle("view-gallery", view === "gallery");
  const collectionName = currentCollection === "craft" ? "ものづくり班ミーム集" : "佐々ミーム集";
  document.title = view === "upload" ? `投稿する | ${collectionName}` : `ミーム一覧 | ${collectionName}`;
}

window.addEventListener("hashchange", setView);
document.querySelector("#collection-switch").addEventListener("change", event => {
  const url = new URL(window.location.href);
  if (event.target.value === "craft") url.searchParams.set("collection", "craft");
  else url.searchParams.delete("collection");
  url.searchParams.delete("meme");
  window.history.pushState({}, "", url);
  setCollection();
  if (viewer.open) viewer.close();
  message.textContent = "";
  loadMemes(true);
});
setCollection();
setView();

loadMore.addEventListener("click", () => loadMemes());
document.querySelector("#viewer-close").addEventListener("click", () => viewer.close());
document.querySelector("#delete-button").addEventListener("click", () => {
  if (currentMeme) deleteMeme(currentMeme);
});
document.querySelector("#share-button").addEventListener("click", () => {
  if (currentMeme) shareMeme(currentMeme);
});
viewer.addEventListener("click", event => {
  if (event.target === viewer) viewer.close();
});
document.querySelector("#report-button").addEventListener("click", async () => {
  if (!currentMeme) return;
  const reason = window.prompt("通報理由を入力してください。");
  if (!reason?.trim()) return;
  try {
    const response = await fetch(`/api/memes/${encodeURIComponent(currentMeme.id)}/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    window.alert("通報を受け付けました。");
  } catch (error) {
    window.alert(error.message || "通報に失敗しました。");
  }
});

loadPosterIdentity();
loadMemes();
loadSharedMeme();
