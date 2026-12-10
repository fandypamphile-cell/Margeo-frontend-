/* Margeo : dépenses et stock modifiables, quantités, historique des mouvements,
   fenêtres de saisie internes (sans le nom du site) et images. Chargé après le script principal de index.html. */

var expensesCache = [], productsCache = [], movementsCache = {}, openHistory = null;
var MV_LABELS = { in: "Entrée", sale: "Vente", out: "Sortie", adjust: "Correction" };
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
