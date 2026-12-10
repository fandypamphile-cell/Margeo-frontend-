/* Margeo : dépenses modifiables, stock avec quantités, historique des mouvements (modifier / annuler).
   Chargé après le script principal de index.html. */

var expensesCache = [], productsCache = [], movementsCache = {}, openHistory = null;
var MV_LABELS = { in: "Entrée", sale: "Vente", out: "Sortie", adjust: "Correction" };

async function refreshStock(id) {
  await Promise.all([loadProducts(), loadPayments(), loadExpenses(), loadSummary()]);
  if (id && openHistory === id) await showMovements(id);
}

/* ---------- Dépenses ---------- */
async function loadExpenses() {
  try {
    const data = await apiJson("/api/expenses");
    expensesCache = data;
    $("expensesList").innerHTML = data.length === 0
      ? '<div class="sub" style="margin-top:10px;">Aucune dépense enregistrée.</div>'
      : data.map((x) => `<div class="item-row">
          <div class="item-header"><strong>${escapeHtml(x.label)}</strong><span class="badge inactive">${escapeHtml(x.category)}</span></div>
          <div class="client-meta">Montant : <strong>${formatAmount(x.amount, x.currency)}</strong> • ${escapeHtml(formatDateFr(x.expense_date) || "")}</div>
          ${x._pending ? "" : `<div class="item-actions">
            <button type="button" class="sm secondary" data-exp-edit="${Number(x.id)}">Modifier</button>
            <button type="button" class="sm danger" data-exp-del="${Number(x.id)}">Supprimer</button>
          </div>`}
        </div>`).join("");
  } catch (err) { $("expensesList").innerHTML = `<div class="sub">${escapeHtml(err.message)}</div>`; }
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
      if (!confirm("Supprimer cette dépense ? Elle sera retirée de votre marge et de vos exports.")) return;
      btn.disabled = true;
      await api(`/api/expenses/${id}`, { method: "DELETE" });
    } else {
      const label = window.prompt("Libellé :", x.label);
      if (label === null) return;
      const amount = window.prompt("Montant (XOF) :", x.amount);
      if (amount === null) return;
      btn.disabled = true;
      await api(`/api/expenses/${id}`, { method: "PUT", body: { label: label.trim(), amount: Number(amount), category: x.category } });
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
    if (data.length === 0) { $("productsList").innerHTML = '<div class="sub" style="margin-top:10px;">Aucun produit en stock.</div>'; return; }
    $("productsList").innerHTML = data.map((p) => {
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
  } catch (err) { $("productsList").innerHTML = `<div class="sub">${escapeHtml(err.message)}</div>`; }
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
    const q = window.prompt(sell ? `Quantité vendue de « ${p.name} » :` : `Quantité reçue de « ${p.name} » :`, "1");
    if (q === null) return;
    const qty = parseInt(q, 10);
    if (!Number.isInteger(qty) || qty <= 0) return toast("Quantité invalide.", true);
    let body;
    if (sell) {
      const price = window.prompt("Prix de vente unitaire encaissé (XOF) :", p.price);
      if (price === null) return;
      body = { delta: -qty, record_sale: true, unit_price: Math.max(Number(price) || 0, 0) };
    } else {
      const cost = window.prompt("Coût d'achat TOTAL de cette entrée (XOF) — 0 si aucun :", "0");
      if (cost === null) return;
      body = { delta: qty, purchase_cost: Math.max(Number(cost) || 0, 0) };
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
          const actions = m.kind === "adjust" ? "" : `<div class="item-actions">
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
      if (!confirm("Annuler ce mouvement ? Le stock et les montants liés seront remis comme avant.")) return;
      await api(`/api/movements/${mvId}`, { method: "DELETE" });
    } else {
      const q = window.prompt("Quantité :", m.quantity);
      if (q === null) return;
      const body = { quantity: parseInt(q, 10) };
      if (m.kind !== "out") {
        const a = window.prompt(m.kind === "sale" ? "Montant total encaissé (XOF) :" : "Coût d'achat total (XOF) :", m.amount);
        if (a === null) return;
        body.amount = Number(a);
      }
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
      if (!confirm(`Supprimer « ${p.name} » du stock ? Les ventes déjà enregistrées ne sont pas modifiées.`)) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "DELETE" });
    } else if (qty) {
      const q = window.prompt(`Quantité réelle en stock pour « ${p.name} » :`, p.stock_quantity);
      if (q === null) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "PUT", body: { stock_quantity: parseInt(q, 10) } });
    } else {
      const name = window.prompt("Nom du produit :", p.name);
      if (name === null) return;
      const price = window.prompt("Prix de vente unitaire (XOF) :", p.price);
      if (price === null) return;
      const cost = window.prompt("Prix d'achat unitaire (XOF) :", p.cost_price);
      if (cost === null) return;
      btn.disabled = true;
      await api(`/api/products/${id}`, { method: "PUT", body: { name: name.trim(), price: Number(price), cost_price: Number(cost) } });
    }
    await refreshStock(id);
    toast("Stock mis à jour.");
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});

/* ---------- Images réelles de l'accueil ----------
   1) Dépose tes images dans un dossier "img" à côté de index.html (ex : img/stock.webp).
   2) Renseigne ci-dessous le chemin de chaque image. Un champ vide garde l'illustration actuelle. */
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
  // Si une image est introuvable, on remet l'illustration d'origine au lieu d'un cadre cassé.
  document.querySelectorAll("#adsColumns img").forEach((img) => img.addEventListener("error", () => {
    const s = SERVICES.find((x) => x.id === img.dataset.sid);
    if (s) img.closest(".ad-media").innerHTML = ART[s.id]();
  }, { once: true }));
}
renderHome();

/* ---------- Images dans chaque sous-menu ----------
   Une bannière photo en haut de chaque page de fonction. Elle utilise les images de HOME_PHOTOS ci-dessus :
   une fonction sans photo n'affiche pas de bannière (aucune fausse illustration chiffrée dans les vraies pages). */
var SECTION_IMAGES = {
  dashboard: "dashboard",
  clients: "clients",
  subscriptions: "clients",
  stock: "stock",
  expenses: "expenses",
  credits: "credits",
  payments: "payments",
  exports: "exports",
  account: "premium",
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
    img.src = photo;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => box.remove(), { once: true }); // image introuvable : on retire la bannière
    box.appendChild(img);
    sec.insertBefore(box, sec.firstChild);
  });
}
renderSectionBanners();
