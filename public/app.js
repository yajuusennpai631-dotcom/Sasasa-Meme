(() => {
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
let visibleMemes = [];
let slideTimer = null;
const uploadedList = document.querySelector("#uploaded-list");
const uploadedCount = document.querySelector("#uploaded-count");
const uploadedEmpty = document.querySelector("#uploaded-empty");
const searchInput = document.querySelector("#search-input");
const mediaFilter = document.querySelector("#media-filter");
const sortOrder = document.querySelector("#sort-order");
const favoritesOnly = document.querySelector("#favorites-only");
const uploadProgress = document.querySelector("#upload-progress");
const FAVORITES_STORAGE = "sasa-meme-favorites-v1";
let searchTimer = null;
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

function getFavorites() {
  try { const value = JSON.parse(localStorage.getItem(FAVORITES_STORAGE) || "[]"); return new Set(Array.isArray(value) ? value.filter(id => typeof id === "string") : []); } catch { return new Set(); }
}
function toggleFavorite(id) {
  const favorites = getFavorites();
  if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
  try { localStorage.setItem(FAVORITES_STORAGE, JSON.stringify([...favorites])); } catch {}
  loadMemes(true);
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
  card.dataset.category = item.category || "その他";
  card.dataset.memeId = item.id;
  card.dataset.posterId = item.posterId || "";
  card.dataset.tags = JSON.stringify(item.tags || []);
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
    media.addEventListener("loadeddata", () => {
      if (!media.videoWidth || !media.videoHeight || !media.isConnected) return;
      const canvas = document.createElement("canvas");
      canvas.width = media.videoWidth;
      canvas.height = media.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.drawImage(media, 0, 0, canvas.width, canvas.height);
      const preview = document.createElement("img");
      preview.className = "video-thumbnail";
      preview.alt = `${item.title} の動画プレビュー`;
      try { preview.src = canvas.toDataURL("image/jpeg", 0.72); media.replaceWith(preview); } catch {}
    }, { once: true });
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
  const favorite = document.createElement("button");
  favorite.type = "button";
  favorite.className = "favorite-button";
  favorite.textContent = getFavorites().has(item.id) ? "★ お気に入り" : "☆ お気に入り";
  favorite.setAttribute("aria-pressed", String(getFavorites().has(item.id)));
  favorite.addEventListener("click", event => { event.stopPropagation(); toggleFavorite(item.id); });
  info.append(favorite);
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

async function loadReactions(item) {
  const target = document.querySelector("#viewer-reactions");
  if (!target) return;
  target.replaceChildren();
  try {
    const response = await fetch("/api/memes/" + encodeURIComponent(item.id) + "/reactions");
    const data = await response.json();
    const labels = [["funny", "😂"], ["like", "👍"], ["wow", "😮"]];
    for (const [key, emoji] of labels) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "reaction-button";
      button.textContent = emoji + " " + (data.reactions?.[key] || 0);
      button.addEventListener("click", async () => {
        const result = await fetch("/api/memes/" + encodeURIComponent(item.id) + "/reactions", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reaction: key })
        });
        const updated = await result.json();
        if (result.ok) {
          button.textContent = emoji + " " + (updated.reactions?.[key] || 0);
          button.classList.toggle("selected", updated.selected);
        }
      });
      target.append(button);
    }
  } catch { target.textContent = "リアクションを読み込めませんでした。"; }
}

async function editMeme(item) {
  const token = getDeleteKeys()[item.id];
  if (!token) return;
  const title = window.prompt("タイトルを編集", item.title);
  if (title === null) return;
  const description = window.prompt("説明を編集", item.description || "");
  if (description === null) return;
  const category = window.prompt("カテゴリを編集", item.category || "その他");
  if (category === null) return;
  const tags = window.prompt("タグをカンマ区切りで編集", (item.tags || []).join(","));
  if (tags === null) return;
  const album = window.prompt("アルバムを編集（空欄で解除）", item.album || "");
  if (album === null) return;
  const response = await fetch("/api/memes/" + encodeURIComponent(item.id), {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deleteToken: token, title, description, category, tags, album })
  });
  const result = await response.json();
  if (!response.ok) return window.alert(result.error || "編集に失敗しました。");
  item.title = title.trim() || "無題のミーム";
  item.description = description;
  item.category = category;
  item.tags = tags.split(",").map(value => value.trim()).filter(Boolean);
  item.album = album;
  document.querySelector("#viewer-title").textContent = item.title;
  document.querySelector("#viewer-description").textContent = item.description;
  await loadMemes(true);
  window.alert("投稿情報を更新しました。");
}

async function downloadShareCard(item) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200; canvas.height = 630;
  const context = canvas.getContext("2d");
  context.fillStyle = "#f4f4f4"; context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#111"; context.fillRect(0, 0, 18, canvas.height);
  context.fillStyle = "#111"; context.font = "bold 48px sans-serif";
  context.fillText(item.title.slice(0, 28), 70, 105);
  context.fillStyle = "#666"; context.font = "28px sans-serif";
  context.fillText(currentCollection === "craft" ? "ものづくり班ミーム集" : "佐々ミーム集", 70, 155);
  if (item.media_type === "image") {
    try {
      const image = new Image(); image.crossOrigin = "anonymous"; image.src = item.url;
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; });
      const ratio = Math.min(1040 / image.width, 390 / image.height);
      const width = image.width * ratio, height = image.height * ratio;
      context.drawImage(image, 70, 195, width, height);
    } catch { context.fillText("IMAGE", 70, 270); }
  } else {
    context.fillStyle = "#222"; context.fillRect(70, 195, 1040, 340);
    context.fillStyle = "#fff"; context.font = "bold 56px sans-serif"; context.fillText("VIDEO", 510, 385);
  }
  context.fillStyle = "#777"; context.font = "20px sans-serif";
  context.fillText(new URL("/meme/" + item.id, location.origin).href, 70, 590);
  const link = document.createElement("a");
  link.download = "meme-share-" + item.id + ".png";
  link.href = canvas.toDataURL("image/png");
  link.click();
}

function showShareTools(item) {
  const target = document.querySelector("#share-tools");
  if (!target) return;
  target.replaceChildren();
  const qr = document.createElement("img");
  qr.src = "/api/memes/" + encodeURIComponent(item.id) + "/qr.svg";
  qr.alt = "共有用QRコード";
  qr.width = 112; qr.height = 112;
  qr.className = "share-qr";
  target.append(qr);
  const embed = document.createElement("button");
  embed.className = "share-button"; embed.textContent = "埋め込みコードをコピー";
  embed.addEventListener("click", () => {
    const code = '<iframe src="' + location.origin + '/embed/' + encodeURIComponent(item.id) + '" width="640" height="480" loading="lazy"></iframe>';
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code).then(() => window.alert("埋め込みコードをコピーしました。")).catch(() => window.prompt("コピーしてください", code));
    else window.prompt("コピーしてください", code);
  });
  const card = document.createElement("button");
  card.className = "share-button"; card.textContent = "共有カードを保存";
  card.addEventListener("click", () => downloadShareCard(item));
  target.append(embed, card);
  const token = getDeleteKeys()[item.id];
  if (token) {
    const history = document.createElement("button");
    history.className = "share-button"; history.textContent = "編集履歴";
    history.addEventListener("click", async () => {
      const response = await fetch("/api/memes/" + encodeURIComponent(item.id) + "/history", { headers: { "X-Delete-Token": token } });
      const data = await response.json();
      if (!response.ok) return window.alert(data.error || "履歴を取得できませんでした。");
      window.alert(data.edits.length ? data.edits.map(edit => edit.created_at + "\\n" + edit.title + "\\n" + edit.description).join("\\n\\n---\\n\\n") : "編集履歴はありません。");
    });
    target.append(history);
  }
}

function startSlideshow() {
  if (slideTimer) { clearInterval(slideTimer); slideTimer = null; const button = document.querySelector("#slideshow-button"); if (button) button.textContent = "スライドショー"; return; }
  if (!visibleMemes.length) return;
  let index = Math.max(0, visibleMemes.findIndex(item => item.id === currentMeme?.id));
  const button = document.querySelector("#slideshow-button");
  if (button) button.textContent = "スライドショー停止";
  showMeme(visibleMemes[index]);
  slideTimer = setInterval(() => {
    index = (index + 1) % visibleMemes.length;
    showMeme(visibleMemes[index]);
  }, 4000);
}

function showMeme(item) {
  currentMeme = item;
  window.dispatchEvent(new CustomEvent("meme-open", { detail: item }));
  loadReactions(item);
  showShareTools(item);
  const editButton = document.querySelector("#edit-button");
  if (editButton) editButton.hidden = !getDeleteKeys()[item.id];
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
  const relatedContainer = document.querySelector("#related-posts");
  if (relatedContainer) {
    relatedContainer.replaceChildren();
    fetch("/api/memes/" + encodeURIComponent(item.id) + "/related").then(response => response.json()).then(data => {
      relatedContainer.replaceChildren();
      if (!data.items?.length) return;
      const heading = document.createElement("strong");
      heading.textContent = "関連投稿";
      relatedContainer.append(heading);
      for (const related of data.items) {
        const link = document.createElement("a");
        link.href = "/meme/" + encodeURIComponent(related.id) + "?collection=" + currentCollection;
        link.textContent = related.title;
        relatedContainer.append(link);
      }
    }).catch(() => {});
  }
  document.querySelector("#viewer-title").textContent = item.title;
  document.querySelector("#viewer-description").textContent = item.description || "";
  document.querySelector("#viewer-poster").textContent = item.posterId ? `投稿者ID：${item.posterId}` : "投稿者ID：旧投稿";
  document.querySelector("#delete-button").hidden = !getDeleteKeys()[item.id];
  const favoriteButton = document.querySelector("#favorite-button");
  favoriteButton.textContent = getFavorites().has(item.id) ? "★ お気に入り済み" : "☆ お気に入りに追加";
  favoriteButton.setAttribute("aria-pressed", String(getFavorites().has(item.id)));
  if (!viewer.open) viewer.showModal();
}

async function shareMeme(item) {
  const shareUrl = new URL(`/meme/${encodeURIComponent(item.id)}`, window.location.origin);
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
  const id = window.location.pathname.match(/^\/meme\/([a-f0-9-]{20,})$/i)?.[1] || new URLSearchParams(window.location.search).get("meme");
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

async function loadAuthStatus() {
  const control = document.querySelector("#auth-control");
  try {
    const response = await fetch("/api/auth/me", { cache: "no-store" }), data = await response.json();
    control.replaceChildren();
    if (!data.authenticated) {
      const login = document.createElement("a");
      login.className = "discord-login"; login.href = "/auth/discord"; login.textContent = "Discordでログイン";
      control.append(login); return;
    }
    const name = document.createElement("span");
    name.className = "auth-name"; name.textContent = data.user.username + " · " + data.posterId;
    const logout = document.createElement("button");
    logout.className = "auth-logout"; logout.type = "button"; logout.textContent = "ログアウト";
    logout.addEventListener("click", async () => {
      const result = await fetch("/auth/logout", { method: "POST" });
      if (result.ok) await Promise.all([loadAuthStatus(), loadPosterIdentity(), loadUploadHistory()]);
    });
    control.append(name, logout);
  } catch { control.textContent = "認証状態を取得できません"; }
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
    visibleMemes = [];
  }
  loadMore.disabled = true;
  try {
    const params = new URLSearchParams({ page: String(page), collection: currentCollection, sort: sortOrder.value, type: mediaFilter.value, q: searchInput.value.trim() });
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);
    let response;
    try {
      response = await fetch(`/api/memes?${params}`, { signal: controller.signal });
    } finally {
      window.clearTimeout(timeoutId);
    }
    if (!response.ok) throw new Error("一覧を読み込めませんでした。");
    const data = await response.json();
    total = data.total;
    count.textContent = `${total} 件`;
    let items = data.items;
    if (favoritesOnly.checked) { const favorites = getFavorites(); items = items.filter(item => favorites.has(item.id)); }
    visibleMemes.push(...items);
    items.forEach(item => grid.append(createCard(item)));
    empty.hidden = items.length > 0 || page !== 1;
    if (!items.length && page === 1) empty.textContent = favoritesOnly.checked ? "お気に入りに登録した投稿はありません。" : "条件に一致する投稿はありません。";
    loadMore.hidden = !data.hasMore;
    page += 1;
  } catch (error) {
    count.textContent = error.name === "AbortError"
      ? "一覧の読み込みがタイムアウトしました。再読み込みしてください。"
      : error.message;
  } finally {
    loadMore.disabled = false;
    if (initialLoad) {
      initialLoad = false;
      loadingScreen.classList.add("is-hidden");
    }
  }
}

async function loadUploadHistory() {
  try {
    const response = await fetch(`/api/memes/history?collection=${currentCollection}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "履歴を読み込めませんでした。");
    renderUploadedFiles(data.items || []);
  } catch { uploadedEmpty.textContent = "アップロード履歴を読み込めませんでした。"; }
}

function uploadWithProgress(body) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/memes");
    request.upload.addEventListener("progress", event => {
      if (!event.lengthComputable) return;
      const percent = Math.round(event.loaded / event.total * 100);
      uploadProgress.hidden = false; uploadProgress.value = percent;
      message.textContent = `アップロード中… ${percent}%`;
    });
    request.addEventListener("load", () => {
      let result; try { result = JSON.parse(request.responseText); } catch { reject(new Error("サーバーから正しい応答がありません。")); return; }
      if (request.status < 200 || request.status >= 300) reject(new Error(result.error || "投稿に失敗しました。")); else resolve(result);
    });
    request.addEventListener("error", () => reject(new Error("通信に失敗しました。")));
    request.send(body);
  });
}

mediaInput.addEventListener("change", () => {
  const files = Array.from(mediaInput.files || []);
  fileName.textContent = files.length > 1 ? `${files.length}件選択（最大5件）` : files[0] ? `${files[0].name} · ${formatSize(files[0].size)}` : "画像または動画を選択してください";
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
  const files = Array.from(mediaInput.files || []);
  if (!files.length) return;
  if (files.length > 5) { message.textContent = "一度に投稿できるのは5件までです。"; return; }
  for (const file of files) {
    const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(file.name);
    const limit = isVideo ? 50 * 1024 * 1024 : 10 * 1024 * 1024;
    if (file.size > limit) { message.textContent = file.name + (isVideo ? "：動画は50MB以下にしてください。" : "：画像は10MB以下にしてください。"); return; }
  }
  submit.disabled = true;
  submit.textContent = "アップロード中…";
  uploadProgress.hidden = false;
  try {
    const keys = getDeleteKeys();
    for (let index = 0; index < files.length; index++) {
      message.textContent = files.length > 1 ? (index + 1) + "/" + files.length + " 件目を投稿中…" : "ファイルを確認して投稿しています。";
      const body = new FormData(form);
      body.set("media", files[index]);
      body.set("collection", currentCollection);
      const result = await uploadWithProgress(body);
      keys[result.id] = result.deleteToken;
      saveDeleteKeys(keys);
    }
    form.reset();
    fileName.textContent = "画像または動画を選択してください";
    message.textContent = files.length + "件の投稿が完了しました。";
    await Promise.all([loadMemes(true), loadUploadHistory()]);
    window.location.hash = "gallery";
  } catch (error) {
    message.textContent = error.message + "（それまでに完了した投稿は保存されています）";
    await Promise.all([loadMemes(true), loadUploadHistory()]);
  } finally {
    submit.disabled = false;
    submit.innerHTML = '投稿する <span aria-hidden="true">↗</span>';
    uploadProgress.hidden = true;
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
searchInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => loadMemes(true), 250); });
mediaFilter.addEventListener("change", () => loadMemes(true));
sortOrder.addEventListener("change", () => loadMemes(true));
favoritesOnly.addEventListener("change", () => loadMemes(true));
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
viewer.addEventListener("close", () => { if (slideTimer) { clearInterval(slideTimer); slideTimer = null; const button=document.querySelector("#slideshow-button"); if(button) button.textContent="スライドショー"; } });
document.querySelector("#delete-button").addEventListener("click", () => {
  if (currentMeme) deleteMeme(currentMeme);
});
document.querySelector("#share-button").addEventListener("click", () => {
  if (currentMeme) shareMeme(currentMeme);
});
document.querySelector("#favorite-button").addEventListener("click", () => { if (currentMeme) toggleFavorite(currentMeme.id); });
document.querySelector("#edit-button")?.addEventListener("click", () => { if (currentMeme) editMeme(currentMeme).catch(error => window.alert(error.message)); });
document.querySelector("#slideshow-button")?.addEventListener("click", startSlideshow);
document.addEventListener("keydown", event => {
  if (!viewer.open || !["ArrowLeft", "ArrowRight"].includes(event.key) || !visibleMemes.length) return;
  const index = visibleMemes.findIndex(item => item.id === currentMeme?.id);
  if (index < 0) return;
  event.preventDefault();
  showMeme(visibleMemes[(index + (event.key === "ArrowRight" ? 1 : -1) + visibleMemes.length) % visibleMemes.length]);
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

document.querySelector("#random-button")?.addEventListener("click", async () => {
  try { const response=await fetch("/api/memes/random?collection="+currentCollection); if(response.redirected) location.href=response.url; else { const data=await response.json(); if(data.item) showMeme(data.item); } } catch { message.textContent="ランダム表示に失敗しました。"; }
});
loadAuthStatus();
loadPosterIdentity();
loadMemes();
loadUploadHistory();
loadSharedMeme();

})();
