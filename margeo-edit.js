/* Margeo : dépenses et stock modifiables, quantités, historique des mouvements,
   fenêtres de saisie internes (sans le nom du site) et images. Chargé après le script principal de index.html. */

var expensesCache = [], productsCache = [], movementsCache = {}, openHistory = null;
var MV_LABELS = { in: "Entrée", sale: "Vente", out: "Sortie", adjust: "Correction", credit: "Vente à crédit" };
var V2 = '<span data-edit-v2 hidden></span>'; // marqueur : permet de détecter l'ancien affichage

/* ---------- Fenêtres de saisie et de confirmation internes à Margeo ---------- */
(function () {
  const st = document.createElement("style");
  st.textContent = ".mg-modal{position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding:12vh 16px 16px;overflow-y:auto}" +
    ".mg-box{background:#1e293b;border:1px solid #334155;border-radius:16px;padding:18px;width:100%;max-width:420px}" +
    ".mg-box h3{margin:0 0 6px;font-size:17px}.mg-msg{color:#cbd5e1;font-size:14px;line-height:1.5}" +
    ".mg-actions{display:flex;gap:8px;margin-top:14px}.mg-actions button{margin-top:0}";
  document.head.appendChild(st);
})();

// fields : [{ label, value, type: "number" | "text", int: true|false }] -> renvoie les valeurs saisies, ou null si annulé
function mgDialog({ title, message, fields = [], okText = "Valider", danger = false }) {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "mg-modal";
    const box = document.createElement("div");
    box.className = "mg-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    if (title) { const h = document.createElement("h3"); h.textContent = title; box.appendChild(h); }
    if (message) { const m = document.createElement("div"); m.className = "mg-msg"; m.textContent = message; box.appendChild(m); }
    const inputs = fields.map((f) => {
      const l = document.createElement("label");
      l.textContent = f.label;
      const i = document.createElement("input");
      i.type = f.type === "number" ? "number" : "text";
      if (f.type === "number") { i.inputMode = f.int ? "numeric" : "decimal"; i.min = "0"; i.step = f.int ? "1" : "any"; }
      i.value = f.value ?? "";
      box.appendChild(l);
      box.appendChild(i);
      return i;
    });
    const actions = document.createElement("div");
    actions.className = "mg-actions";
    const cancel = document.createElement("button");
    cancel.type = "button"; cancel.className = "secondary"; cancel.textContent = "Annuler";
    const ok = document.createElement("button");
    ok.type = "button"; ok.textContent = okText; if (danger) ok.className = "danger";
    actions.appendChild(cancel); actions.appendChild(ok);
    box.appendChild(actions);
    wrap.appendChild(box);

    function close(v) { document.removeEventListener("keydown", onKey); wrap.remove(); resolve(v); }
    function onKey(e) {
      if (e.key === "Escape") close(null);
      if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); close(inputs.map((i) => i.value)); }
    }
    ok.addEventListener("click", () => close(inputs.map((i) => i.value)));
    cancel.addEventListener("click", () => close(null));
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(null); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(wrap);
    if (inputs[0]) { inputs[0].focus(); inputs[0].select(); } else ok.focus();
  });
}
const mgConfirm = (message, okText = "Confirmer", danger = true) => mgDialog({ message, okText, danger }).then((v) => v !== null);

async function refreshStock(id) {
  await Promise.all([loadProducts(), loadPayments(), loadExpenses(), loadSummary()]);
  if (id && openHistory === id) await showMovements(id);
}

/* ---------- Dépenses ---------- */
async function loadExpenses() {
  try {
    const data = await apiJson("/api/expenses");
    expensesCache = data;
    $("expensesList").innerHTML = V2 + (data.length === 0
      ? '<div class="sub" style="margin-top:10px;">Aucune dépense enregistrée.</div>'
      : data.map((x) => `<div class="item-row">
          <div class="item-header"><strong>${escapeHtml(x.label)}</strong><span class="badge inactive">${escapeHtml(x.category)}</span></div>
          <div class="client-meta">Montant : <strong>${formatAmount(x.amount, x.currency)}</strong> • ${escapeHtml(formatDateFr(x.expense_date) || "")}</div>
          ${x._pending ? "" : `<div class="item-actions">
            <button type="button" class="sm secondary" data-exp-edit="${Number(x.id)}">Modifier</button>
            <button type="button" class="sm danger" data-exp-del="${Number(x.id)}">Supprimer</button>
          </div>`}
        </div>`).join(""));
  } catch (err) { $("expensesList").innerHTML = V2 + `<div class="sub">${escapeHtml(err.message)}</div>`; }
}

$("expensesList").addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-exp-edit]");
  const del = e.target.closest("[data-exp-del]");
  if (!ed && !del) return;
  const btn = ed || del;
  const id = Number(btn.dataset.expEdit || btn.dataset.expDel);
  const x = expensesCache.find((v) => Number(v.id) === id);
  if (!x) return;
  try {
    if (del) {
      if (!(await mgConfirm("Supprimer cette dépense ? Elle sera retirée de votre marge et de vos exports.", "Supprimer"))) return;
      btn.disabled = true;
      await api(`/api/expenses/${id}`, { method: "DELETE" });
    } else {
      const v = await mgDialog({ title: "Modifier la dépense", okText: "Enregistrer",
        fields: [{ label: "Libellé", value: x.label }, { label: "Montant (XOF)", value: x.amount, type: "number" }] });
      if (!v) return;
      btn.disabled = true;
      await api(`/api/expenses/${id}`, { method: "PUT", body: { label: v[0].trim(), amount: Number(v[1]), category: x.category } });
    }
    await Promise.all([loadExpenses(), loadSummary()]);
    toast("Dépense mise à jour.");
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});

/* ---------- Stock ---------- */
async function loadProducts() {
  try {
    const data = await apiJson("/api/products");
    productsCache = data;
    fillCredProducts();
    if (data.length === 0) { $("productsList").innerHTML = V2 + '<div class="sub" style="margin-top:10px;">Aucun produit en stock.</div>'; return; }
    $("productsList").innerHTML = V2 + data.map((p) => {
      const isLow = Number(p.stock_quantity) <= Number(p.low_stock_threshold ?? 5);
      const unitMargin = Number(p.price) - Number(p.cost_price || 0);
      return `<div class="item-row">
        <div class="item-header"><strong>${escapeHtml(p.name)}</strong>
          <span class="badge ${isLow ? "pending" : "active"}">${isLow ? "Stock faible" : "En stock"} (${Number(p.stock_quantity)})</span></div>
        <div class="client-meta">Vente : <strong>${formatAmount(p.price, p.currency)}</strong> • Achat : ${formatAmount(p.cost_price, p.currency)} • Marge unitaire : <strong>${formatAmount(unitMargin, p.currency)}</strong></div>
        <div class="item-actions">
          <button type="button" class="sm" data-sell="${Number(p.id)}">Vendre</button>
          <button type="button" class="sm secondary" data-restock="${Number(p.id)}">Entrée de stock</button>
          <button type="button" class="sm secondary" data-prod-hist="${Number(p.id)}">Historique</button>
        </div>
        <div class="item-actions">
          <button type="button" class="sm secondary" data-prod-edit="${Number(p.id)}">Modifier</button>
          <button type="button" class="sm secondary" data-prod-qty="${Number(p.id)}">Corriger le stock</button>
          <button type="button" class="sm danger" data-prod-del="${Number(p.id)}">Supprimer</button>
        </div></div>`;
    }).join("");
  } catch (err) { $("productsList").innerHTML = V2 + `<div class="sub">${escapeHtml(err.message)}</div>`; }
}

// Vente et entrée avec saisie de la quantité (intercepte l'ancien comportement -1 / +1).
$("productsList").addEventListener("click", async (e) => {
  const sell = e.target.closest("[data-sell]");
  const restock = e.target.closest("[data-restock]");
  if (!sell && !restock) return;
  e.stopPropagation();
  const btn = sell || restock;
  const id = Number(btn.dataset.sell || btn.dataset.restock);
  const p = productsCache.find((v) => Number(v.id) === id);
  if (!p) return;
  try {
    let body;
    if (sell) {
      const v = await mgDialog({ title: `Vendre : ${p.name}`, okText: "Encaisser",
        fields: [{ label: "Quantité vendue", value: "1", type: "number", int: true }, { label: "Prix de vente unitaire encaissé (XOF)", value: p.price, type: "number" }] });
      if (!v) return;
      const qty = parseInt(v[0], 10);
      if (!Number.isInteger(qty) || qty <= 0) return toast("Quantité invalide.", true);
      body = { delta: -qty, record_sale: true, unit_price: Math.max(Number(v[1]) || 0, 0) };
    } else {
      const v = await mgDialog({ title: `Entrée de stock : ${p.name}`, okText: "Enregistrer",
        fields: [{ label: "Quantité reçue", value: "1", type: "number", int: true }, { label: "Coût d'achat TOTAL (XOF), 0 si aucun", value: "0", type: "number" }] });
      if (!v) return;
      const qty = parseInt(v[0], 10);
      if (!Number.isInteger(qty) || qty <= 0) return toast("Quantité invalide.", true);
      body = { delta: qty, purchase_cost: Math.max(Number(v[1]) || 0, 0) };
    }
    btn.disabled = true;
    await api(`/api/products/${id}/adjust`, { method: "POST", body });
    await refreshStock(id);
    toast(sell ? "Vente enregistrée." : "Entrée de stock enregistrée.");
  } catch (err) { toast(err.message, true); btn.disabled = false; }
}, true);

async function showMovements(id) {
  const btn = document.querySelector(`[data-prod-hist="${id}"]`);
  const row = btn && btn.closest(".item-row");
  if (!row) return;
  let box = row.querySelector(".mv-box");
  if (!box) { box = document.createElement("div"); box.className = "installment-list mv-box"; row.appendChild(box); }
  box.textContent = "Chargement...";
  try {
    const data = await apiJson(`/api/products/${id}/movements`);
    movementsCache[id] = data;
    box.innerHTML = data.length === 0
      ? "Aucun mouvement enregistré pour ce produit."
      : data.map((m) => {
          const q = Number(m.quantity);
          const qtxt = m.kind === "adjust" ? `${q > 0 ? "+" : ""}${q}` : `×${q}`;
          const amt = m.kind === "adjust" || m.kind === "out" ? "" : ` • ${formatAmount(m.amount)}`;
          const actions = m.kind === "adjust" || m.kind === "credit" ? "" : `<div class="item-actions">
            <button type="button" class="sm secondary" data-mv-edit="${Number(m.id)}" data-pid="${Number(id)}">Modifier</button>
            <button type="button" class="sm danger" data-mv-del="${Number(m.id)}" data-pid="${Number(id)}">Annuler</button></div>`;
          return `<div style="padding:6px 0;border-bottom:1px dashed #334155;">
            ${escapeHtml(formatDateFr(m.created_at) || "")} • <strong>${escapeHtml(MV_LABELS[m.kind] || m.kind)}</strong> ${qtxt}${amt}${actions}</div>`;
        }).join("");
  } catch (err) { box.textContent = err.message; }
}

$("productsList").addEventListener("click", async (e) => {
  const h = e.target.closest("[data-prod-hist]");
  const ed = e.target.closest("[data-mv-edit]");
  const del = e.target.closest("[data-mv-del]");
  if (!h && !ed && !del) return;
  try {
    if (h) {
      const id = Number(h.dataset.prodHist);
      const existing = h.closest(".item-row").querySelector(".mv-box");
      if (existing) { existing.remove(); openHistory = null; return; }
      openHistory = id;
      await showMovements(id);
      return;
    }
    const b = ed || del;
    const mvId = Number(b.dataset.mvEdit || b.dataset.mvDel);
    const pid = Number(b.dataset.pid);
    const m = (movementsCache[pid] || []).find((v) => Number(v.id) === mvId);
    if (!m) return;
    if (del) {
      if (!(await mgConfirm("Annuler ce mouvement ? Le stock et les montants liés seront remis comme avant.", "Annuler le mouvement"))) return;
      await api(`/api/movements/${mvId}`, { method: "DELETE" });
    } else {
      const fields = [{ label: "Quantité", value: m.quantity, type: "number", int: true }];
      if (m.kind !== "out") fields.push({ label: m.kind === "sale" ? "Montant total encaissé (XOF)" : "Coût d'achat total (XOF)", value: m.amount, type: "number" });
      const v = await mgDialog({ title: "Modifier le mouvement", fields, okText: "Enregistrer" });
      if (!v) return;
      const body = { quantity: parseInt(v[0], 10) };
      if (m.kind !== "out") body.amount = Number(v[1]);
      await api(`/api/movements/${mvId}`, { method: "PUT", body });
    }
    await refreshStock(pid);
    toast("Mouvement mis à jour.");
  } catch (err) { toast(err.message, true); }
});

$("productsList").addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-prod-edit]");
  const qty = e.target.closest("[data-prod-qty]");
  const del = e.target.closest("[data-prod-del]");
  if (!ed && !qty && !del) return;
  const btn = ed || qty || del;
  const id = Number(btn.dataset.prodEdit || btn.dataset.prodQty || btn.dataset.prodDel);
  const p = productsCache.find((v) => Number(v.id) === id);
  if (!p) return;
  try {
    if (del) {
      if (!(await mgConfirm(`Supprimer « ${p.name} » du stock ? Les ventes déjà enregistrées ne sont pas modifiées.`, "Supprimer"))) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "DELETE" });
    } else if (qty) {
      const v = await mgDialog({ title: `Corriger le stock : ${p.name}`, okText: "Enregistrer",
        fields: [{ label: "Quantité réelle en stock", value: p.stock_quantity, type: "number", int: true }] });
      if (!v) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "PUT", body: { stock_quantity: parseInt(v[0], 10) } });
    } else {
      const v = await mgDialog({ title: "Modifier le produit", okText: "Enregistrer",
        fields: [{ label: "Nom du produit", value: p.name }, { label: "Prix de vente unitaire (XOF)", value: p.price, type: "number" },
                 { label: "Prix d'achat unitaire (XOF)", value: p.cost_price, type: "number" }] });
      if (!v) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "PUT", body: { name: v[0].trim(), price: Number(v[1]), cost_price: Number(v[2]) } });
    }
    await refreshStock(id);
    toast("Stock mis à jour.");
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});

/* ---------- Crédits : acompte (remplace la fenêtre du navigateur) ---------- */
$("creditsList").addEventListener("click", async (e) => {
  const partial = e.target.closest("[data-credit-partial]");
  if (!partial) return;
  e.stopPropagation();
  const id = Number(partial.dataset.creditPartial);
  try {
    const v = await mgDialog({ title: "Ajouter un acompte", okText: "Encaisser",
      fields: [{ label: "Montant de l'acompte encaissé (XOF)", value: "", type: "number" }] });
    if (!v) return;
    const amount = Number(v[0]);
    if (!Number.isFinite(amount) || amount <= 0) return toast("Montant invalide.", true);
    partial.disabled = true;
    await api(`/api/credits/${id}/settle`, { method: "POST", body: { add_amount: amount } });
    await Promise.all([loadCredits(), loadPayments(), loadSummary()]);
    toast("Encaissement enregistré.");
  } catch (err) { toast(err.message, true); partial.disabled = false; }
}, true);

/* ---------- Déconnexion : confirmation interne s'il reste des opérations hors-ligne ---------- */
$("logoutBtn").addEventListener("click", async (e) => {
  const pending = readQueue().length;
  if (!pending) return; // aucun cas particulier : le comportement d'origine s'applique
  e.stopImmediatePropagation();
  if (!(await mgConfirm(`${pending} opération(s) hors-ligne ne sont pas encore synchronisées et seront perdues. Se déconnecter quand même ?`, "Se déconnecter"))) return;
  isRecoverySession = false;
  await supabaseClient.auth.signOut().catch(() => {});
  Object.keys(localStorage).filter((k) => k.startsWith("mg:")).forEach((k) => localStorage.removeItem(k));
  updateSessionUI(null);
  go("home");
  renderOfflineBar();
}, true);

/* ---------- Images de l'accueil ----------
   Dépose les images dans le dossier "img" à côté de index.html. Un champ vide garde l'illustration actuelle. */
var HOME_PHOTOS = {
  dashboard: "img/dashboard.webp",
  credits: "",
  stock: "img/stock.webp",
  clients: "img/clients.webp",
  expenses: "",
  payments: "",
  exports: "img/exports.webp",
  premium: "img/premium.webp",
};

function renderHome() {
  $("adsColumns").innerHTML = SERVICES.map((s) => {
    const photo = HOME_PHOTOS[s.id] || s.photo;
    return `<article class="ad">
      <div class="ad-media">${photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(s.hook)}" data-sid="${escapeHtml(s.id)}" loading="lazy" decoding="async" />` : ART[s.id]()}</div>
      <div class="ad-body"><span class="ad-tag">${escapeHtml(s.tag)}</span><h3>${escapeHtml(s.hook)}</h3><p>${escapeHtml(s.text)}</p>
        <ul>${s.points.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>
        <button type="button" class="ad-cta" data-go="${s.view}">${escapeHtml(s.cta)}</button></div></article>`;
  }).join("");
  document.querySelectorAll("#adsColumns img").forEach((img) => img.addEventListener("error", () => {
    const s = SERVICES.find((x) => x.id === img.dataset.sid);
    if (s) img.closest(".ad-media").innerHTML = ART[s.id]();
  }, { once: true }));
}
renderHome();

/* ---------- Images dans chaque sous-menu (bannière photo, seulement si une photo existe) ---------- */
var SECTION_IMAGES = {
  dashboard: "dashboard", clients: "clients", subscriptions: "clients", stock: "stock",
  expenses: "expenses", credits: "credits", payments: "payments", exports: "exports", account: "premium",
};
(function () {
  const st = document.createElement("style");
  st.textContent = ".view-banner{border-radius:14px;overflow:hidden;margin-bottom:14px;background:#0f172a;border:1px solid #334155;line-height:0}" +
    ".view-banner img{width:100%;height:150px;object-fit:cover;display:block}";
  document.head.appendChild(st);
})();
function renderSectionBanners() {
  Object.keys(SECTION_IMAGES).forEach((view) => {
    const sec = $(`view-${view}`);
    if (!sec) return;
    const old = sec.querySelector(":scope > .view-banner");
    if (old) old.remove();
    const photo = HOME_PHOTOS[SECTION_IMAGES[view]];
    if (!photo) return;
    const box = document.createElement("div");
    box.className = "view-banner";
    const img = document.createElement("img");
    img.src = photo; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
    img.addEventListener("error", () => box.remove(), { once: true });
    box.appendChild(img);
    sec.insertBefore(box, sec.firstChild);
  });
}
renderSectionBanners();

/* ---------- Sécurité d'affichage : si l'ancien affichage arrive en dernier, on remet le nouveau ---------- */
function guardRender(id, render) {
  const el = $(id);
  new MutationObserver(() => { if (!el.querySelector("[data-edit-v2]")) render(); }).observe(el, { childList: true });
  if (currentUser && !el.querySelector("[data-edit-v2]")) render();
}
guardRender("expensesList", loadExpenses);
guardRender("productsList", loadProducts);

/* ---------- Suppression du compte (exigée par Google Play) ---------- */
(function () {
  const logout = $("logoutBtn");
  const wrap = document.createElement("div");
  wrap.innerHTML = '<button type="button" id="deleteAccountBtn" class="danger">Supprimer mon compte et mes données</button>' +
    '<div class="sub" style="margin:8px 0 0;font-size:12px;">Suppression définitive. <a href="confidentialite.html#suppression" target="_blank" rel="noopener" style="color:#93c5fd;">En savoir plus</a></div>';
  logout.parentNode.insertBefore(wrap, logout);
  $("delet box.className = "installment-list mv-box"; row.appendChild(box); }
  box.textContent = "Chargement...";
  try {
    const data = await apiJson(`/api/products/${id}/movements`);
    movementsCache[id] = data;
    box.innerHTML = data.length === 0
      ? "Aucun mouvement enregistré pour ce produit."
      : data.map((m) => {
          const q = Number(m.quantity);
          const qtxt = m.kind === "adjust" ? `${q > 0 ? "+" : ""}${q}` : `×${q}`;
          const amt = m.kind === "adjust" || m.kind === "out" ? "" : ` • ${formatAmount(m.amount)}`;
          const actions = m.kind === "adjust" || m.kind === "credit" ? "" : `<div class="item-actions">
            <button type="button" class="sm secondary" data-mv-edit="${Number(m.id)}" data-pid="${Number(id)}">Modifier</button>
            <button type="button" class="sm danger" data-mv-del="${Number(m.id)}" data-pid="${Number(id)}">Annuler</button></div>`;
          return `<div style="padding:6px 0;border-bottom:1px dashed #334155;">
            ${escapeHtml(formatDateFr(m.created_at) || "")} • <strong>${escapeHtml(MV_LABELS[m.kind] || m.kind)}</strong> ${qtxt}${amt}${actions}</div>`;
        }).join("");
  } catch (err) { box.textContent = err.message; }
}

$("productsList").addEventListener("click", async (e) => {
  const h = e.target.closest("[data-prod-hist]");
  const ed = e.target.closest("[data-mv-edit]");
  const del = e.target.closest("[data-mv-del]");
  if (!h && !ed && !del) return;
  try {
    if (h) {
      const id = Number(h.dataset.prodHist);
      const existing = h.closest(".item-row").querySelector(".mv-box");
      if (existing) { existing.remove(); openHistory = null; return; }
      openHistory = id;
      await showMovements(id);
      return;
    }
    const b = ed || del;
    const mvId = Number(b.dataset.mvEdit || b.dataset.mvDel);
    const pid = Number(b.dataset.pid);
    const m = (movementsCache[pid] || []).find((v) => Number(v.id) === mvId);
    if (!m) return;
    if (del) {
      if (!(await mgConfirm("Annuler ce mouvement ? Le stock et les montants liés seront remis comme avant.", "Annuler le mouvement"))) return;
      await api(`/api/movements/${mvId}`, { method: "DELETE" });
    } else {
      const fields = [{ label: "Quantité", value: m.quantity, type: "number", int: true }];
      if (m.kind !== "out") fields.push({ label: m.kind === "sale" ? "Montant total encaissé (XOF)" : "Coût d'achat total (XOF)", value: m.amount, type: "number" });
      const v = await mgDialog({ title: "Modifier le mouvement", fields, okText: "Enregistrer" });
      if (!v) return;
      const body = { quantity: parseInt(v[0], 10) };
      if (m.kind !== "out") body.amount = Number(v[1]);
      await api(`/api/movements/${mvId}`, { method: "PUT", body });
    }
    await refreshStock(pid);
    toast("Mouvement mis à jour.");
  } catch (err) { toast(err.message, true); }
});

$("productsList").addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-prod-edit]");
  const qty = e.target.closest("[data-prod-qty]");
  const del = e.target.closest("[data-prod-del]");
  if (!ed && !qty && !del) return;
  const btn = ed || qty || del;
  const id = Number(btn.dataset.prodEdit || btn.dataset.prodQty || btn.dataset.prodDel);
  const p = productsCache.find((v) => Number(v.id) === id);
  if (!p) return;
  try {
    if (del) {
      if (!(await mgConfirm(`Supprimer « ${p.name} » du stock ? Les ventes déjà enregistrées ne sont pas modifiées.`, "Supprimer"))) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "DELETE" });
    } else if (qty) {
      const v = await mgDialog({ title: `Corriger le stock : ${p.name}`, okText: "Enregistrer",
        fields: [{ label: "Quantité réelle en stock", value: p.stock_quantity, type: "number", int: true }] });
      if (!v) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "PUT", body: { stock_quantity: parseInt(v[0], 10) } });
    } else {
      const v = await mgDialog({ title: "Modifier le produit", okText: "Enregistrer",
        fields: [{ label: "Nom du produit", value: p.name }, { label: "Prix de vente unitaire (XOF)", value: p.price, type: "number" },
                 { label: "Prix d'achat unitaire (XOF)", value: p.cost_price, type: "number" }] });
      if (!v) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "PUT", body: { name: v[0].trim(), price: Number(v[1]), cost_price: Number(v[2]) } });
    }
    await refreshStock(id);
    toast("Stock mis à jour.");
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});

/* ---------- Crédits : acompte (remplace la fenêtre du navigateur) ---------- */
$("creditsList").addEventListener("click", async (e) => {
  const partial = e.target.closest("[data-credit-partial]");
  if (!partial) return;
  e.stopPropagation();
  const id = Number(partial.dataset.creditPartial);
  try {
    const v = await mgDialog({ title: "Ajouter un acompte", okText: "Encaisser",
      fields: [{ label: "Montant de l'acompte encaissé (XOF)", value: "", type: "number" }] });
    if (!v) return;
    const amount = Number(v[0]);
    if (!Number.isFinite(amount) || amount <= 0) return toast("Montant invalide.", true);
    partial.disabled = true;
    await api(`/api/credits/${id}/settle`, { method: "POST", body: { add_amount: amount } });
    await Promise.all([loadCredits(), loadPayments(), loadSummary()]);
    toast("Encaissement enregistré.");
  } catch (err) { toast(err.message, true); partial.disabled = false; }
}, true);

/* ---------- Déconnexion : confirmation interne s'il reste des opérations hors-ligne ---------- */
$("logoutBtn").addEventListener("click", async (e) => {
  const pending = readQueue().length;
  if (!pending) return; // aucun cas particulier : le comportement d'origine s'applique
  e.stopImmediatePropagation();
  if (!(await mgConfirm(`${pending} opération(s) hors-ligne ne sont pas encore synchronisées et seront perdues. Se déconnecter quand même ?`, "Se déconnecter"))) return;
  isRecoverySession = false;
  await supabaseClient.auth.signOut().catch(() => {});
  Object.keys(localStorage).filter((k) => k.startsWith("mg:")).forEach((k) => localStorage.removeItem(k));
  updateSessionUI(null);
  go("home");
  renderOfflineBar();
}, true);

/* ---------- Images de l'accueil ----------
   Dépose les images dans le dossier "img" à côté de index.html. Un champ vide garde l'illustration actuelle. */
var HOME_PHOTOS = {
  dashboard: "img/dashboard.webp",
  credits: "",
  stock: "img/stock.webp",
  clients: "img/clients.webp",
  expenses: "",
  payments: "",
  exports: "img/exports.webp",
  premium: "img/premium.webp",
};

function renderHome() {
  $("adsColumns").innerHTML = SERVICES.map((s) => {
    const photo = HOME_PHOTOS[s.id] || s.photo;
    return `<article class="ad">
      <div class="ad-media">${photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(s.hook)}" data-sid="${escapeHtml(s.id)}" loading="lazy" decoding="async" />` : ART[s.id]()}</div>
      <div class="ad-body"><span class="ad-tag">${escapeHtml(s.tag)}</span><h3>${escapeHtml(s.hook)}</h3><p>${escapeHtml(s.text)}</p>
        <ul>${s.points.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>
        <button type="button" class="ad-cta" data-go="${s.view}">${escapeHtml(s.cta)}</button></div></article>`;
  }).join("");
  document.querySelectorAll("#adsColumns img").forEach((img) => img.addEventListener("error", () => {
    const s = SERVICES.find((x) => x.id === img.dataset.sid);
    if (s) img.closest(".ad-media").innerHTML = ART[s.id]();
  }, { once: true }));
}
renderHome();

/* ---------- Images dans chaque sous-menu (bannière photo, seulement si une photo existe) ---------- */
var SECTION_IMAGES = {
  dashboard: "dashboard", clients: "clients", subscriptions: "clients", stock: "stock",
  expenses: "expenses", credits: "credits", payments: "payments", exports: "exports", account: "premium",
};
(function () {
  const st = document.createElement("style");
  st.textContent = ".view-banner{border-radius:14px;overflow:hidden;margin-bottom:14px;background:#0f172a;border:1px solid #334155;line-height:0}" +
    ".view-banner img{width:100%;height:150px;object-fit:cover;display:block}";
  document.head.appendChild(st);
})();
function renderSectionBanners() {
  Object.keys(SECTION_IMAGES).forEach((view) => {
    const sec = $(`view-${view}`);
    if (!sec) return;
    const old = sec.querySelector(":scope > .view-banner");
    if (old) old.remove();
    const photo = HOME_PHOTOS[SECTION_IMAGES[view]];
    if (!photo) return;
    const box = document.createElement("div");
    box.className = "view-banner";
    const img = document.createElement("img");
    img.src = photo; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
    img.addEventListener("error", () => box.remove(), { once: true });
    box.appendChild(img);
    sec.insertBefore(box, sec.firstChild);
  });
}
renderSectionBanners();

/* ---------- Sécurité d'affichage : si l'ancien affichage arrive en dernier, on remet le nouveau ---------- */
function guardRender(id, render) {
  const el = $(id);
  new MutationObserver(() => { if (!el.querySelector("[data-edit-v2]")) render(); }).observe(el, { childList: true });
  if (currentUser && !el.querySelector("[data-edit-v2]")) render();
}
guardRender("expensesList", loadExpenses);
guardRender("productsList", loadProducts);

/* ---------- Suppression du compte (exigée par Google Play) ---------- */
(function () {
  const logout = $("logoutBtn");
  const wrap = document.createElement("div");
  wrap.innerHTML = '<button type="button" id="deleteAccountBtn" class="danger">Supprimer mon compte et mes données</button>' +
    '<div class="sub" style="margin:8px 0 0;font-size:12px;">Suppression définitive. <a href="confidentialite.html#suppression" target="_blank" rel="noopener" style="color:#93c5fd;">En savoir plus</a></div>';
  logout.parentNode.insertBefore(wrap, logout);
  $("deleteAccountBtn").addEventListener("click", async () => {
    const v = await mgDialog({
      title: "Supprimer mon compte",
      message: "Tous vos clients, crédits, stocks, dépenses et encaissements seront effacés définitivement. Cette action est irréversible. Tapez SUPPRIMER pour confirmer.",
      fields: [{ label: "Confirmation", value: "" }], okText: "Supprimer définitivement", danger: true,
    });
    if (!v) return;
    if (v[0].trim().toUpperCase() !== "SUPPRIMER") return toast("Confirmation incorrecte : tapez SUPPRIMER.", true);
    try {
      await api("/api/account", { method: "DELETE", body: { confirm: "SUPPRIMER" } });
      await supabaseClient.auth.signOut().catch(() => {});
      Object.keys(localStorage).filter((k) => k.startsWith("mg:")).forEach((k) => localStorage.removeItem(k));
      updateSessionUI(null);
      go("home");
      renderOfflineBar();
      toast("Votre compte et vos données ont été supprimés.");
    } catch (err) { toast(err.message, true); }
  });
})();

/* ---------- Dossier annuel : bilan pour banques, micro-finance et appels d'offres ---------- */
(function () {
  VIEWS.push("annual");
  const item = document.createElement("button");
  item.type = "button"; item.className = "drawer-item"; item.dataset.go = "annual";
  item.innerHTML = '<span class="ico">&#128209;</span>Dossier annuel (bilan)';
  document.querySelector('.drawer-item[data-go="exports"]').after(item);

  const st = document.createElement("style");
  st.textContent = ".paper{background:#fff;color:#0f172a;border-radius:12px;padding:16px;margin-top:12px}" +
    ".paper h3{margin:14px 0 4px;font-size:14px}.paper h1{font-size:18px;margin:6px 0}.paper p{font-size:12px;margin:3px 0}" +
    ".paper table{width:100%;border-collapse:collapse;font-size:12px;margin:4px 0 8px}" +
    ".paper th,.paper td{border:1px solid #cbd5e1;padding:5px 6px;text-align:right;white-space:nowrap;color:#0f172a}" +
    ".paper th{background:#f1f5f9}.paper th:first-child,.paper td:first-child{text-align:left}.paper .tot td{font-weight:800;background:#f8fafc}" +
    ".paper .sign{display:flex;gap:12px;margin-top:18px}.paper .sign div{flex:1;border:1px solid #94a3b8;height:80px;padding:6px;font-size:11px}" +
    "@media print{body.print-annual #annualDoc,body.print-annual #annualDoc *{visibility:visible!important}" +
    "body.print-annual #annualDoc{position:absolute;left:0;top:0;width:100%;margin:0;border-radius:0}}";
  document.head.appendChild(st);

  const sec = document.createElement("section");
  sec.className = "view"; sec.id = "view-annual";
  sec.innerHTML = `<div class="card"><h2>Profil de l'entreprise</h2><div class="sub">Ces informations figurent en tête du dossier annuel.</div>
    <label for="anName">Raison sociale / nom commercial</label><input id="anName" maxlength="160" />
    <label for="anRccm">N° RCCM</label><input id="anRccm" maxlength="60" />
    <label for="anTax">N° fiscal (IFU / NIF)</label><input id="anTax" maxlength="60" />
    <label for="anAddr">Adresse</label><input id="anAddr" maxlength="200" />
    <label for="anPhone">Téléphone</label><input id="anPhone" maxlength="40" />
    <label for="anMail">E-mail</label><input id="anMail" type="email" maxlength="160" />
    <label for="anLogo">Logo (image)</label><input id="anLogo" type="file" accept="image/*" />
    <img id="anLogoPrev" alt="" style="display:none;max-height:60px;margin-top:8px;background:#fff;border-radius:6px;" />
    <button type="button" id="anSave" class="secondary">Enregistrer le profil</button></div>
    <div class="card"><h2>Dossier annuel</h2>
    <div class="sub">Recettes, coûts, dépenses et marge réelle de l'exercice, mois par mois et produit par produit. Nécessite une connexion Internet.</div>
    <label for="anYear">Exercice</label><select id="anYear"></select>
    <button type="button" id="anShow">Afficher le dossier</button>
    <div class="export-grid"><button type="button" id="anPrint" class="secondary">Imprimer / PDF</button><button type="button" id="anCsv" class="secondary">Excel (CSV)</button></div>
    <button type="button" id="anClose" class="danger">Clôturer l'exercice</button>
    <div id="annualDoc"></div></div>`;
  $("view-exports").after(sec);

  const thisYear = new Date().getFullYear();
  for (let y = thisYear; y >= thisYear - 3; y--) $("anYear").add(new Option(String(y), String(y)));

  const fmt = (n) => Number(n || 0).toLocaleString("fr-FR");
  const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
  let report = null, logoData;

  async function loadProfile() {
    try {
      const p = await apiJson("/api/company");
      $("anName").value = p.legal_name || ""; $("anRccm").value = p.rccm || ""; $("anTax").value = p.tax_id || "";
      $("anAddr").value = p.address || ""; $("anPhone").value = p.phone || ""; $("anMail").value = p.email || "";
      if (p.logo) { $("anLogoPrev").src = p.logo; $("anLogoPrev").style.display = "block"; }
    } catch {}
  }
  $("anLogo").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 240 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      logoData = c.toDataURL("image/jpeg", 0.8);
      $("anLogoPrev").src = logoData; $("anLogoPrev").style.display = "block";
      URL.revokeObjectURL(url);
    };
    img.onerror = () => toast("Image illisible.", true);
    img.src = url;
  });
  $("anSave").addEventListener("click", async () => {
    try {
      await api("/api/company", { method: "PUT", body: { legal_name: $("anName").value, rccm: $("anRccm").value, tax_id: $("anTax").value,
        address: $("anAddr").value, phone: $("anPhone").value, email: $("anMail").value, ...(logoData !== undefined ? { logo: logoData } : {}) } });
      toast("Profil enregistré.");
    } catch (err) { toast(err.message, true); }
  });

  function render(r) {
    report = r;
    const p = r.profile || {}, t = r.totals, k = r.revenue_by_kind;
    const row = (label, v, cls = "") => `<tr class="${cls}"><td>${escapeHtml(label)}</td><td>${fmt(v)}</td></tr>`;
    const cats = Object.entries(r.expense_by_category).map(([c, v]) => row(c, v)).join("");
    const closed = r.closure ? `Exercice clôturé le ${escapeHtml(formatDateFr(r.closure.closed_at) || "")} • Référence : <strong>${escapeHtml(r.closure.reference)}</strong>`
      : "Exercice non clôturé : document provisoire.";
    $("annualDoc").className = "paper";
    $("annualDoc").innerHTML = `
      ${p.logo ? `<img src="${escapeHtml(p.logo)}" alt="" style="max-height:60px;float:right;" />` : ""}
      <h1>${escapeHtml(p.legal_name || "Nom de l'entreprise à renseigner")}</h1>
      <p>${[p.rccm && "RCCM : " + escapeHtml(p.rccm), p.tax_id && "N° fiscal : " + escapeHtml(p.tax_id)].filter(Boolean).join(" • ")}</p>
      <p>${[p.address, p.phone, p.email].filter(Boolean).map(escapeHtml).join(" • ")}</p>
      <h1 style="margin-top:14px;">État récapitulatif d'activité, exercice ${Number(r.year)}</h1>
      <p>${closed} • Édité le ${escapeHtml(formatDateFr(r.generated_at) || "")} • Monnaie : ${escapeHtml(r.currency)}</p>
      <h3>1. Synthèse de l'exercice</h3>
      <table><tbody>${row("Ventes de produits", k.sale)}${row("Abonnements clients", k.subscription)}${row("Acomptes et règlements de crédits", k.credit)}${k.other ? row("Autres recettes", k.other) : ""}
        ${row("TOTAL DES RECETTES", t.revenue, "tot")}${row("Coût d'achat des produits vendus", t.cost)}${cats}${row("Total des dépenses d'exploitation", t.expenses)}
        ${row("MARGE RÉELLE (résultat de gestion)", t.margin, "tot")}</tbody></table>
      <p>Pour information : achats de stock de l'exercice ${fmt(r.supplies_info)} (non déduits ici, leur coût passe par le coût d'achat des produits vendus).</p>
      <p>Situation à la date d'édition : crédits clients restant à encaisser ${fmt(r.as_of.unpaid_credits)} • valeur du stock au prix d'achat ${fmt(r.as_of.stock_value)}.</p>
      <h3>2. Comparatif des exercices</h3>
      <div class="table-wrap"><table><thead><tr><th>Exercice</th><th>Recettes</th><th>Coût des ventes</th><th>Dépenses</th><th>Marge réelle</th></tr></thead><tbody>
        ${r.comparison.map((c) => `<tr><td>${Number(c.year)}</td><td>${fmt(c.revenue)}</td><td>${fmt(c.cost)}</td><td>${fmt(c.expenses)}</td><td>${fmt(c.margin)}</td></tr>`).join("")}</tbody></table></div>
      <h3>3. Détail mensuel</h3>
      <div class="table-wrap"><table><thead><tr><th>Mois</th><th>Recettes</th><th>Coût des ventes</th><th>Dépenses</th><th>Marge</th></tr></thead><tbody>
        ${r.months.map((m) => `<tr><td>${MONTHS[m.month - 1]}</td><td>${fmt(m.revenue)}</td><td>${fmt(m.cost)}</td><td>${fmt(m.expenses)}</td><td>${fmt(m.margin)}</td></tr>`).join("")}
        <tr class="tot"><td>Total</td><td>${fmt(t.revenue)}</td><td>${fmt(t.cost)}</td><td>${fmt(t.expenses)}</td><td>${fmt(t.margin)}</td></tr></tbody></table></div>
      <h3>4. Détail par produit</h3>
      <div class="table-wrap"><table><thead><tr><th>Produit</th><th>Stock initial</th><th>Entrées</th><th>Vendus comptant</th><th>Vendus à crédit</th><th>Ventes comptant</th><th>Ventes à crédit</th><th>Coût</th><th>Marge</th><th>Stock final</th></tr></thead><tbody>
        ${r.products.length ? r.products.map((x) => `<tr><td>${escapeHtml(x.name)}</td><td>${fmt(x.stock_start)}</td><td>${fmt(x.entries)}</td><td>${fmt(x.sold_qty)}</td><td>${fmt(x.credit_qty)}</td><td>${fmt(x.sales_amount)}</td><td>${fmt(x.credit_amount)}</td><td>${fmt((Number(x.sales_cost) || 0) + (Number(x.credit_cost) || 0))}</td><td>${fmt(x.margin)}</td><td>${fmt(x.stock_end)}</td></tr>`).join("") : '<tr><td colspan="10">Aucun produit.</td></tr>'}</tbody></table></div>
      <p>Le détail par produit ne couvre que les mouvements de stock enregistrés dans Margeo. La marge par produit inclut les ventes à crédit, même non encore encaissées ; la marge réelle globale ne compte que les sommes encaissées.</p>
      <p><em>Ce document est un état de gestion établi à partir des données saisies par le gérant dans Margeo. Il n'est pas certifié par un expert-comptable.</em></p>
      <div class="sign"><div>Signature du gérant</div><div>Cachet de l'entreprise</div></div>`;
    $("anClose").disabled = Boolean(r.closure);
    $("anClose").textContent = r.closure ? "Exercice clôturé" : "Clôturer l'exercice";
  }

  async function showReport() {
    try { render(await apiJson(`/api/report/annual?year=${encodeURIComponent($("anYear").value)}`)); }
    catch (err) { toast(err.message, true); }
  }
  $("anShow").addEventListener("click", showReport);
  $("anYear").addEventListener("change", showReport);

  $("anPrint").addEventListener("click", () => {
    if (!report) return toast("Affichez d'abord le dossier.", true);
    document.body.classList.add("print-annual");
    window.addEventListener("afterprint", () => document.body.classList.remove("print-annual"), { once: true });
    window.print();
  });

  $("anCsv").addEventListener("click", () => {
    if (!report) return toast("Affichez d'abord le dossier.", true);
    const r = report, p = r.profile || {}, t = r.totals;
    const cell = (v) => typeof v === "number" ? String(v) : `"${String(v ?? "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
    const rows = [
      [p.legal_name || "", `Exercice ${r.year}`, r.closure ? `Référence ${r.closure.reference}` : "Non clôturé"],
      [`RCCM ${p.rccm || ""}`, `N° fiscal ${p.tax_id || ""}`], [],
      ["SYNTHÈSE"], ["Ventes de produits", r.revenue_by_kind.sale], ["Abonnements clients", r.revenue_by_kind.subscription],
      ["Acomptes et règlements de crédits", r.revenue_by_kind.credit], ["Total des recettes", t.revenue], ["Coût d'achat des produits vendus", t.cost],
      ...Object.entries(r.expense_by_category).map(([c, v]) => [c, v]), ["Total des dépenses d'exploitation", t.expenses], ["Marge réelle", t.margin], [],
      ["COMPARATIF"], ["Exercice", "Recettes", "Coût des ventes", "Dépenses", "Marge"], ...r.comparison.map((c) => [String(c.year), c.revenue, c.cost, c.expenses, c.margin]), [],
      ["DÉTAIL MENSUEL"], ["Mois", "Recettes", "Coût des ventes", "Dépenses", "Marge"], ...r.months.map((m) => [MONTHS[m.month - 1], m.revenue, m.cost, m.expenses, m.margin]), [],
      ["DÉTAIL PAR PRODUIT"], ["Produit", "Stock initial", "Entrées", "Vendus comptant", "Vendus à crédit", "Ventes comptant", "Ventes à crédit", "Coût", "Marge", "Stock final"],
      ...r.products.map((x) => [x.name, x.stock_start, x.entries, x.sold_qty, x.credit_qty || 0, x.sales_amount, x.credit_amount || 0, (Number(x.sales_cost) || 0) + (Number(x.credit_cost) || 0), x.margin, x.stock_end]), [],
      ["État de gestion établi à partir des données saisies par le gérant dans Margeo, non certifié par un expert-comptable."],
    ];
    const csv = "\uFEFF" + rows.map((x) => x.map(cell).join(";")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `margeo-dossier-annuel-${r.year}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href);
  });

  $("anClose").addEventListener("click", async () => {
    const y = Number($("anYear").value);
    if (!(await mgConfirm(`Clôturer l'exercice ${y} ? Le dossier est figé avec les chiffres d'aujourd'hui et un numéro de référence. Il ne pourra plus être modifié ni rouvert.`, "Clôturer"))) return;
    try { await api("/api/report/close", { method: "POST", body: { year: y } }); toast("Exercice clôturé."); await showReport(); }
    catch (err) { toast(err.message, true); }
  });

  const baseGo = go;
  go = function (view, fromHistory) {
    baseGo(view, fromHistory);
    if (view === "annual" && currentUser) { loadProfile(); showReport(); }
  };
})();

/* ---------- Vente à crédit rattachée à un produit ---------- */
function fillCredProducts() {
  const sel = $("credProduct");
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = '<option value="">-- Aucun (crédit libre) --</option>' +
    productsCache.map((p) => `<option value="${Number(p.id)}">${escapeHtml(p.name)} (stock ${Number(p.stock_quantity)})</option>`).join("");
  if (prev) sel.value = prev;
}
(function () {
  const form = $("creditForm");
  const submitBtn = form.querySelector('button[type="submit"]');
  const box = document.createElement("div");
  box.innerHTML = '<label for="credProduct">Produit vendu à crédit (optionnel)</label><select id="credProduct"></select>' +
    '<label for="credQty">Quantité</label><input id="credQty" type="number" min="1" step="1" value="1" inputmode="numeric" />';
  form.insertBefore(box, submitBtn);
  fillCredProducts();

  const autofill = () => {
    const p = productsCache.find((v) => String(v.id) === $("credProduct").value);
    if (!p) return;
    const q = Math.max(parseInt($("credQty").value, 10) || 1, 1);
    $("credTotal").value = Number(p.price) * q;
    $("credDesc").value = `${p.name} × ${q}`;
  };
  $("credProduct").addEventListener("change", autofill);
  $("credQty").addEventListener("input", autofill);

  form.addEventListener("submit", async (e) => {
    const pid = $("credProduct").value;
    if (!pid) return; // crédit libre : comportement d'origine
    e.preventDefault();
    e.stopImmediatePropagation();
    submitBtn.disabled = true;
    try {
      await api("/api/credits", { method: "POST", body: {
        client_name: $("credClientName").value.trim(), client_phone: $("credClientPhone").value.trim(), description: $("credDesc").value.trim(),
        total_amount: Number($("credTotal").value), paid_amount: Number($("credPaid").value || 0), due_date: $("credDueDate").value || null,
        product_id: Number(pid), quantity: parseInt($("credQty").value, 10) } });
      form.reset();
      fillCredProducts();
      await Promise.all([loadCredits(), loadPayments(), loadSummary(), loadProducts()]);
      toast("Crédit enregistré, stock mis à jour.");
    } catch (err) { toast(err.message, true); }
    finally { submitBtn.disabled = false; }
  }, true);
})();

/* ---------- Offre Gratuite, essai Premium de 14 jours et message d'achat ---------- */
var PLAN = null;

(function () {
  const st = document.createElement("style");
  st.textContent = ".mg-msg{white-space:pre-line}" +
    ".plan-banner{display:none;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;padding:12px 14px;border-radius:12px;background:#172554;border:1px solid #3b82f6;color:#dbeafe;font-size:14px}" +
    ".plan-banner.show{display:flex}.plan-banner button{width:auto;margin:0;padding:8px 12px;font-size:13px;background:#3b82f6;color:#fff}";
  document.head.appendChild(st);

  // Bandeau en haut du tableau de bord
  const banner = document.createElement("div");
  banner.id = "planBanner";
  banner.className = "plan-banner";
  $("view-dashboard").insertBefore(banner, $("view-dashboard").firstChild);
})();

var paywallOpen = false;
async function paywall(reason) {
  if (paywallOpen) return;
  paywallOpen = true;
  const price = PLAN ? Number(PLAN.price) : 5000;
  const lead = reason && reason.length < 220 ? reason : "Cette fonction fait partie du Pack Premium.";
  const v = await mgDialog({
    title: "Passez au Pack Premium",
    message: `${lead}\n\nAvec le Pack Premium :\n• Clients, crédits et produits illimités\n• Dossier annuel pour banques, micro-finance et appels d'offres\n• Exports comptables et reçus à votre nom\n\n${price.toLocaleString("fr-FR")} XOF par mois, ou ${(price * 10).toLocaleString("fr-FR")} XOF par an (2 mois offerts). Paiement par Mobile Money ou carte.`,
    okText: "Voir le Pack Premium",
  });
  paywallOpen = false;
  if (v) go("account");
}

// Tout message d'erreur qui parle du Pack Premium devient une invitation claire à s'abonner.
const baseToast = toast;
toast = function (text, isError = false) {
  if (isError && /Pack Premium/.test(String(text))) { paywall(String(text)); return; }
  baseToast(text, isError);
};

function applyPlanUI() {
  if (!PLAN) return;
  const b = $("planBadge"), t = $("premiumStatusText"), banner = $("planBanner");
  const price = Number(PLAN.price).toLocaleString("fr-FR");
  const limits = `${PLAN.clients} / ${PLAN.clientsLimit} clients • ${PLAN.credits} / ${PLAN.creditsLimit} crédits en cours • ${PLAN.products} / ${PLAN.productsLimit} produits`;
  banner.classList.remove("show");
  if (PLAN.plan === "trial") {
    b.textContent = `Essai Premium : ${PLAN.daysLeft} j`;
    b.className = "badge pending";
    t.innerHTML = `Essai Premium gratuit : il vous reste <strong>${PLAN.daysLeft} jour${PLAN.daysLeft > 1 ? "s" : ""}</strong>. Tout est ouvert. Ensuite : ${escapeHtml(limits)}, sans dossier annuel ni exports comptables. Premium : ${price} XOF/mois.`;
    banner.innerHTML = `<span>&#127873; <strong>Essai Premium gratuit</strong> : ${PLAN.daysLeft} jour${PLAN.daysLeft > 1 ? "s" : ""} restant${PLAN.daysLeft > 1 ? "s" : ""}. Testez le dossier annuel et les exports.</span><button type="button" data-go="account">Voir l'offre</button>`;
    banner.classList.add("show");
  } else if (PLAN.plan === "free") {
    b.textContent = "Offre Gratuite";
    b.className = "badge inactive";
    t.innerHTML = `Offre gratuite (essai terminé) : ${escapeHtml(limits)}. Premium : ${price} XOF/mois, avec dossier annuel et exports comptables.`;
    banner.innerHTML = `<span>&#128081; <strong>Offre gratuite</strong> : passez au Premium pour lever les limites et ouvrir le dossier annuel.</span><button type="button" data-go="account">Passer au Premium</button>`;
    banner.classList.add("show");
  }
}

// On lit le plan dans la synthèse déjà chargée par l'application, sans requête supplémentaire.
const baseApi = api;
api = async function (path, opts) {
  const res = await baseApi(path, opts);
  if (path === "/api/summary") {
    res.clone().json().then((s) => {
      PLAN = { plan: s.plan, daysLeft: s.trial_days_left, price: s.premium_plan_amount,
        clients: s.total_clients, clientsLimit: s.free_plan_limit, credits: s.active_credits, creditsLimit: s.free_credits_limit,
        products: s.total_products, productsLimit: s.free_products_limit };
      setTimeout(applyPlanUI, 0); // après la mise à jour d'origine de l'écran
    }).catch(() => {});
  }
  return res;
};

// Dossier annuel : on bloque l'ouverture dès que l'on sait que l'essai est terminé (le serveur bloque dans tous les cas).
const goBeforePlan = go;
go = function (view, fromHistory) {
  if (view === "annual" && PLAN && PLAN.plan === "free") { paywall("Le dossier annuel est réservé au Pack Premium."); return; }
  goBeforePlan(view, fromHistory);
};

// Reçus à son nom : réservés au Premium après l'essai.
const baseShowReceipt = showReceipt;
showReceipt = function (i) {
  if (PLAN && PLAN.plan === "free") { paywall("Les reçus à votre nom sont réservés au Pack Premium."); return; }
  baseShowReceipt(i);
};

/* ---------- File hors-ligne propre à chaque utilisateur (sans modifier index.html) ----------
   L'application range ses opérations en attente sous la clé "mg:queue". On l'associe ici à l'identifiant du compte connecté :
   chaque compte a sa propre liste, et une opération ne part jamais sur le compte d'une autre personne. */
(function () {
  const rawGet = Storage.prototype.getItem, rawSet = Storage.prototype.setItem, rawRemove = Storage.prototype.removeItem;
  const map = (store, k) => (store === localStorage && k === "mg:queue" ? "mg:queue:" + (currentUser ? currentUser.id : "anon") : k);
  Storage.prototype.getItem = function (k) { return rawGet.call(this, map(this, k)); };
  Storage.prototype.setItem = function (k, v) { return rawSet.call(this, map(this, k), v); };
  Storage.prototype.removeItem = function (k) { return rawRemove.call(this, map(this, k)); };
  renderOfflineBar();
})();

/* ---------- CAPTCHA anti-robots (Cloudflare Turnstile) ----------
   Inactif tant que TURNSTILE_SITE_KEY est vide : l'application fonctionne alors exactement comme avant.
   La clé du site est publique. La clé secrète se saisit UNIQUEMENT dans Supabase, jamais ici. */
var TURNSTILE_SITE_KEY = "";

(function () {
  if (!TURNSTILE_SITE_KEY) return;
  let token = "", widgetId = null;
  const btn = $("authSubmitBtn");
  const box = document.createElement("div");
  box.id = "captchaBox";
  box.style.margin = "12px 0 0";
  btn.parentNode.insertBefore(box, btn);

  // Sécurité : si le widget ne se charge pas, le bouton se débloque (l'inscription reste possible tant que Supabase n'impose pas le CAPTCHA).
  btn.disabled = true;
  const unlock = () => { btn.disabled = false; };
  const failSafe = setTimeout(unlock, 12000);

  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  script.async = true;
  script.defer = true;
  script.onload = () => {
    widgetId = turnstile.render(box, {
      sitekey: TURNSTILE_SITE_KEY, theme: "dark", language: "fr",
      callback: (t) => { token = t; clearTimeout(failSafe); unlock(); },
      "expired-callback": () => { token = ""; btn.disabled = true; },
      "error-callback": () => { token = ""; unlock(); },
    });
  };
  script.onerror = unlock;
  document.head.appendChild(script);

  // Un jeton ne sert qu'une fois : on relance le test après chaque tentative.
  const renew = () => {
    token = "";
    if (widgetId !== null && window.turnstile) { btn.disabled = true; turnstile.reset(widgetId); setTimeout(unlock, 12000); }
  };

  const auth = supabaseClient.auth;
  const original = {
    signUp: auth.signUp.bind(auth),
    signInWithPassword: auth.signInWithPassword.bind(auth),
    resetPasswordForEmail: auth.resetPasswordForEmail.bind(auth),
  };
  auth.signUp = async (c) => {
    try { return await original.signUp({ ...c, options: { ...c.options, captchaToken: token || undefined } }); } finally { renew(); }
  };
  auth.signInWithPassword = async (c) => {
    try { return await original.signInWithPassword({ ...c, options: { ...c.options, captchaToken: token || undefined } }); } finally { renew(); }
  };
  auth.resetPasswordForEmail = async (email, opts) => {
    try { return await original.resetPasswordForEmail(email, { ...opts, captchaToken: token || undefined }); } finally { renew(); }
  };
})();
