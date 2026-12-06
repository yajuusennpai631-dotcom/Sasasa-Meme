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
const uploadedFiles = [];

function formatSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function renderUploadedFiles() {
  uploadedList.replaceChildren();
  uploadedCount.textContent = `${uploadedFiles.length}件`;
  uploadedEmpty.hidden = uploadedFiles.length > 0;
  uploadedFiles.forEach(file => {
    const item = document.createElement("li");
    item.className = "uploaded-item";
    const details = document.createElement("div");
    details.className = "uploaded-details";
    const name = document.createElement("strong");
    name.textContent = file.name;
    const meta = document.createElement("span");
    meta.textContent = `${file.type} · ${formatSize(file.size)} · ${file.time}`;
    details.append(name, meta);
    const status = document.createElement("span");
    status.className = "uploaded-status";
    status.textContent = "投稿完了";
    item.append(details, status);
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
  info.append(title, description);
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
  viewer.showModal();
}

async function loadMemes(reset = false) {
  if (reset) {
    page = 1;
    grid.replaceChildren();
  }
  loadMore.disabled = true;
  try {
    const response = await fetch(`/api/memes?page=${page}`);
    if (!response.ok) throw new Error("一覧を読み込めませんでした。");
    const data = await response.json();
    total = data.total;
    count.textContent = `${total} 件`;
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
    const response = await fetch("/api/memes", { method: "POST", body });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "投稿に失敗しました。");
    uploadedFiles.unshift({
      name: file.name,
      size: file.size,
      type: result.media_type === "video" || isVideo ? "動画" : "画像",
      time: new Date().toLocaleString("ja-JP", { hour12: false })
    });
    renderUploadedFiles();
    form.reset();
    fileName.textContent = "画像または動画を選択してください";
    message.textContent = "投稿しました。ギャラリーに追加しました。";
    await loadMemes(true);
    document.querySelector("#gallery").scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
    submit.innerHTML = '投稿する <span aria-hidden="true">↗</span>';
  }
});

loadMore.addEventListener("click", () => loadMemes());
document.querySelector("#viewer-close").addEventListener("click", () => viewer.close());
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

loadMemes();
