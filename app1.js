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
  if(it.batches.length === 0 && Number(it.q || 0) > 0){
    it.batches.push({ qty: Number(it.q || 0), mfg: it.mfg || '', exp: it.exp || '' });
  }
  it.batches.sort((a, b) => (!a.exp && !b.exp) ? 0 : !a.exp ? 1 : !b.exp ? -1 : String(a.exp).localeCompare(String(b.exp)));
  it.q = Number(it.batches.reduce((sum, b) => sum + Number(b.qty || 0), 0).toFixed(3));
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
let settings = safeLoad('ph_set', { name:"صيدليتي", phone:"", alertPhone:"", address:"", aya:"﴿وَإِذَا مَرِضْتُ فَهُوَ يَشْفِينِ﴾", signature:"", gasUrl:"" });
let lastAutoBackupDate = localStorage.getItem('ph_last_pdf_date') || '';
let lastDriveSyncDate = localStorage.getItem('ph_last_drive_date') || '';
let lastExpiryAlertDate = localStorage.getItem('ph_last_exp_alert') || '';
let latestAlertMessage = '', cart = [], selectedCat = '', topPeriod = 'day', editingIdx = null, scannerLoaded = false, deferredPrompt = null;

function save(){
  try{
    items = items.map(normalizeBatches);
    window.items = items;
    localStorage.setItem('ph_items', JSON.stringify(items));
    localStorage.setItem('ph_catalog', JSON.stringify(catalog));
    localStorage.setItem('ph_sales', JSON.stringify(sales));
    localStorage.setItem('ph_bank', JSON.stringify(bankTx));
    localStorage.setItem('ph_comp_debts', JSON.stringify(compDebts));
    localStorage.setItem('ph_unmet', JSON.stringify(unmetRequests));
    localStorage.setItem('ph_set', JSON.stringify(settings));
        syncTodayOperationsToCloud();
    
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

let activeScanTarget = null;

function triggerScanner(target) {
  activeScanTarget = target || null;
  if (typeof target === 'string') {
    activeScanTarget = document.getElementById(target) || document.querySelector(target);
  }

  const modal = document.getElementById('scannerModal');
  const badge = document.getElementById('scannerEngineBadge');
  if (modal) modal.classList.add('open');
  if (badge) badge.textContent = 'جاري تشغيل الاسكنر...';

  if (typeof startScanner === 'function') {
    startScanner();
  }
}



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

function getExpiryWarnings(){
  const expired = [], soon = [];
  items.forEach(it => {
    const blist = Array.isArray(it.batches) && it.batches.length ? it.batches : [{ qty: it.q, exp: it.exp }];
    blist.forEach((b, idx) => {
      if(Number(b.qty || 0) <= 0) return;
      const d = daysUntilExp(b.exp);
      if(d === null) return;
      const tag = blist.length > 1 ? ` [دفعة ${idx+1}: ${b.qty} علبة]` : '';
      if(d < 0) expired.push(`${it.n}${tag} (منتهي: ${b.exp})`);
      else if(d <= 30) soon.push(`${it.n}${tag} (ينتهي خلال ${d} يوم)`);
    });
  });
  return { expired, soon };
}

function triggerLocalNotification(title, body){
  latestAlertMessage = `${title}\n${body}`;
  const banner = document.getElementById('alertBox'), txt = document.getElementById('alertText');
  if(banner && txt){ txt.innerHTML = `<b>${title}</b> — ${body}`; banner.classList.remove('hidden'); }
  if("Notification" in window && Notification.permission === "granted"){ try{ new Notification(title, { body }); }catch(e){} }
}

function sendAlertsToPhone(){
  const rawPhone = (settings.alertPhone || settings.phone || '').replace(/[^\d]/g, '');
  const msg = latestAlertMessage || `تنبيه نظام ${settings.name || 'صيدليتي'} (${todayISO()})`;
  if(!rawPhone) return alert('أضف رقم الهاتف لتلقي التنبيهات في الإعدادات أولاً.');
  window.open(`https://wa.me/${rawPhone}?text=${encodeURIComponent(msg)}`, '_blank');
}

function checkExpiryAlerts(manual){
  const { expired, soon } = getExpiryWarnings();
  if(!expired.length && !soon.length) return;
  const td = todayISO();
  if(!manual && lastExpiryAlertDate === td) return;
  const parts = [];
  if(expired.length) parts.push(`منتهية (${expired.length}): ${expired.slice(0,4).join('، ')}`);
  if(soon.length) parts.push(`قاربت على الانتهاء (${soon.length}): ${soon.slice(0,4).join('، ')}`);
  triggerLocalNotification('تنبيه صلاحية الأدوية', parts.join(' | '));
  lastExpiryAlertDate = td;
  localStorage.setItem('ph_last_exp_alert', td);
}

function populateSettingsInputs(){
  document.getElementById('sName').value = settings.name || '';
  document.getElementById('sPhone').value = settings.phone || '';
  document.getElementById('sAlertPhone').value = settings.alertPhone || '';
  document.getElementById('sAddress').value = settings.address || '';
  document.getElementById('sAya').value = settings.aya || '';
  document.getElementById('sSignature').value = settings.signature || '';
  document.getElementById('sGasUrl').value = settings.gasUrl || '';
}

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
  const now = new Date();
  const daysLimit = topPeriod === 'day' ? 1 : topPeriod === 'week' ? 7 : 30;
  const minDate = new Date(now.getTime() - daysLimit * 24 * 60 * 60 * 1000).toISOString().slice(0,10);
  const cnt = {};
  sales.filter(s => s.date >= minDate).forEach(s => (s.items||[]).forEach(it => { cnt[it.n] = (cnt[it.n]||0) + Number(it.qtyBoxes || it.qty || 1); }));
  const rows = Object.entries(cnt).sort((a,b) => b[1] - a[1]).slice(0,5);
  document.getElementById('topList').innerHTML = rows.length ? rows.map(e => `<div style="padding:4px 0">• <b>${e[0]}</b> — ${Number(e[1]).toFixed(1).replace(/\.0$/,'')} علبة</div>`).join('') : 'لا توجد مبيعات في هذه الفترة';
}

function renderMarketDemand(){
  const el = document.getElementById('marketDemandList');
  if(!el) return;
  const stats = {};
  function ensure(name, serial){
    const k = normKey(name);
    if(!k) return null;
    if(!stats[k]){ const c = findCatalogMatch(name) || findCatalogMatch(serial); stats[k] = { name: name.trim(), serial: serial || (c ? c.serial : ''), sold: 0, unmet: 0 }; }
    else if(serial && !stats[k].serial) stats[k].serial = serial;
    return stats[k];
  }
  sales.forEach(s => (s.items||[]).forEach(it => { const r = ensure(it.n, it.serial); if(r) r.sold += Number(it.qtyBoxes || it.qty || 1); }));
  unmetRequests.forEach(u => { const r = ensure(u.name, u.serial); if(r) r.unmet += Number(u.qty || 1); });
  const ranked = Object.values(stats).filter(x => x.sold > 0 || x.unmet > 0).map(x => ({ ...x, score: x.sold + x.unmet * 2 })).sort((a,b) => b.score - a.score).slice(0, 6);
  el.innerHTML = ranked.length ? ranked.map((r, i) => {
    const invItem = findItemMatch(r.serial || r.name);
    const qNow = invItem ? Number(invItem.q || 0) : 0;
    const statusTxt = qNow <= 0 ? `<span class="low">غير متوفر لديك (أولوية شراء)</span>` : `<span style="color:#0369a1">متوفر: ${qNow} علبة</span>`;
    return `<div class="item"><div><b>${i+1}. ${r.name}</b> ${r.serial ? `<span class="cat">[${r.serial}]</span>` : ''}<br><small style="color:#475569">مبيعات: ${r.sold} • طلبات غير متوفرة: ${r.unmet}</small></div><div style="text-align:left">${statusTxt}</div></div>`;
  }).join('') : '<div style="color:#64748b">لا توجد بيانات كافية بعد.</div>';
}

function renderDash(){
  const td = todayISO(), t = sales.filter(s => s.date === td), sumT = t.reduce((a,s) => a + Number(s.total||0), 0);
  const { expired, soon } = getExpiryWarnings(), lowItems = items.filter(i => Number(i.q) <= 5);
  const alertCount = new Set([...lowItems.map(i => i.n), ...items.filter(i => (i.batches||[{qty:i.q,exp:i.exp}]).some(b => Number(b.qty||0) > 0 && daysUntilExp(b.exp) !== null && daysUntilExp(b.exp) <= 30)).map(i => i.n)]).size;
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
  expired.forEach(x => lines.push(`<div class="low">⛔ منتهي: ${x}</div>`));
  soon.forEach(x => lines.push(`<div style="color:#b45309;font-weight:700">⏳ قارب الانتهاء: ${x}</div>`));
  lowItems.forEach(i => lines.push(`<div>⚠️ ناقص: ${i.n} - المتبقي ${i.q}</div>`));
  document.getElementById('lowList').innerHTML = lines.length ? lines.join('') : '✅ المخزون والصلاحية بحالة جيدة';
  renderTopSales(); renderMarketDemand();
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
    setTimeout(() => ctx.close().catch(() => {}), 220);
  }catch(_){}
}

let _camStream = null, _camScanTimer = null, _camTarget = 'sale', _zxingInst = null, _scanLocked = false;

function ensureZXingScript(){
  return new Promise((resolve) => {
    if(window.ZXing && window.ZXing.BrowserMultiFormatReader) return resolve(window.ZXing.BrowserMultiFormatReader);
    if(!navigator.onLine) return resolve(null);
    const sc = document.createElement('script');
    sc.src = 'https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js';
    sc.async = true;
    sc.onload = () => resolve(window.ZXing && window.ZXing.BrowserMultiFormatReader ? window.ZXing.BrowserMultiFormatReader : null);
    sc.onerror = () => resolve(null);
    document.head.appendChild(sc);
  });
}

window.closeScanner = function(){
  _scanLocked = false;
  if(_camScanTimer){ clearInterval(_camScanTimer); _camScanTimer = null; }
  if(_zxingInst){ try{ _zxingInst.reset(); }catch(_){} _zxingInst = null; }
  if(_camStream){ try{ _camStream.getTracks().forEach(t => t.stop()); }catch(_){} _camStream = null; }
  const vid = document.getElementById('camVideo');
  if(vid){ try{ vid.pause(); vid.srcObject = null; }catch(_){} }
  const modal = document.getElementById('scannerModal');
  if(modal) modal.classList.remove('open');
};

window.applyScannedCode = function(rawCode){
  if(_scanLocked) return;
  const code = String(rawCode || '').trim();
  if(!code) return;
  _scanLocked = true;
  playBeepSound();
  window.closeScanner();

  const hitItem = typeof findItemMatch === 'function' ? findItemMatch(code) : null;
  const hitCat = typeof findCatalogMatch === 'function' ? findCatalogMatch(code) : null;

  if(_camTarget === 'sale'){
    const sEl = document.getElementById('search');
    if(sEl) sEl.value = code;
    if(typeof renderSale === 'function') renderSale();
    const idx = hitItem ? items.indexOf(hitItem) : -1;
    if(idx >= 0 && Number(items[idx].q) > 0 && typeof addSaleItem === 'function') addSaleItem(idx, 'box', 1);
    else if(!hitItem && hitCat && typeof openUnmetModal === 'function') openUnmetModal(hitCat.name, hitCat.serial);
  }else if(_camTarget === 'add'){
    const serEl = document.getElementById('nSerial'), nameEl = document.getElementById('nName'), sellEl = document.getElementById('nSell');
    if(serEl) serEl.value = code;
    if(hitItem && nameEl && !nameEl.value){ nameEl.value = hitItem.n; if(sellEl && !sellEl.value) sellEl.value = hitItem.s; }
    else if(hitCat && nameEl && !nameEl.value) nameEl.value = hitCat.name;
  }else if(_camTarget === 'unmet'){
    const uSerEl = document.getElementById('uSerial'), uNameEl = document.getElementById('uDrugName');
    if(uSerEl) uSerEl.value = code;
    if(hitItem && uNameEl && !uNameEl.value) uNameEl.value = hitItem.n;
    else if(hitCat && uNameEl && !uNameEl.value) uNameEl.value = hitCat.name;
  }
};        
async function verifyAndScanNow() {
  const manual = document.getElementById('manualScanInput');
  const badge = document.getElementById('scannerEngineBadge');
  const hint = document.getElementById('scanHint');
  const vid = document.getElementById('camVideo');

  const typedCode = manual ? String(manual.value || '').trim() : '';
  if (typedCode) {
    _scanLocked = true;
    if (window._camScanTimer) {
      clearInterval(window._camScanTimer);
      window._camScanTimer = null;
    }
    if (vid) {
      vid.pause();
      vid.srcObject = null;
    }
    if (_camStream) {
      _camStream.getTracks().forEach(t => t.stop());
      _camStream = null;
    }
    if (typeof window.applyScannedCode === 'function') {
      window.applyScannedCode(typedCode);
    }
    return;
  }

  if (!vid || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) {
    if (hint) hint.textContent = 'اكتب الرقم في الحقل واضغط تحقق، أو انتظر ظهور صورة الكاميرا';
    return;
  }

  const vw = vid.videoWidth;
  const vh = vid.videoHeight;
  const cropW = Math.round(vw * 0.85);
  const cropH = Math.round(vh * 0.45);
  const cropX = Math.round((vw - cropW) / 2);
  const cropY = Math.round((vh - cropH) / 2);

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const ctx = cropCanvas.getContext('2d');
  ctx.drawImage(vid, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  try {
    if ('BarcodeDetector' in window) {
      const det = new BarcodeDetector({
        formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'code_93', 'upc_a', 'upc_e', 'qr_code']
      });
      const codes = await det.detect(cropCanvas);
      if (codes && codes.length && codes[0].rawValue) {
        const val = String(codes[0].rawValue).trim();
        if (manual) manual.value = val;
        if (badge) badge.textContent = 'تم التقاط الرمز: ' + val;
        if (hint) hint.textContent = 'اضغط تحقق مرة أخرى لتطبيق الرمز فوراً';
        return;
      }
    }

    if (typeof ensureZXingScript === 'function') {
      const ZX = await ensureZXingScript();
      if (ZX && typeof ZX.BrowserMultiFormatReader === 'function') {
        const reader = new ZX.BrowserMultiFormatReader();
        const res = await reader.decodeFromImageUrl(cropCanvas.toDataURL('image/png'));
        if (res && res.getText) {
          const val = String(res.getText()).trim();
          if (manual) manual.value = val;
          if (badge) badge.textContent = 'تم التقاط الرمز: ' + val;
          if (hint) hint.textContent = 'اضغط تحقق مرة أخرى لتطبيق الرمز فوراً';
          return;
        }
      }
    }

    if (hint) {
      hint.textContent = 'ضع الباركود في منتصف الإطار واضغط تحقق، أو اكتب الرقم في الحقل واضغط تحقق';
    }
  } catch (_) {
    if (hint) {
      hint.textContent = 'تعذر قراءة اللقطة؛ اكتب الرقم في الحقل واضغط تحقق';
    }
  }
}
const CLOUD_REPORT_URL = 'https://script.google.com/macros/s/AKfycbwbkDrINvLUP4UYkKYQKrSkDY4uGbFMnJCuhAnlpPnrarNYOhUafFwmULVb2frZz-5gtA/exec';

async function verifyAndScanNow() {
  const manual = document.getElementById('manualScanInput');
  const typedCode = manual ? String(manual.value || '').trim() : '';

  if (typeof stopScanner === 'function') {
    stopScanner();
  }

  if (typedCode && typeof onScan === 'function') {
    onScan(typedCode);
  }
}
let scannerReader = null;
let scannerStream = null;
let scannerRunning = false;
let lastScannedCode = "";
let lastScanTime = 0;
let scannerTorchOn = false;

function onScan(code) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) return;

  const statusEl = document.getElementById('scanStatus');
  if (statusEl) {
    statusEl.innerHTML = "✅ تم: <b style='color:#0d7a3e'>" + cleanCode + "</b>";
  }
  beepSound();

  if (typeof activeScanTarget !== 'undefined' && activeScanTarget && 'value' in activeScanTarget) {
    activeScanTarget.value = cleanCode;
    activeScanTarget.dispatchEvent(new Event('input', { bubbles: true }));
    activeScanTarget.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const barcodeInput =
    document.getElementById('manualScanInput') ||
    document.getElementById('manualBarcodeInput') ||
    document.querySelector('input[placeholder*="باركود"], input[id*="barcode"]');

  if (barcodeInput && barcodeInput !== activeScanTarget) {
    barcodeInput.value = cleanCode;
    barcodeInput.dispatchEvent(new Event('input', { bubbles: true }));
    barcodeInput.dispatchEvent(new Event('change', { bubbles: true }));
    barcodeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }

  if (typeof handleBarcodeScan === 'function') {
    handleBarcodeScan(cleanCode);
  }
}

function beepSound() {
  try {
    let ctx = new (window.AudioContext || window.webkitAudioContext)();
    let o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.type = 'square'; o.frequency.value = 2000;
    g.gain.setValueAtTime(0.3, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    o.start(); o.stop(ctx.currentTime + 0.08);
    if (navigator.vibrate) navigator.vibrate(50);
  } catch (e) {}
}

async function startScanner() {
  if (scannerRunning) return;
  scannerRunning = true;
  const statusEl = document.getElementById('scanStatus');
  if (statusEl) statusEl.innerText = "جارٍ تشغيل الكاميرا...";

  try {
    scannerStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 }, focusMode: "continuous" },
      audio: false
    });

    let video = document.getElementById('scanVideo') || document.getElementById('camVideo');
    if (!video) return;
    video.srcObject = scannerStream;
    await video.play();

    video.onclick = async () => {
      try {
        let track = scannerStream.getVideoTracks()[0];
        await track.applyConstraints({ advanced: [{ focusMode: "manual", focusDistance: 0.12 }] });
        setTimeout(() => track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }), 700);
      } catch (e) {}
    };

    scannerReader = new ZXing.BrowserMultiFormatReader();
    const hints = new Map();
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [
      ZXing.BarcodeFormat.EAN_13,
      ZXing.BarcodeFormat.EAN_8,
      ZXing.BarcodeFormat.CODE_128,
      ZXing.BarcodeFormat.DATA_MATRIX,
      ZXing.BarcodeFormat.UPC_A,
      ZXing.BarcodeFormat.QR_CODE
    ]);
    hints.set(ZXing.DecodeHintType.TRY_HARDER, false);
    scannerReader.hints = hints;

    if (statusEl) statusEl.innerText = "شغال - مرر الدواء قدام الكاميرا...";

    let devices = await scannerReader.listVideoInputDevices();
    let deviceId = devices[devices.length - 1].deviceId;

    scannerReader.decodeFromVideoDevice(deviceId, video.id, (result, err) => {
      if (result) {
        let code = result.getText();
        let now = Date.now();
        if (code === lastScannedCode && now - lastScanTime < 1500) return;
        lastScannedCode = code;
        lastScanTime = now;
        onScan(code);
      }
    });
  } catch (e) {
    if (statusEl) statusEl.innerText = "خطأ: " + e.message;
    scannerRunning = false;
  }
}

function stopScanner() {
  scannerRunning = false;
  if (scannerReader) scannerReader.reset();
  if (scannerStream) scannerStream.getTracks().forEach(t => t.stop());
  const statusEl = document.getElementById('scanStatus');
  if (statusEl) statusEl.innerText = "تم إيقاف المسح";
}

async function toggleTorch() {
  if (!scannerStream) return;
  try {
    let track = scannerStream.getVideoTracks()[0];
    scannerTorchOn = !scannerTorchOn;
    await track.applyConstraints({ advanced: [{ torch: scannerTorchOn }] });
  } catch (e) {
    alert("تلفونك ما بدعم الفلاش من المتصفح");
  }
}

let usbBuffer = "";
let usbTimer = null;

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    if (usbBuffer.trim().length > 0) {
      const scanned = usbBuffer.trim();
      usbBuffer = "";
      clearTimeout(usbTimer);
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


