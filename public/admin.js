const tokenInput = document.querySelector("#admin-token");
const message = document.querySelector("#admin-message");
const content = document.querySelector("#admin-content");
const items = document.querySelector("#admin-items");
const reports = document.querySelector("#admin-reports");
let token = sessionStorage.getItem("sasa-admin-token") || "";
tokenInput.value = token;

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: "Bearer " + token, "Content-Type": "application/json" }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "処理に失敗しました。");
  return data;
}

function makeButton(label, action, danger = false) {
  const button = document.createElement("button");
  button.className = danger ? "delete-button" : "secondary-button";
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

async function refresh() {
  const status = document.querySelector("#admin-status").value;
  const [m, r, t, logs, banned] = await Promise.all([
    api("/api/admin/memes" + (status ? "?status=" + status : "")),
    api("/api/admin/reports"),
    api("/api/admin/moderation-terms"),
    api("/api/admin/audit-logs"),
    api("/api/admin/posters/banned")
  ]);
  items.replaceChildren();
  for (const item of m.items) {
    const card = document.createElement("article");
    card.className = "admin-item";
    card.dataset.id = item.id;
    const title = document.createElement("strong");
    title.textContent = item.title + " · " + item.category;
    const meta = document.createElement("p");
    meta.textContent = (item.hidden ? "非公開" : "公開中") + " · " + (item.poster_id || "旧投稿") + " · " + item.collection + (item.album ? " · " + item.album : "");
    const actions = document.createElement("div");
    actions.className = "admin-actions";
    if (item.deleted_at) actions.append(makeButton("ゴミ箱から復元", async () => { await api("/api/admin/trash/" + item.id + "/restore", { method: "PATCH" }); await refresh(); }));
    else if (item.hidden) actions.append(makeButton("公開する", async () => { await api("/api/admin/memes/" + item.id + "/approve", { method: "PATCH" }); await refresh(); }));
    else actions.append(makeButton("非公開にする", async () => { await api("/api/admin/memes/" + item.id + "/hide", { method: "PATCH" }); await refresh(); }));
    if (item.poster_id) actions.append(makeButton("投稿者を制限", async () => {
      const reason = prompt("制限理由（任意）", "ルール違反投稿");
      if (reason === null) return;
      await api("/api/admin/posters/" + encodeURIComponent(item.poster_id) + "/ban", { method: "POST", body: JSON.stringify({ reason }) });
      await refresh();
    }));
    actions.append(makeButton(item.deleted_at ? "完全削除" : "ゴミ箱へ", async () => {
      if (confirm(item.deleted_at ? "完全に削除しますか？復元できません。" : "ゴミ箱へ移動しますか？")) {
        await api(item.deleted_at ? "/api/admin/trash/" + item.id : "/api/admin/memes/" + item.id, { method: "DELETE" });
        await refresh();
      }
    }, true));
    card.append(title, meta, actions);
    items.append(card);
  }

  reports.replaceChildren();
  for (const report of r.reports) {
    const row = document.createElement("article");
    row.className = "admin-item";
    const text = document.createElement("p");
    text.textContent = report.title + " · " + report.report_count + "件の通報 · " + report.reasons + " · " + report.created_at;
    row.append(text, makeButton("確認済みにする", async () => { await api("/api/admin/reports/meme/" + encodeURIComponent(report.meme_id) + "/resolve", { method: "PATCH" }); await refresh(); }));
    reports.append(row);
  }

  document.querySelector("#moderation-terms").value = t.terms.join("\n");
  const bannedTarget = document.querySelector("#admin-banned-posters");
  bannedTarget.replaceChildren();
  for (const poster of banned.posters) {
    const row = document.createElement("article");
    row.className = "admin-item";
    const text = document.createElement("p");
    text.textContent = poster.poster_id + " · " + poster.reason;
    row.append(text, makeButton("制限解除", async () => { await api("/api/admin/posters/" + encodeURIComponent(poster.poster_id) + "/ban", { method: "DELETE" }); await refresh(); }));
    bannedTarget.append(row);
  }

  const logTarget = document.querySelector("#admin-audit-logs");
  logTarget.replaceChildren();
  for (const log of logs.logs) {
    const row = document.createElement("p");
    row.textContent = log.created_at + " · " + log.action + " · " + (log.meme_id || "") + " · " + log.detail;
    logTarget.append(row);
  }
}

document.querySelector("#admin-connect").addEventListener("click", async () => {
  token = tokenInput.value.trim();
  try {
    await api("/api/admin/reports");
    sessionStorage.setItem("sasa-admin-token", token);
    content.hidden = false;
    message.textContent = "認証しました。";
    await refresh();
  } catch (error) {
    message.textContent = error.message;
    content.hidden = true;
  }
});
document.querySelector("#admin-refresh").addEventListener("click", () => refresh().catch(error => message.textContent = error.message));
document.querySelector("#admin-status").addEventListener("change", () => refresh().catch(error => message.textContent = error.message));
document.querySelector("#save-terms").addEventListener("click", async () => {
  try {
    const terms = document.querySelector("#moderation-terms").value.split("\n").map(value => value.trim()).filter(Boolean);
    await api("/api/admin/moderation-terms", { method: "PUT", body: JSON.stringify({ terms }) });
    message.textContent = "NGワードを保存しました。";
  } catch (error) { message.textContent = error.message; }
});
document.querySelector("#admin-backup").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/admin/backup", { headers: { Authorization: "Bearer " + token } });
    if (!response.ok) throw new Error("バックアップの取得に失敗しました。");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "sasasa-meme-backup.sqlite"; link.click();
    URL.revokeObjectURL(url);
    message.textContent = "バックアップをダウンロードしました。";
  } catch (error) { message.textContent = error.message; }
});
if (token) document.querySelector("#admin-connect").click();
