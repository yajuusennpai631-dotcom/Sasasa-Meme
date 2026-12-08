const adminToken = () => sessionStorage.getItem("sasa-admin-token") || "";
async function adminRequest(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...(options.headers || {}), Authorization: "Bearer " + adminToken(), ...(options.body ? { "Content-Type": "application/json" } : {}) } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "管理操作に失敗しました。");
  return data;
}
const adminContent = document.querySelector("#admin-content");
const adminItems = document.querySelector("#admin-items");
const adminStats = document.querySelector("#admin-stats");
const trashItems = document.querySelector("#admin-trash-items");
const bulkBar = document.querySelector(".admin-bulk");
bulkBar.hidden = true;
document.querySelector("#admin-trash-refresh").addEventListener("click", loadTrash);
document.querySelector("#admin-bulk-run").addEventListener("click", async () => {
  const ids = [...adminItems.querySelectorAll(".admin-select:checked")].map(input => input.value);
  const action = document.querySelector("#admin-bulk-action").value;
  if (!ids.length || !action) return;
  try {
    await adminRequest("/api/admin/memes/bulk", { method: "POST", body: JSON.stringify({ ids, action }) });
    await refreshAdmin();
  } catch (error) { document.querySelector("#admin-message").textContent = error.message; }
});
async function refreshAdmin() {
  await Promise.all([loadStats(), loadTrash(), loadComments()]);
  for (const card of adminItems.querySelectorAll(".admin-item")) addSelect(card);
}
async function loadStats() {
  try {
    const data = await adminRequest("/api/admin/stats");
    adminStats.replaceChildren();
    const labels = [["公開投稿", data.public_posts], ["非公開", data.hidden_posts], ["審査待ち", data.pending_posts], ["ゴミ箱", data.trashed_posts], ["コメント", data.comments], ["通報", data.reports], ["保存容量", (data.storage_bytes / 1024 / 1024).toFixed(1) + " MB"]];
    for (const [label, value] of labels) {
      const card = document.createElement("article");
      card.className = "admin-stat";
      const strong = document.createElement("strong"); strong.textContent = value;
      const span = document.createElement("span"); span.textContent = label;
      card.append(strong, span); adminStats.append(card);
    }
  } catch (error) { document.querySelector("#admin-message").textContent = error.message; }
}
async function loadTrash() {
  try {
    const data = await adminRequest("/api/admin/trash");
    trashItems.replaceChildren();
    for (const item of data.items) {
      const card = document.createElement("article"); card.className = "admin-item";
      const title = document.createElement("strong"); title.textContent = item.title;
      const meta = document.createElement("p"); meta.textContent = item.collection + " · " + item.poster_id;
      const restore = document.createElement("button"); restore.className = "secondary-button"; restore.textContent = "復元";
      restore.addEventListener("click", async () => { await adminRequest("/api/admin/trash/" + encodeURIComponent(item.id) + "/restore", { method: "PATCH" }); await loadTrash(); await refresh(); });
      const remove = document.createElement("button"); remove.className = "delete-button"; remove.textContent = "完全削除";
      remove.addEventListener("click", async () => { if (!confirm("完全に削除しますか？復元できません。")) return; await adminRequest("/api/admin/trash/" + encodeURIComponent(item.id), { method: "DELETE" }); await loadTrash(); await loadStats(); });
      card.append(title, meta, restore, remove); trashItems.append(card);
    }
    if (!data.items.length) trashItems.append(Object.assign(document.createElement("p"), { textContent: "ゴミ箱は空です。" }));
  } catch (error) { document.querySelector("#admin-message").textContent = error.message; }
}
function addSelect(card) {
  if (card.querySelector(".admin-select") || !card.dataset.id) return;
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox"; checkbox.className = "admin-select"; checkbox.value = card.dataset.id;
  checkbox.setAttribute("aria-label", "この投稿を一括操作に選択");
  card.prepend(checkbox);
}
new MutationObserver(() => {
  if (!adminContent.hidden) {
    bulkBar.hidden = false;
    for (const card of adminItems.querySelectorAll(".admin-item")) addSelect(card);
  }
}).observe(adminContent, { attributes: true, attributeFilter: ["hidden"] });
new MutationObserver(records => {
  for (const record of records) for (const node of record.addedNodes) if (node instanceof HTMLElement && node.classList.contains("admin-item")) addSelect(node);
}).observe(adminItems, { childList: true });
document.querySelector("#admin-connect").addEventListener("click", () => {
  setTimeout(() => { if (!adminContent.hidden) refreshAdmin(); }, 300);
});
document.querySelector("#admin-refresh").addEventListener("click", () => setTimeout(refreshAdmin, 300));

async function loadComments() {
  const target = document.querySelector("#admin-comments");
  if (!target) return;
  try {
    const data = await adminRequest("/api/admin/comments");
    target.replaceChildren();
    for (const item of data.comments) {
      const row = document.createElement("article"); row.className = "admin-item";
      const text = document.createElement("p"); text.textContent = item.title + " · " + item.username + " · " + item.body;
      const remove = document.createElement("button"); remove.className = "delete-button"; remove.textContent = "コメントを削除";
      remove.addEventListener("click", async () => {
        if (!confirm("このコメントを削除しますか？")) return;
        await adminRequest("/api/admin/comments/" + item.id, { method: "DELETE" });
        await loadComments(); await loadStats();
      });
      row.append(text, remove); target.append(row);
    }
    if (!data.comments.length) target.append(Object.assign(document.createElement("p"), { textContent: "コメントはありません。" }));
  } catch (error) { document.querySelector("#admin-message").textContent = error.message; }
}
if (!adminContent.hidden) refreshAdmin();
