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
const dotCanvas = document.querySelector("#dot-background");
const dotContext = dotCanvas.getContext("2d");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let dots = [];
let dotFrame = 0;
let pointer = { x: -1000, y: -1000 };

function setupDots() {
  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  const width = window.innerWidth;
  const height = window.innerHeight;
  dotCanvas.width = Math.round(width * ratio);
  dotCanvas.height = Math.round(height * ratio);
  dotContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  const amount = Math.min(105, Math.max(35, Math.round(width * height / 12500)));
  dots = Array.from({ length: amount }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    vx: (Math.random() - .5) * .32,
    vy: (Math.random() - .5) * .32,
    radius: Math.random() * 1.8 + .7
  }));
}

function drawDots() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  dotContext.clearRect(0, 0, width, height);
  for (let i = 0; i < dots.length; i++) {
    const dot = dots[i];
    if (!reducedMotion) {
      dot.x += dot.vx;
      dot.y += dot.vy;
      if (dot.x < -8 || dot.x > width + 8) dot.vx *= -1;
      if (dot.y < -8 || dot.y > height + 8) dot.vy *= -1;
    }
    const dx = pointer.x - dot.x;
    const dy = pointer.y - dot.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 130 && !reducedMotion) {
      dotContext.beginPath();
      dotContext.moveTo(dot.x, dot.y);
      dotContext.lineTo(pointer.x, pointer.y);
      dotContext.strokeStyle = `rgba(0,0,0,${(1 - distance / 130) * .14})`;
      dotContext.lineWidth = 1;
      dotContext.stroke();
    }
    dotContext.beginPath();
    dotContext.arc(dot.x, dot.y, dot.radius, 0, Math.PI * 2);
    dotContext.fillStyle = "rgba(0,0,0,.24)";
    dotContext.fill();
    for (let j = i + 1; j < dots.length; j++) {
      const other = dots[j];
      const gap = Math.hypot(dot.x - other.x, dot.y - other.y);
      if (gap < 105) {
        dotContext.beginPath();
        dotContext.moveTo(dot.x, dot.y);
        dotContext.lineTo(other.x, other.y);
        dotContext.strokeStyle = `rgba(0,0,0,${(1 - gap / 105) * .075})`;
        dotContext.lineWidth = .7;
        dotContext.stroke();
      }
    }
  }
  if (!reducedMotion) dotFrame = requestAnimationFrame(drawDots);
}

setupDots();
drawDots();
window.addEventListener("resize", () => {
  cancelAnimationFrame(dotFrame);
  setupDots();
  drawDots();
});
window.addEventListener("pointermove", event => {
  pointer = { x: event.clientX, y: event.clientY };
}, { passive: true });
window.addEventListener("pointerleave", () => {
  pointer = { x: -1000, y: -1000 };
});
let initialLoad = true;
let page = 1;
let total = 0;
let currentMeme = null;

function formatSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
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
  const isVideo = file.type.startsWith("video/");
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
