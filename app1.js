function safeLoad(key, fallback){
  try{
    const raw = localStorage.getItem(key);
    if(!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  }catch(e){ return fallback; }
}

function normKey(s){ return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }

function normalizeBatches(it){
  if(!Array.isArray(it.batches)) it.batches = [];
  const rawQ = Number(it.q);
  const hasExplicitQ = !Number.isNaN(rawQ);

  if (hasExplicitQ && rawQ <= 0) {
    it.batches = it.batches.map(b => ({ ...b, qty: 0 }));
    it.q = 0;
    return it;
  }

  if(it.batches.length === 0 && hasExplicitQ && rawQ > 0){
    it.batches.push({ qty: rawQ, mfg: it.mfg || '', exp: it.exp || '' });
  }

  it.batches.sort((a, b) => (!a.exp && !b.exp) ? 0 : !a.exp ? 1 : !b.exp ? -1 : String(a.exp).localeCompare(String(b.exp)));
  const batchSum = Number(it.batches.reduce((sum, b) => sum + Number(b.qty || 0), 0).toFixed(3));

  if (hasExplicitQ && Math.abs(rawQ - batchSum) > 0.0001 && it.batches.length > 0) {
    let remainingToAssign = rawQ;
    it.batches = it.batches.map(b => {
      const assign = Math.max(0, Math.min(Number(b.qty || 0), remainingToAssign));
      remainingToAssign = Number((remainingToAssign - assign).toFixed(3));
      return { ...b, qty: assign };
    });
    if (remainingToAssign > 0) {
      it.batches[0].qty = Number((Number(it.batches[0].qty || 0) + remainingToAssign).toFixed(3));
    }
    it.q = Number(rawQ.toFixed(3));
  } else {
    it.q = batchSum;
  }

  const first = it.batches.find(b => Number(b.qty || 0) > 0) || it.batches[0];
  if(first){ it.mfg = first.mfg || it.mfg || ''; it.exp = first.exp || it.exp || ''; }
  return it;
}

window.items = safeLoad('ph_items', null);
if(!Array.isArray(window.items) || window.items.length === 0){
  window.items = JSON.parse(JSON.stringify(DEFAULT_ITEMS));
}
window.items = window.items.map(normalizeBatches);
let items = window.items;

let catalog = safeLoad('ph_catalog', {});
if(!catalog || typeof catalog !== 'object') catalog = {};
items.forEach(it => {
  const k = normKey(it.n);
  if(k && !catalog[k]) catalog[k] = { name: it.n, serial: it.serial || '', cat: it.c || '' };
});

let sales = safeLoad('ph_sales', []); if(!Array.isArray(sales)) sales = [];
let bankTx = safeLoad('ph_bank', []); if(!Array.isArray(bankTx)) bankTx = [];
let compDebts = safeLoad('ph_comp_debts', []); if(!Array.isArray(compDebts)) compDebts = [];
let unmetRequests = safeLoad('ph_unmet', []); if(!Array.isArray(unmetRequests)) unmetRequests = [];
let clearanceLogs = safeLoad('ph_clearance_logs', []); if(!Array.isArray(clearanceLogs)) clearanceLogs = [];
const CLOUD_REPORT_URL = 'https://script.google.com/macros/s/AKfycbwbkDrINvLUP4UYkKYQKrSkDY4uGbFMnJCuhAnlpPnrarNYOhUafFwmULVb2frZz-5gtA/exec';
let settings = safeLoad('ph_set', { name:"صيدليتي", phone:"", alertPhone:"", address:"", aya:"﴿وَإِذَا مَرِضْتُ فَهُوَ يَشْفِينِ﴾", signature:"", gasUrl: CLOUD_REPORT_URL });
settings.gasUrl = CLOUD_REPORT_URL;

let lastAutoBackupDate = localStorage.getItem('ph_last_pdf_date') || '';
let lastDriveSyncDate = localStorage.getItem('ph_last_drive_date') || '';
let lastExpiryAlertDate = localStorage.getItem('ph_last_exp_alert') || '';
let latestAlertMessage = '', cart = [], selectedCat = '', topPeriod = 'day', editingIdx = null, scannerLoaded = false, deferredPrompt = null;

function fmt(n){ return Math.round(Number(n||0)).toLocaleString('en-US') + ' ج'; }
function todayISO(){ return new Date().toISOString().slice(0,10); }
function signatureLine(){ const sig = (settings.signature || '').trim(); return sig ? `التوقيع: ${sig}` : 'التوقيع: ______________________'; }

function daysUntilExp(expStr){
  if(!expStr) return null;
  const now = new Date(); now.setHours(0,0,0,0);
  const exp = new Date(expStr + 'T00:00:00');
  if(isNaN(exp.getTime())) return null;
  return Math.ceil((exp.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
}

// 1. فحص تواريخ الصلاحية فقط (مستقل تماماً عن الكمية)
function getExpiryWarnings(){
  const expired = [], soon = [], expiredItems = [];
  items.forEach(it => {
    const blist = Array.isArray(it.batches) && it.batches.length ? it.batches : [{ qty: it.q, exp: it.exp }];
    let itemHasExpiredBatch = false;
    blist.forEach((b, idx) => {
      const d = daysUntilExp(b.exp);
      if(d === null) return;
      const tag = blist.length > 1 ? ` [دفعة ${idx+1}: ${Number(b.qty || 0)} علبة]` : '';
      if(d < 0) {
        itemHasExpiredBatch = true;
        expired.push(`${it.n}${tag} (انتهاء الصلاحية: ${b.exp} | المتبقي: ${Number(it.q || 0)})`);
      } else if(Number(b.qty || 0) > 0 && d <= 30) {
        soon.push(`${it.n}${tag} (ينتهي خلال ${d} يوم)`);
      }
    });
    if (itemHasExpiredBatch) {
      expiredItems.push(it);
    }
  });
  return { expired, soon, expiredItems };
}

// 2. الأصناف المنتهية كمية فقط (الرصيد <= 0)
function getOutOfStockItems(){
  return items.filter(it => Number(it.q || 0) <= 0);
}

// 3. الأصناف الناقصة كمية فقط (0 < الرصيد <= 5)
function getLowStockItems(){
  return items.filter(it => Number(it.q || 0) > 0 && Number(it.q || 0) <= 5);
}

// جميع العناصر القابلة للتصفية (منتهية صلاحية أو منتهية كمية)
function getClearableExpiredAndOutItems(){
  const { expiredItems } = getExpiryWarnings();
  const outQtyItems = getOutOfStockItems();
  const map = new Map();

  expiredItems.forEach(it => {
    const k = normKey(it.n);
    if (!k) return;
    map.set(k, {
      item: it,
      reasonLabel: `منتهي صلاحية (${it.exp || '-'}) — المتبقي: ${Number(it.q || 0)}`,
      type: 'expired_date'
    });
  });

  outQtyItems.forEach(it => {
    const k = normKey(it.n);
    if (!k) return;
    if (map.has(k)) {
      const prev = map.get(k);
      prev.reasonLabel = `منتهي صلاحية (${it.exp || '-'}) ومنتهي كمية (0)`;
      prev.type = 'both';
    } else {
      map.set(k, {
        item: it,
        reasonLabel: 'منتهي كمية (الرصيد: 0)',
        type: 'out_qty'
      });
    }
  });

  return Array.from(map.values());
}

function getTodayClearanceReport(){
  const td = todayISO();
  const todayClearances = clearanceLogs.filter(c => c.date === td);
  const { expiredItems } = getExpiryWarnings();
  const outStock = getOutOfStockItems();
  const lowStock = getLowStockItems();

  return {
    date: td,
    expiredDateCount: expiredItems.length,
    expiredDateItems: expiredItems.map(i => `${i.n} (${i.exp || '-'})`),
    outOfStockCount: outStock.length,
    outOfStockItems: outStock.map(i => i.n),
    lowStockCount: lowStock.length,
    lowStockItems: lowStock.map(i => `${i.n} (${i.q})`),
    clearedCount: todayClearances.reduce((acc, row) => acc + (row.items ? row.items.length : 0), 0),
    clearedEntries: todayClearances
  };
}

function attachAlertsToDailyReportPayload(payload){
  const base = (payload && typeof payload === 'object') ? payload : {};
  const report = getTodayClearanceReport();
  return {
    ...base,
    dailyAlertsSummary: report,
    expiredDateList: report.expiredDateItems,
    outOfStockList: report.outOfStockItems,
    lowStockList: report.lowStockItems,
    clearedItemsToday: report.clearedEntries
  };
}

if (typeof window.buildDailyBackupPayload === 'function') {
  const _origBuildDaily = window.buildDailyBackupPayload;
  window.buildDailyBackupPayload = function(...args){
    return attachAlertsToDailyReportPayload(_origBuildDaily.apply(this, args));
  };
}

function save(skipCloud = false){
  try{
    items = items.map(normalizeBatches);
    window.items = items;
    window.clearanceLogs = clearanceLogs;
    window.getTodayClearanceReport = getTodayClearanceReport;
    window.attachAlertsToDailyReportPayload = attachAlertsToDailyReportPayload;
    settings.gasUrl = CLOUD_REPORT_URL;
    localStorage.setItem('ph_items', JSON.stringify(items));
    localStorage.setItem('ph_catalog', JSON.stringify(catalog));
    localStorage.setItem('ph_sales', JSON.stringify(sales));
    localStorage.setItem('ph_bank', JSON.stringify(bankTx));
    localStorage.setItem('ph_comp_debts', JSON.stringify(compDebts));
    localStorage.setItem('ph_unmet', JSON.stringify(unmetRequests));
    localStorage.setItem('ph_clearance_logs', JSON.stringify(clearanceLogs));
    localStorage.setItem('ph_set', JSON.stringify(settings));
    if(!skipCloud && typeof syncTodayOperationsToCloud === 'function') syncTodayOperationsToCloud();
  }catch(e){}
}

function upsertCatalog(name, serial, cat){
  const k = normKey(name);
  if(!k) return;
  const prev = catalog[k] || { name: name.trim(), serial: '', cat: '' };
  catalog[k] = { name: name.trim() || prev.name, serial: String(serial || '').trim() || prev.serial || '', cat: cat || prev.cat || '' };
}

function findCatalogMatch(qStr){
  const q = normKey(qStr);
  if(!q) return null;
  if(catalog[q]) return catalog[q];
  return Object.values(catalog).find(c => normKey(c.serial) === q && q !== '') || null;
}

function findItemMatch(qStr){
  const q = normKey(qStr);
  if(!q) return null;
  const bySerial = items.find(i => normKey(i.serial) === q && q !== '');
  if(bySerial) return bySerial;
  return items.find(i => normKey(i.n) === q) || null;
}

window.findCatalogMatch = findCatalogMatch;
window.findItemMatch = findItemMatch;

// نافذة تأكيد التصفية بزر موافق وإلغاء
function showClearanceConfirmModal(selectedNames, onConfirm){
  const existing = document.getElementById('clearanceConfirmOverlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'clearanceConfirmOverlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;z-index:99999;padding:16px;';

  const box = document.createElement('div');
  box.style.cssText = 'background:#fff;border-radius:14px;max-width:420px;width:100%;padding:20px;box-shadow:0 12px 30px rgba(0,0,0,0.22);text-align:right;font-family:inherit;';

  box.innerHTML = `
    <h3 style="margin:0 0 8px;color:#0f172a;font-size:18px;">تأكيد تصفية وحذف الأصناف</h3>
    <p style="margin:0 0 12px;color:#475569;font-size:14px;">سيتم حذف الأصناف المحددة التالية من المخزون وحفظ العملية في تقرير النسخة اليومية:</p>
    <div style="max-height:170px;overflow:auto;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px;margin-bottom:16px;font-size:13px;">
      ${selectedNames.map(n => `<div style="padding:3px 0;">• <b>${n}</b></div>`).join('')}
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;">
      <button type="button" id="cancelClearanceBtn" style="padding:8px 16px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-weight:700;cursor:pointer;">إلغاء</button>
      <button type="button" id="confirmClearanceBtn" style="padding:8px 18px;border-radius:8px;border:none;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;">موافق</button>
    </div>
  `;

  overlay.appendChild(box);
  document.body.appendChild(overlay);

  document.getElementById('cancelClearanceBtn').onclick = () => overlay.remove();
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  document.getElementById('confirmClearanceBtn').onclick = () => {
    overlay.remove();
    if (typeof onConfirm === 'function') onConfirm();
  };
}

// عرض قائمة الأصناف المنتهية (منتهية صلاحية أو منتهية كمية) مع "حدد للتصفية" وزر "تصفية"
function openOutOfStockClearancePanel(){
  const clearableEntries = getClearableExpiredAndOutItems();
  const existing = document.getElementById('alertsClearanceDrawer');
  if (existing) existing.remove();

  const panel = document.createElement('div');
  panel.id = 'alertsClearanceDrawer';
  panel.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.5);display:flex;align-items:center;justify-content:center;z-index:99990;padding:14px;';

  const card = document.createElement('div');
  card.style.cssText = 'background:#fff;border-radius:14px;max-width:490px;width:100%;max-height:85vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 14px 34px rgba(0,0,0,0.24);text-align:right;';

  const listHtml = clearableEntries.length
    ? clearableEntries.map((entry, i) => {
        const it = entry.item;
        return `
          <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px;border-bottom:1px solid #e2e8f0;cursor:pointer;">
            <div>
              <b>${i + 1}. ${it.n}</b>
              ${it.serial ? `<span style="color:#64748b;font-size:12px;">[${it.serial}]</span>` : ''}
              <div style="color:#dc2626;font-size:12px;font-weight:700;">${entry.reasonLabel}</div>
            </div>
            <span style="display:inline-flex;align-items:center;gap:6px;background:#fef2f2;border:1px solid #fecaca;padding:6px 10px;border-radius:8px;font-size:13px;font-weight:700;color:#991b1b;">
              <input type="checkbox" class="clearance-item-chk" value="${encodeURIComponent(it.n)}" style="width:16px;height:16px;cursor:pointer;">
              <span>حدد للتصفية</span>
            </span>
          </label>
        `;
      }).join('')
    : `<div style="padding:24px;text-align:center;color:#64748b;">لا توجد أصناف منتهية صلاحية أو منتهية كمية حالياً.</div>`;

  card.innerHTML = `
    <div style="padding:14px 16px;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:space-between;">
      <b>🔔 تصفية الأصناف المنتهية (${clearableEntries.length})</b>
      <button type="button" id="closeClearancePanelBtn" style="background:transparent;border:none;color:#fff;font-size:18px;cursor:pointer;">✕</button>
    </div>
    <div style="padding:8px 14px;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">
      مشمول ضمن تقرير اليوم والنسخة اليومية تلقائياً.
    </div>
    <div style="overflow:auto;flex:1;">${listHtml}</div>
    <div style="padding:12px 16px;background:#f8fafc;border-top:1px solid #e2e8f0;display:flex;gap:10px;justify-content:space-between;align-items:center;">
      <button type="button" id="closeClearancePanelBtn2" style="padding:8px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-weight:700;cursor:pointer;">إغلاق</button>
      <button type="button" id="runClearanceActionBtn" ${clearableEntries.length ? '' : 'disabled'} style="padding:9px 18px;border-radius:8px;border:none;background:${clearableEntries.length ? '#0f766e' : '#94a3b8'};color:#fff;font-weight:700;cursor:${clearableEntries.length ? 'pointer' : 'not-allowed'};">تصفية</button>
    </div>
  `;

  panel.appendChild(card);
  document.body.appendChild(panel);

  const closePanel = () => panel.remove();
  document.getElementById('closeClearancePanelBtn').onclick = closePanel;
  document.getElementById('closeClearancePanelBtn2').onclick = closePanel;
  panel.addEventListener('click', (e) => { if (e.target === panel) closePanel(); });

  const runBtn = document.getElementById('runClearanceActionBtn');
  if (runBtn) {
    runBtn.onclick = () => {
      const checked = Array.from(panel.querySelectorAll('.clearance-item-chk:checked')).map(el => decodeURIComponent(el.value));
      if (!checked.length) {
        alert('يرجى تحديد صنف واحد على الأقل عبر خيار "حدد للتصفية".');
        return;
      }

      showClearanceConfirmModal(checked, () => {
        const checkedKeys = new Set(checked.map(n => normKey(n)));
        const removedItems = items.filter(it => checkedKeys.has(normKey(it.n)));

        items = items.filter(it => !checkedKeys.has(normKey(it.n)));
        window.items = items;

        clearanceLogs.push({
          id: 'clr_' + Date.now(),
          date: todayISO(),
          time: new Date().toTimeString().slice(0, 8),
          reason: 'تصفية أصناف منتهية (صلاحية / كمية)',
          items: removedItems.map(r => ({
            name: r.n,
            serial: r.serial || '',
            category: r.c || '',
            exp: r.exp || '',
            qtyAtClearance: Number(r.q || 0)
          }))
        });

        save();
        renderDash();
        if (typeof renderInv === 'function') {
          renderInv(document.getElementById('invSearch')?.value || '');
        }
        closePanel();
        alert(`تمت تصفية وحذف (${removedItems.length}) صنف من المخزون وحفظ العملية في تقرير النسخة اليومية.`);
      });
    };
  }
}

window.openOutOfStockClearancePanel = openOutOfStockClearancePanel;

document.addEventListener('click', (e) => {
  const trigger = e.target.closest('#alertBox, #alertBellBtn, #alertsBtn, [data-action="alerts"], [onclick*="checkExpiryAlerts"], [onclick*="sendAlertsToPhone"]');
  if (!trigger) return;
  if (trigger.id === 'alertBox' && e.target.closest('button')) return;
  e.preventDefault();
  openOutOfStockClearancePanel();
});

function triggerLocalNotification(title, body){
  const report = getTodayClearanceReport();
  const dailyPart = `تقرير اليوم (${report.date}): منتهية صلاحية (${report.expiredDateCount})، منتهية كمية (${report.outOfStockCount})، ناقصة (${report.lowStockCount})، مُصفّاة اليوم (${report.clearedCount})`;
  latestAlertMessage = `${title}\n${body}\n${dailyPart}`;
  const banner = document.getElementById('alertBox'), txt = document.getElementById('alertText');
  if(banner && txt){ txt.innerHTML = `<b>${title}</b> — ${body} <span style="display:block;font-size:12px;color:#334155;margin-top:3px;">${dailyPart}</span>`; banner.classList.remove('hidden'); }
  if("Notification" in window && Notification.permission === "granted"){ try{ new Notification(title, { body: `${body} | ${dailyPart}` }); }catch(e){} }
}

function sendAlertsToPhone(){
  const rawPhone = (settings.alertPhone || settings.phone || '').replace(/[^\d]/g, '');
  const report = getTodayClearanceReport();
  const fallbackMsg = `تقرير التنبيهات اليومي (${report.date}): منتهية صلاحية (${report.expiredDateCount})، منتهية كمية (${report.outOfStockCount})، ناقصة (${report.lowStockCount})`;
  const msg = latestAlertMessage || fallbackMsg;
  if(!rawPhone) return alert('أضف رقم الهاتف لتلقي التنبيهات في الإعدادات أولاً.');
  window.open(`https://wa.me/${rawPhone}?text=${encodeURIComponent(msg)}`, '_blank');
}

function checkExpiryAlerts(manual){
  const outStock = getOutOfStockItems();
  const lowStock = getLowStockItems();
  const { expired, soon } = getExpiryWarnings();
  if(!outStock.length && !lowStock.length && !expired.length && !soon.length && !manual) return;
  const td = todayISO();
  if(!manual && lastExpiryAlertDate === td) return;
  const parts = [];
  if(expired.length) parts.push(`منتهية صلاحية (${expired.length}): ${expired.slice(0,3).join('، ')}`);
  if(outStock.length) parts.push(`منتهية كمية (${outStock.length}): ${outStock.slice(0,3).map(i => i.n).join('، ')}`);
  if(lowStock.length) parts.push(`ناقصة (${lowStock.length}): ${lowStock.slice(0,3).map(i => `${i.n} (${i.q})`).join('، ')}`);
  triggerLocalNotification('تقرير التنبيهات اليومي', parts.join(' | ') || 'لا توجد نواقص حالياً');
  lastExpiryAlertDate = td;
  localStorage.setItem('ph_last_exp_alert', td);
}

function hideScriptUrlFieldInSettings(){
  const gasInput = document.getElementById('sGasUrl');
  if (!gasInput) return;
  gasInput.value = CLOUD_REPORT_URL;
  gasInput.readOnly = true;
  gasInput.disabled = true;
  gasInput.style.display = 'none';

  const lbl = document.querySelector('label[for="sGasUrl"]');
  if (lbl) lbl.style.display = 'none';
  if (gasInput.previousElementSibling && gasInput.previousElementSibling.tagName === 'LABEL') {
    gasInput.previousElementSibling.style.display = 'none';
  }
}

function populateSettingsInputs(){
  if(document.getElementById('sName')) document.getElementById('sName').value = settings.name || '';
  if(document.getElementById('sPhone')) document.getElementById('sPhone').value = settings.phone || '';
  if(document.getElementById('sAlertPhone')) document.getElementById('sAlertPhone').value = settings.alertPhone || '';
  if(document.getElementById('sAddress')) document.getElementById('sAddress').value = settings.address || '';
  if(document.getElementById('sAya')) document.getElementById('sAya').value = settings.aya || '';
  if(document.getElementById('sSignature')) document.getElementById('sSignature').value = settings.signature || '';
  settings.gasUrl = CLOUD_REPORT_URL;
  hideScriptUrlFieldInSettings();
}

document.addEventListener('DOMContentLoaded', hideScriptUrlFieldInSettings);

function show(id, btn){
  document.querySelectorAll('.page-section').forEach(d => d.classList.add('hidden'));
  const target = document.getElementById(id);
  if(target) target.classList.remove('hidden');
  document.querySelectorAll('nav button[data-tab]').forEach(b => b.classList.remove('on'));
  if(btn) btn.classList.add('on');
  if(id === 'inv') renderInv(document.getElementById('invSearch')?.value || '');
  if(id === 'rep') renderRep();
  if(id === 'debts') renderDebts();
  if(id === 'compDebts') renderCompDebts();
  if(id === 'sale'){ renderSale(); renderUnmetList(); }
  if(id === 'set') populateSettingsInputs();
  renderDash();
}

function fillCategoriesUI(){
  const sel = document.getElementById('nCat');
  if(sel) sel.innerHTML = CATEGORIES.map(c => `<option value="${c}">${c}</option>`).join('');
  const wrap = document.getElementById('catButtons');
  if(wrap){
    wrap.innerHTML = CATEGORIES.map(c => {
      const act = selectedCat === c ? 'active' : '';
      return `<button type="button" class="cat-pill ${act}" data-cat="${encodeURIComponent(c)}" onclick="selectCategory(decodeURIComponent(this.dataset.cat))">${c}</button>`;
    }).join('');
  }
}

function selectCategory(cat){ selectedCat = selectedCat === cat ? '' : cat; fillCategoriesUI(); renderSale(); }
function stockTotalValue(){ return items.reduce((sum, it) => sum + (Number(it.s||0) * Number(it.q||0)), 0); }

function setTopPeriod(p, btn){
  topPeriod = p;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.remove('active'));
  if(btn) btn.classList.add('active');
  renderTopSales();
}

function renderTopSales(){
  const el = document.getElementById('topList');
  if(!el) return;
  const td = todayISO();
  let filteredSales = [];

  if (topPeriod === 'day') {
    filteredSales = sales.filter(s => String(s.date || '').slice(0, 10) === td);
  } else {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const daysBack = topPeriod === 'week' ? 6 : 29;
    const minDateObj = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
    const minDate = minDateObj.toISOString().slice(0, 10);
    filteredSales = sales.filter(s => String(s.date || '').slice(0, 10) >= minDate);
  }

  const cnt = {};
  filteredSales.forEach(s => {
    (s.items || []).forEach(it => {
      const name = String(it.n || '').trim();
      if (!name) return;
      cnt[name] = (cnt[name] || 0) + Number(it.qtyBoxes || it.qty || 1);
    });
  });

  const rows = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const periodLabel = topPeriod === 'day' ? 'اليوم' : topPeriod === 'week' ? 'هذا الأسبوع' : 'هذا الشهر';
  el.innerHTML = rows.length
    ? rows.map(e => `<div style="padding:4px 0">• <b>${e[0]}</b> — ${Number(e[1]).toFixed(1).replace(/\.0$/,'')} علبة</div>`).join('')
    : `لا توجد مبيعات في ${periodLabel}`;
}

function renderMarketDemand(){
  const el = document.getElementById('marketDemandList');
  if(!el) return;

  const stats = {};
  unmetRequests.forEach(u => {
    const rawName = String(u.name || '').trim();
    const k = normKey(rawName);
    if(!k) return;

    const matchedStock = findItemMatch(rawName) || findItemMatch(u.serial);
    if (matchedStock && Number(matchedStock.q || 0) > 0) {
      return;
    }

    if(!stats[k]){
      const c = findCatalogMatch(rawName) || findCatalogMatch(u.serial);
      stats[k] = {
        name: rawName,
        serial: String(u.serial || (c ? c.serial : '') || '').trim(),
        unmetCount: 0,
        requestsTimes: 0
      };
    } else if (u.serial && !stats[k].serial) {
      stats[k].serial = String(u.serial).trim();
    }
    stats[k].unmetCount += Number(u.qty || 1);
    stats[k].requestsTimes += 1;
  });

  const ranked = Object.values(stats)
    .sort((a, b) => (b.unmetCount - a.unmetCount) || (b.requestsTimes - a.requestsTimes))
    .slice(0, 6);

  el.innerHTML = ranked.length
    ? ranked.map((r, i) => `
        <div class="item">
          <div>
            <b>${i+1}. ${r.name}</b> ${r.serial ? `<span class="cat">[${r.serial}]</span>` : ''}
            <br><small style="color:#475569">عدد مرات الطلب: ${r.requestsTimes}</small>
          </div>
          <div style="text-align:left"><span class="low">طلب غير متوفر: ${r.unmetCount}</span></div>
        </div>
      `).join('')
    : '<div style="color:#64748b">لا توجد طلبات غير متوفرة مسجلة حالياً.</div>';
}


function renderDash(){
  const td = todayISO(), t = sales.filter(s => s.date === td), sumT = t.reduce((a,s) => a + Number(s.total||0), 0);
  const outStock = getOutOfStockItems();
  const lowItems = getLowStockItems();
  const { expired, soon } = getExpiryWarnings();
  const clearableCount = getClearableExpiredAndOutItems().length;
  const alertCount = clearableCount + lowItems.length + soon.length;
  const clearanceReport = getTodayClearanceReport();

  document.getElementById('dToday').textContent = fmt(sumT);
  document.getElementById('dTodayN').textContent = t.length + ' فاتورة';
  document.getElementById('dStockVal').textContent = fmt(stockTotalValue());
  document.getElementById('dItems').textContent = items.length + ' صنف';
  document.getElementById('dCompRem').textContent = fmt(compDebts.reduce((a,c) => a + Number(c.remaining||0), 0));
  document.getElementById('dCompCnt').textContent = compDebts.length + ' سجل';
  document.getElementById('dLow').textContent = alertCount + ' صنف';
  document.getElementById('phName').textContent = '💊 ' + (settings.name || 'صيدليتي');
  document.getElementById('phAya').textContent = settings.aya || '﴿وَإِذَا مَرِضْتُ فَهُوَ يَشْفِينِ﴾';

  const lines = [];
  lines.push(`<div style="font-size:12px;color:#0f172a;background:#f1f5f9;padding:6px 8px;border-radius:8px;margin-bottom:6px;">📋 <b>التقرير اليومي (${td}):</b> منتهية صلاحية (${clearanceReport.expiredDateCount}) • منتهية كمية (${outStock.length}) • ناقصة (${lowItems.length}) • مُصفّاة اليوم (${clearanceReport.clearedCount}) <button type="button" onclick="openOutOfStockClearancePanel()" style="margin-right:6px;padding:3px 8px;border-radius:6px;border:none;background:#0f172a;color:#fff;font-size:11px;cursor:pointer;">عرض وتصفية المنتهية (${clearableCount})</button></div>`);
  expired.forEach(x => lines.push(`<div class="low">📅 منتهي صلاحية: ${x}</div>`));
  outStock.forEach(i => lines.push(`<div class="low">⛔ منتهي كمية: ${i.n} - المتبقي 0</div>`));
  soon.forEach(x => lines.push(`<div style="color:#b45309;font-weight:700">⏳ قارب الانتهاء: ${x}</div>`));
  lowItems.forEach(i => lines.push(`<div>⚠️ ناقص: ${i.n} - المتبقي ${i.q}</div>`));
  document.getElementById('lowList').innerHTML = lines.join('');

  renderTopSales();
  renderMarketDemand();
}

// --- جزء الماسح ---
let activeScanTarget = null;
let _camStream = null, _camScanTimer = null, _camTarget = 'sale', _zxingInst = null, _scanLocked = false, _isDecodingFrame = false;

function clearManualScanInput() {
  const manual = document.getElementById('manualScanInput');
  if (manual) {
    manual.value = '';
    manual.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function detectScanModeFromTarget(target) {
  if (target === 'add' || target === 'unmet' || target === 'sale') {
    return target;
  }
  const el = typeof target === 'string'
    ? (document.getElementById(target) || document.querySelector(target))
    : target;

  if (el) {
    if (el.id === 'nSerial' || el.closest?.('#addModal, #addDrugModal, #add, [data-mode="add"]')) {
      return 'add';
    }
    if (el.id === 'uSerial' || el.closest?.('#unmetModal, [data-mode="unmet"]')) {
      return 'unmet';
    }
  }
  return _camTarget || 'sale';
}

function openScannerModalUI() {
  clearManualScanInput();
  const modal = document.getElementById('scannerModal');
  if (modal) {
    modal.classList.add('open');
    modal.classList.add('show');
    modal.classList.add('active');
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  }
}

function closeScannerModalUI() {
  clearManualScanInput();
  const modal = document.getElementById('scannerModal');
  if (modal) {
    modal.classList.remove('open');
    modal.classList.remove('show');
    modal.classList.remove('active');
    modal.style.display = 'none';
  }
}

function scrollToRelevantData(mode) {
  setTimeout(() => {
    let targetEl = null;
    if (mode === 'add') {
      targetEl = document.getElementById('nSerial') || document.getElementById('nName') || document.getElementById('add');
    } else if (mode === 'unmet') {
      targetEl = document.getElementById('uSerial') || document.getElementById('uDrugName');
    } else {
      targetEl = document.getElementById('search') || document.getElementById('scannedDrugInfo') || document.getElementById('scanResultDetails');
    }
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (targetEl && typeof targetEl.focus === 'function' && (targetEl.tagName === 'INPUT' || targetEl.tagName === 'SELECT')) {
      try { targetEl.focus({ preventScroll: true }); } catch (_) {}
    }
  }, 120);
}

function triggerScanner(target) {
  activeScanTarget = target || null;
  if (typeof target === 'string' && target !== 'add' && target !== 'sale' && target !== 'unmet') {
    activeScanTarget = document.getElementById(target) || document.querySelector(target);
  }
  _camTarget = detectScanModeFromTarget(target);

  openScannerModalUI();
  const badge = document.getElementById('scannerEngineBadge');
  if (badge) badge.textContent = 'جاري تشغيل الاسكنر...';

  if (typeof startScanner === 'function') {
    startScanner();
  }
}

let companyBarcodes = safeLoad('ph_company_barcodes', {});
if(!companyBarcodes || typeof companyBarcodes !== 'object') companyBarcodes = {};
if(Array.isArray(typeof DEFAULT_COMPANY_BARCODES !== 'undefined' ? DEFAULT_COMPANY_BARCODES : null)){
  DEFAULT_COMPANY_BARCODES.forEach(entry => {
    const k = normKey(entry.name);
    if(!k) return;
    if(!companyBarcodes[k]) companyBarcodes[k] = { name: entry.name.trim(), barcode: String(entry.barcode || '').trim() };
    else if(entry.barcode && !companyBarcodes[k].barcode) companyBarcodes[k].barcode = String(entry.barcode).trim();
  });
}

function saveCompanyBarcode(name, barcode, cat){
  const cleanName = String(name || '').trim();
  const cleanCode = String(barcode || '').trim();
  const k = normKey(cleanName);
  if(!k) return;
  const prev = companyBarcodes[k] || { name: cleanName, barcode: '' };
  companyBarcodes[k] = { name: cleanName || prev.name, barcode: cleanCode || prev.barcode || '' };
  try{ localStorage.setItem('ph_company_barcodes', JSON.stringify(companyBarcodes)); }catch(_){}
  if(typeof upsertCatalog === 'function') upsertCatalog(cleanName, cleanCode || prev.barcode || '', cat || '');
}

function lookupCompanyBarcodeByName(name){
  const k = normKey(name);
  if(!k) return '';
  if(companyBarcodes[k] && companyBarcodes[k].barcode) return companyBarcodes[k].barcode;
  const hitCat = typeof findCatalogMatch === 'function' ? findCatalogMatch(name) : null;
  return (hitCat && hitCat.serial) ? String(hitCat.serial).trim() : '';
}

function autoFillCompanyBarcode(nameInputId, serialInputId, forceOverwrite = false){
  const nEl = document.getElementById(nameInputId), sEl = document.getElementById(serialInputId);
  if(!nEl || !sEl) return;
  const code = lookupCompanyBarcodeByName(nEl.value);
  if(code && (forceOverwrite || !sEl.value.trim())) sEl.value = code;
}

function playBeepSound(){
  try{
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if(!AudioCtx) return;
    const ctx = new AudioCtx(), osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'square'; osc.frequency.setValueAtTime(1850, ctx.currentTime);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.15);
    if (navigator.vibrate) navigator.vibrate(50);
    setTimeout(() => ctx.close().catch(() => {}), 220);
  }catch(_){}
}

function ensureZXingScript(){
  return new Promise((resolve) => {
    if(window.ZXing && window.ZXing.BrowserMultiFormatReader) return resolve(window.ZXing);
    if(!navigator.onLine) return resolve(null);
    const sc = document.createElement('script');
    sc.src = 'https://unpkg.com/@zxing/library@latest/umd/index.min.js';
    sc.async = true;
    sc.onload = () => resolve(window.ZXing && window.ZXing.BrowserMultiFormatReader ? window.ZXing : null);
    sc.onerror = () => resolve(null);
    document.head.appendChild(sc);
  });
}

let scannerStream = null;
let scannerRunning = false;
let scannerTorchOn = false;

function stopScanner() {
  scannerRunning = false;
  _isDecodingFrame = false;
  if (_camScanTimer) {
    clearInterval(_camScanTimer);
    _camScanTimer = null;
  }
  if (scannerStream) {
    try { scannerStream.getTracks().forEach(t => t.stop()); } catch (_) {}
    scannerStream = null;
  }
  if (_camStream) {
    try { _camStream.getTracks().forEach(t => t.stop()); } catch (_) {}
    _camStream = null;
  }
  const vid = document.getElementById('scanVideo') || document.getElementById('camVideo');
  if (vid) {
    try {
      vid.pause();
      vid.srcObject = null;
    } catch (_) {}
  }
  const statusEl = document.getElementById('scanStatus');
  if (statusEl) statusEl.innerText = "تم إيقاف المسح";
}

window.closeScanner = function () {
  _scanLocked = false;
  stopScanner();
  closeScannerModalUI();
};

function notifyScanMessage(msg, isError = false) {
  const statusEl = document.getElementById('scanStatus');
  const badge = document.getElementById('scannerEngineBadge');
  const hint = document.getElementById('scanHint');
  if (statusEl) {
    statusEl.innerHTML = isError
      ? `<span style="color:#dc2626;font-weight:700">${msg}</span>`
      : `<span style="color:#0d7a3e;font-weight:700">${msg}</span>`;
  }
  if (badge) badge.textContent = msg;
  if (hint) hint.textContent = msg;
  if (isError) {
    triggerLocalNotification('تنبيه الماسح', msg);
  }
}

function setSerialFieldValue(code) {
  const serEl = document.getElementById('nSerial');
  if (serEl) {
    serEl.value = code;
    serEl.dispatchEvent(new Event('input', { bubbles: true }));
    serEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (typeof activeScanTarget !== 'undefined' && activeScanTarget && 'value' in activeScanTarget) {
    activeScanTarget.value = code;
    activeScanTarget.dispatchEvent(new Event('input', { bubbles: true }));
    activeScanTarget.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function applyCodeToSystem(rawCode) {
  const code = String(rawCode || '').trim();
  if (!code || _scanLocked) return;
  _scanLocked = true;

  playBeepSound();
  stopScanner();
  closeScannerModalUI();

  const hitItem = typeof findItemMatch === 'function' ? findItemMatch(code) : null;
  const hitCat = typeof findCatalogMatch === 'function' ? findCatalogMatch(code) : null;

  if (_camTarget === 'add') {
    setSerialFieldValue(code);
    const nameEl = document.getElementById('nName');
    const src = hitItem || hitCat;
    if (src && nameEl && !nameEl.value.trim()) {
      nameEl.value = src.n || src.name || '';
    }
    notifyScanMessage(`تم نقل الرقم إلى خانة رقم الشركة: ${code}`);
    scrollToRelevantData('add');
    setTimeout(() => { _scanLocked = false; }, 350);
    return;
  }

  if (_camTarget === 'unmet') {
    const uSerEl = document.getElementById('uSerial');
    const uNameEl = document.getElementById('uDrugName');
    if (uSerEl) uSerEl.value = code;
    if (hitItem && uNameEl && !uNameEl.value) uNameEl.value = hitItem.n;
    else if (hitCat && uNameEl && !uNameEl.value) uNameEl.value = hitCat.name;
    scrollToRelevantData('unmet');
    setTimeout(() => { _scanLocked = false; }, 350);
    return;
  }

  const sEl = document.getElementById('search');
  if (sEl) {
    sEl.value = code;
    sEl.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (typeof activeScanTarget !== 'undefined' && activeScanTarget && 'value' in activeScanTarget && activeScanTarget !== sEl) {
    activeScanTarget.value = code;
    activeScanTarget.dispatchEvent(new Event('input', { bubbles: true }));
    activeScanTarget.dispatchEvent(new Event('change', { bubbles: true }));
  }

  if (!hitItem) {
    const msg = `هذا الدواء غير موجود في المخزون (${code})`;
    notifyScanMessage(msg, true);
    if (typeof renderSale === 'function') renderSale();
    scrollToRelevantData('sale');
    alert(msg);
    setTimeout(() => { _scanLocked = false; }, 450);
    return;
  }

  const qtyNow = Number(hitItem.q || 0);
  if (qtyNow <= 0) {
    const msg = `هذا الدواء منتهي كمية في المخزون: ${hitItem.n} (${code})`;
    notifyScanMessage(msg, true);
    if (typeof renderSale === 'function') renderSale();
    scrollToRelevantData('sale');
    alert(msg);
    setTimeout(() => { _scanLocked = false; }, 450);
    return;
  }

  if (sEl) {
    sEl.value = hitItem.serial || hitItem.n || code;
    sEl.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const infoBox = document.getElementById('scannedDrugInfo') || document.getElementById('scanResultDetails');
  if (infoBox) {
    infoBox.innerHTML = `
      <div><b>الرقم:</b> ${hitItem.serial || code}</div>
      <div><b>الاسم:</b> ${hitItem.n}</div>
      <div><b>الفئة:</b> ${hitItem.c || '-'}</div>
      <div><b>الرصيد المتاح:</b> ${qtyNow} علبة</div>
      <div><b>سعر البيع:</b> ${fmt(hitItem.s || 0)}</div>
      <div><b>تاريخ الانتهاء:</b> ${hitItem.exp || '-'}</div>
    `;
  }

  const idx = items.indexOf(hitItem);
  if (idx >= 0 && typeof addSaleItem === 'function') {
    addSaleItem(idx, 'box', 1);
  }
  if (typeof renderSale === 'function') {
    renderSale();
  }

  notifyScanMessage(`تم: ${hitItem.n} (${qtyNow} متوفر)`);
  scrollToRelevantData('sale');
  setTimeout(() => { _scanLocked = false; }, 350);
}

function onScan(code) {
  applyCodeToSystem(code);
}

window.applyScannedCode = function (rawCode) {
  _scanLocked = false;
  applyCodeToSystem(rawCode);
};

async function captureAndDecodePhoto(isAuto = false) {
  if (_scanLocked || _isDecodingFrame) return;

  const manual = document.getElementById('manualScanInput');
  const typedCode = manual ? String(manual.value || '').trim() : '';
  if (!isAuto && typedCode) {
    _scanLocked = false;
    onScan(typedCode);
    return;
  }

  const vid = document.getElementById('scanVideo') || document.getElementById('camVideo');
  if (!vid || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) {
    if (!isAuto) notifyScanMessage('انتظر ظهور صورة الكاميرا أو اكتب الرقم يدوياً', true);
    return;
  }

  _isDecodingFrame = true;
  try {
    const ZX = await ensureZXingScript();
    if (!ZX || typeof ZX.BrowserMultiFormatReader !== 'function') {
      if (!isAuto) notifyScanMessage('تعذر تحميل مكتبة المسح، أدخل الرقم يدوياً', true);
      return;
    }

    const vw = vid.videoWidth;
    const vh = vid.videoHeight;
    const photoCanvas = document.getElementById('scanPhotoCanvas') || document.createElement('canvas');
    photoCanvas.width = vw;
    photoCanvas.height = vh;
    const ctx = photoCanvas.getContext('2d');
    ctx.drawImage(vid, 0, 0, vw, vh);

    const reader = new ZX.BrowserMultiFormatReader();
    const res = await reader.decodeFromImageUrl(photoCanvas.toDataURL('image/jpeg', 0.85));
    if (res && res.getText) {
      const code = String(res.getText()).trim();
      if (code) {
        _scanLocked = false;
        onScan(code);
        return;
      }
    }

    if (!isAuto) {
      notifyScanMessage('لم يتم التقاط باركود واضح؛ قرّب الباركود وأعد المحاولة', true);
    }
  } catch (_) {
    if (!isAuto) {
      notifyScanMessage('لم يتم التقاط باركود واضح؛ جرّب التقاط صورة أخرى', true);
    }
  } finally {
    _isDecodingFrame = false;
  }
}

async function verifyAndScanNow() {
  await captureAndDecodePhoto(false);
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const modal = document.getElementById('scannerModal');
  if (!modal || !modal.contains(btn)) return;
  const txt = (btn.textContent || '').trim();
  if (txt === 'تأكيد' && !btn.getAttribute('onclick')) {
    e.preventDefault();
    verifyAndScanNow();
  }
});

async function startScanner() {
  if (scannerRunning) return;
  _scanLocked = false;
  _isDecodingFrame = false;
  scannerRunning = true;
  openScannerModalUI();
  notifyScanMessage('جارٍ تشغيل الكاميرا للمسح التلقائي...');

  try {
    scannerStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 }, focusMode: "continuous" },
      audio: false
    });
    _camStream = scannerStream;

    const video = document.getElementById('scanVideo') || document.getElementById('camVideo');
    if (!video) {
      scannerRunning = false;
      return;
    }
    video.srcObject = scannerStream;
    await video.play();

    notifyScanMessage('وجّه الباركود — يلتقط ويغلق تلقائياً فور القراءة');

    if (_camScanTimer) clearInterval(_camScanTimer);
    _camScanTimer = setInterval(() => {
      if (!scannerRunning || _scanLocked) return;
      captureAndDecodePhoto(true);
    }, 650);
  } catch (e) {
    notifyScanMessage('خطأ: ' + e.message, true);
    scannerRunning = false;
  }
}

async function toggleTorch() {
  const stream = scannerStream || _camStream;
  if (!stream) return;
  try {
    const track = stream.getVideoTracks()[0];
    scannerTorchOn = !scannerTorchOn;
    await track.applyConstraints({ advanced: [{ torch: scannerTorchOn }] });
  } catch (e) {
    alert("تلفونك ما بدعم الفلاش من المتصفح");
  }
}

let usbBuffer = "";
let usbTimer = null;

document.addEventListener('keydown', (e) => {
  const activeTag = document.activeElement ? document.activeElement.tagName : '';
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

  if (e.key === 'Enter') {
    if (usbBuffer.trim().length > 0) {
      const scanned = usbBuffer.trim();
      usbBuffer = "";
      clearTimeout(usbTimer);
      _scanLocked = false;
      onScan(scanned);
    }
    return;
  }

  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    usbBuffer += e.key;
    clearTimeout(usbTimer);
    usbTimer = setTimeout(() => {
      usbBuffer = "";
    }, 400);
  }
});
// إنشاء زر خيار الفلاش داخل نافذة الماسح تلقائياً وتحديث حالته
function ensureScannerTorchButton() {
  const modal = document.getElementById('scannerModal');
  if (!modal) return;

  let torchBtn = document.getElementById('scannerTorchBtn');
  if (!torchBtn) {
    torchBtn = document.createElement('button');
    torchBtn.type = 'button';
    torchBtn.id = 'scannerTorchBtn';
    torchBtn.textContent = '🔦 الفلاش: إيقاف';
    torchBtn.style.cssText = 'padding:8px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#0f172a;color:#fff;font-weight:700;cursor:pointer;margin:6px;';

    const targetBar =
      modal.querySelector('#scannerControls, .scanner-controls, .scan-actions, .modal-footer') ||
      modal.querySelector('video')?.parentElement ||
      modal.firstElementChild ||
      modal;

    targetBar.appendChild(torchBtn);
  }

  torchBtn.onclick = async () => {
    if (typeof toggleTorch === 'function') {
      await toggleTorch();
    }
    syncTorchButtonUI();
  };

  syncTorchButtonUI();
}

function syncTorchButtonUI() {
  const torchBtn = document.getElementById('scannerTorchBtn');
  if (!torchBtn) return;
  const isOn = Boolean(typeof scannerTorchOn !== 'undefined' && scannerTorchOn);
  torchBtn.textContent = isOn ? '🔦 الفلاش: يعمل' : '🔦 الفلاش: إيقاف';
  torchBtn.style.background = isOn ? '#d97706' : '#0f172a';
  torchBtn.style.borderColor = isOn ? '#b45309' : '#cbd5e1';
}

const _origOpenScannerModalUI = typeof openScannerModalUI === 'function' ? openScannerModalUI : null;
if (_origOpenScannerModalUI) {
  openScannerModalUI = function () {
    _origOpenScannerModalUI.apply(this, arguments);
    ensureScannerTorchButton();
  };
}

const _origStopScanner = typeof stopScanner === 'function' ? stopScanner : null;
if (_origStopScanner) {
  stopScanner = function () {
    _origStopScanner.apply(this, arguments);
    if (typeof scannerTorchOn !== 'undefined') scannerTorchOn = false;
    syncTorchButtonUI();
  };
}

document.addEventListener('DOMContentLoaded', ensureScannerTorchButton);

// مزامنة المخزون تلقائياً بعد أي عملية بيع أو حفظ، وتحديث شاشة المخزون والتنبيهات
function syncStockAfterSaleAndRefreshUI() {
  if (!Array.isArray(window.items) && Array.isArray(items)) {
    window.items = items;
  }
  if (Array.isArray(window.items)) {
    window.items = window.items.map(normalizeBatches);
    items = window.items;
  }

  try {
    localStorage.setItem('ph_items', JSON.stringify(items));
    localStorage.setItem('ph_sales', JSON.stringify(sales));
  } catch (_) {}

  if (typeof renderDash === 'function') {
    renderDash();
  }
  if (typeof renderInv === 'function') {
    const invSec = document.getElementById('inv');
    const searchVal = document.getElementById('invSearch')?.value || '';
    if (!invSec || !invSec.classList.contains('hidden')) {
      renderInv(searchVal);
    }
  }
  if (typeof checkExpiryAlerts === 'function') {
    checkExpiryAlerts(true);
  }
}

// ربط تلقائي بعد أي حفظ أو إتمام بيع
if (typeof save === 'function' && !save._stockSynced) {
  const _origSaveForStock = save;
  save = function (...args) {
    const res = _origSaveForStock.apply(this, args);
    if (Array.isArray(window.items)) {
      window.items = window.items.map(normalizeBatches);
      items = window.items;
      try { localStorage.setItem('ph_items', JSON.stringify(items)); } catch (_) {}
    }
    if (typeof renderDash === 'function') renderDash();
    if (typeof renderInv === 'function') {
      const invSec = document.getElementById('inv');
      if (!invSec || !invSec.classList.contains('hidden')) {
        renderInv(document.getElementById('invSearch')?.value || '');
      }
    }
    return res;
  };
  save._stockSynced = true;
}

// مراقبة النقر على أزرار إتمام/تأكيد البيع لضمان تحديث المخزون والتنبيهات فوراً
document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const txt = (btn.textContent || '').trim();
  const isSaleConfirm =
    /إتمام|تأكيد|بيع|حفظ الفاتورة|دفع/i.test(txt) &&
    !btn.closest('#scannerModal, #clearanceConfirmOverlay, #alertsClearanceDrawer');

  if (isSaleConfirm) {
    setTimeout(() => {
      syncStockAfterSaleAndRefreshUI();
    }, 150);
  }
});
document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const editBox = document.getElementById('editBox');
  if (!editBox || !editBox.contains(btn)) return;

  const txt = (btn.textContent || '').trim();
  if (/حفظ التعديل|حفظ الدفعة/i.test(txt) && !btn.getAttribute('onclick')) {
    e.preventDefault();
    if (typeof saveEditDrug === 'function') saveEditDrug();
  } else if (txt === 'إلغاء' && !btn.getAttribute('onclick')) {
    e.preventDefault();
    cancelEditDrug();
  }
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const txt = (btn.textContent || '').trim();
  if (/مزامنة وتحديث السوق/i.test(txt)) {
    renderMarketDemand();
    if (typeof renderUnmetList === 'function') renderUnmetList();
  }
});
        
