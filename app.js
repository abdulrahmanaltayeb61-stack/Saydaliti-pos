// صيدليتي PWA - يدعم تعدد الدفعات بتواريخ مختلفة لنفس الصنف (FEFO)، رقم الشركة الأصلي، الكاميرا، وتحليل السوق
const STORAGE_KEY = 'saydaliti_pos_v2';

let state = {
  // كل عنصر دواء: {id, name, serial, category, company, cost, price, qty, minQty, mfgDate, expDate, batches:[{id, qty, mfgDate, expDate}]}
  drugs: [],
  catalog: {},        // قاموس مرجعي: normalizedName -> {name, serial, category, company}
  sales: [],          // {id, date, time, items:[{id,name,serial,qty,price}], total, method, customer}
  unmetRequests: [],  // {id, date, name, serial, qty, reason}
  debts: [],          // {id, date, customer, amount, paid, note}
  marketSummary: [],  // ملخص السوق المرجع من Apps Script أو المحسوب محلياً
  settings: {
    gasUrl: '',
    pharmacyHash: ''
  }
};

let cart = [];
let topPeriod = 'day';
let scanTarget = 'pos';
let mediaStream = null;
let scanTimer = null;

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysAgoISO(daysBack) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - Number(daysBack || 0));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeKey(str) {
  return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

// ضمان تهيئة الدفعات لأي صنف قديم أو جديد وترتيبها حسب أقرب تاريخ انتهاء (FEFO)
function normalizeDrugBatches(drug) {
  if (!Array.isArray(drug.batches)) {
    drug.batches = [];
  }
  if (drug.batches.length === 0 && Number(drug.qty || 0) > 0) {
    drug.batches.push({
      id: 'B-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      qty: Number(drug.qty || 0),
      mfgDate: drug.mfgDate || '',
      expDate: drug.expDate || ''
    });
  }
  // ترتيب الدفعات بحيث تكون الأقدم انتهاءً (EXP) في المقدمة للخصم والتنبيه أولاً
  drug.batches.sort((a, b) => {
    if (!a.expDate && !b.expDate) return 0;
    if (!a.expDate) return 1;
    if (!b.expDate) return -1;
    return a.expDate.localeCompare(b.expDate);
  });
  drug.qty = drug.batches.reduce((sum, b) => sum + Number(b.qty || 0), 0);
  const activeBatches = drug.batches.filter(b => Number(b.qty || 0) > 0);
  const nearest = activeBatches[0] || drug.batches[0];
  if (nearest) {
    drug.mfgDate = nearest.mfgDate || '';
    drug.expDate = nearest.expDate || '';
  }
  return drug;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state = Object.assign(state, parsed);
    }
  } catch (e) {
    console.error('Load error', e);
  }
  state.drugs = (state.drugs || []).map(normalizeDrugBatches);
  if (!state.settings.pharmacyHash) {
    state.settings.pharmacyHash = 'PH-' + Math.random().toString(36).substring(2, 10).toUpperCase();
    saveState();
  }
}

function saveState() {
  state.drugs = (state.drugs || []).map(normalizeDrugBatches);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

// تحديث القاموس المرجعي للأصناف بحيث يحفظ رقم الشركة الأصلي لكل دواء معروف دون توليد أرقام عشوائية
function upsertCatalogEntry(name, serial, category = '', company = '') {
  const key = normalizeKey(name);
  if (!key) return;
  const existing = state.catalog[key] || { name: name.trim(), serial: '', category: '', company: '' };
  state.catalog[key] = {
    name: name.trim() || existing.name,
    serial: String(serial || '').trim() || existing.serial,
    category: String(category || '').trim() || existing.category,
    company: String(company || '').trim() || existing.company
  };
}

function findDrugBySerialOrName(query) {
  const q = normalizeKey(query);
  if (!q) return null;
  const bySerial = state.drugs.find(d => normalizeKey(d.serial) === q && q !== '');
  if (bySerial) return bySerial;
  return state.drugs.find(d => normalizeKey(d.name) === q) || null;
}

function findCatalogBySerialOrName(query) {
  const q = normalizeKey(query);
  if (!q) return null;
  if (state.catalog[q]) return state.catalog[q];
  return Object.values(state.catalog).find(c => normalizeKey(c.serial) === q && q !== '') || null;
}

function updateClock() {
  const now = new Date();
  const dStr = now.toLocaleDateString('ar-EG', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const tStr = now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const el = document.getElementById('liveClock');
  if (el) el.innerHTML = `${dStr}<br>${tStr}`;
}

function switchPage(pageId, btn) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('nav.bottom-nav button').forEach(b => b.classList.remove('active'));
  const target = document.getElementById('page-' + pageId);
  if (target) target.classList.add('active');
  if (btn) btn.classList.add('active');

  if (pageId === 'dash') renderDash();
  if (pageId === 'pos') { renderPosSearch(); renderCart(); renderUnmetList(); }
  if (pageId === 'inv') renderInventory();
  if (pageId === 'settings') renderSettings();
}

// ---------------- لوحة التحكم والإحصاءات ----------------
function setTopPeriod(p, btn) {
  topPeriod = p || 'day';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.remove('active'));
  if (btn) {
    btn.classList.add('active');
  } else {
    const mapIds = { day: 'tabDay', week: 'tabWeek', month: 'tabMonth' };
    const el = document.getElementById(mapIds[topPeriod] || 'tabDay');
    if (el) el.classList.add('active');
  }
  renderTopSales();
}

function renderTopSales() {
  const topEl = document.getElementById('topList');
  if (!topEl) return;

  const td = todayISO();
  let minDate = td;
  if (topPeriod === 'week') minDate = daysAgoISO(6);
  else if (topPeriod === 'month') minDate = daysAgoISO(29);

  const filtered = state.sales.filter(s => {
    if (!s || !s.date) return false;
    return topPeriod === 'day' ? (s.date === td) : (s.date >= minDate && s.date <= td);
  });

  const cnt = {};
  filtered.forEach(s => {
    (s.items || []).forEach(it => {
      const name = it.name || 'صنف';
      cnt[name] = (cnt[name] || 0) + Number(it.qty || 1);
    });
  });

  const rows = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 5);
  topEl.innerHTML = rows.length
    ? rows.map(e => `<div style="padding:6px 0;border-bottom:1px dashed #e0f2fe">• <b>${e[0]}</b> — ${fmt(e[1])} علبة</div>`).join('')
    : '<div style="color:#64748b;padding:4px 0">لا توجد مبيعات مسجلة في هذه الفترة</div>';
}

function computeLocalMarketAnalysis() {
  const recentStart = daysAgoISO(6);
  const prevStart = daysAgoISO(13);
  const prevEnd = daysAgoISO(7);
  const stats = {};

  function ensureItem(name, serial = '') {
    const key = normalizeKey(name);
    if (!key) return null;
    if (!stats[key]) {
      const cat = state.catalog[key];
      stats[key] = {
        name: name.trim(),
        serial: serial || (cat ? cat.serial : ''),
        recentDemand: 0,
        prevDemand: 0,
        unmetCount: 0
      };
    } else if (serial && !stats[key].serial) {
      stats[key].serial = serial;
    }
    return stats[key];
  }

  state.sales.forEach(s => {
    (s.items || []).forEach(it => {
      const row = ensureItem(it.name, it.serial);
      if (!row) return;
      const q = Number(it.qty || 1);
      if (s.date >= recentStart) row.recentDemand += q;
      else if (s.date >= prevStart && s.date <= prevEnd) row.prevDemand += q;
    });
  });

  state.unmetRequests.forEach(u => {
    const row = ensureItem(u.name, u.serial);
    if (!row) return;
    const q = Number(u.qty || 1);
    if (u.date >= recentStart) {
      row.recentDemand += q;
      row.unmetCount += q;
    } else if (u.date >= prevStart && u.date <= prevEnd) {
      row.prevDemand += q;
    }
  });

  return Object.values(stats)
    .filter(r => r.recentDemand > 0 || r.unmetCount > 0)
    .map(r => {
      const invDrug = findDrugBySerialOrName(r.serial || r.name);
      const stockQty = invDrug ? Number(invDrug.qty || 0) : 0;
      const growthRate = r.prevDemand > 0 ? ((r.recentDemand - r.prevDemand) / r.prevDemand) : (r.recentDemand > 0 ? 1 : 0);
      const trend = growthRate >= 0.25 ? 'صاعد بقوة ⬆️' : 'طلب مستقر ➡️';
      const priority = stockQty <= 0 ? 'أولوية شراء (غير متوفر)' : (stockQty <= 5 ? 'قارب على النفاد' : 'متوفر بالمخزون');
      const score = r.recentDemand * 2 + r.unmetCount * 3 + (growthRate > 0 ? growthRate * 5 : 0);
      return {
        name: r.name,
        serial: r.serial,
        totalDemand: r.recentDemand,
        unmetCount: r.unmetCount,
        trend,
        priority,
        stockQty,
        score
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}

function renderMarketDemand() {
  const el = document.getElementById('marketDemandList');
  if (!el) return;

  const list = (Array.isArray(state.marketSummary) && state.marketSummary.length)
    ? state.marketSummary
    : computeLocalMarketAnalysis();

  if (!list.length) {
    el.innerHTML = '<div style="color:#64748b;">لا توجد بيانات كافية بعد. سجّل مبيعات أو طلبات غير متوفرة أو حدّث من السحابة.</div>';
    return;
  }

  el.innerHTML = list.map((item, idx) => {
    const invDrug = findDrugBySerialOrName(item.serial || item.name);
    const stock = invDrug ? Number(invDrug.qty || 0) : Number(item.stockQty || 0);
    const badgeClass = stock <= 0 ? 'badge-danger' : (stock <= 5 ? 'badge-warn' : 'badge-ok');
    const stockText = stock <= 0 ? 'غير متوفر لديك (أولوية شراء)' : `متوفر لديك: ${fmt(stock)}`;
    const serialTag = item.serial ? `<span style="color:#64748b;font-size:.78rem;"> [${item.serial}]</span>` : '';
    return `
      <div style="padding:8px 0;border-bottom:1px dashed #e0f2fe;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>
          <b>${idx + 1}. ${item.name}</b>${serialTag}
          <div style="font-size:.8rem;color:#475569;">مؤشر الطلب: ${fmt(item.totalDemand)} | الاتجاه: ${item.trend || 'نشط'}</div>
        </div>
        <span class="badge ${badgeClass}">${stockText}</span>
      </div>
    `;
  }).join('');
}

// فحص نقص الرصيد الكلي وفحص صلاحية كل دفعة على حدة
function renderAlerts() {
  const el = document.getElementById('alertsList');
  const countEl = document.getElementById('dashAlertsCount');
  if (!el) return;

  const td = todayISO();
  const soonDate = daysAgoISO(-30);
  const alerts = [];

  state.drugs.forEach(d => {
    if (Number(d.qty) <= Number(d.minQty || 5)) {
      alerts.push(`⚠️ ناقص: <b>${d.name}</b> - الرصيد الكلي ${fmt(d.qty)}`);
    }
    const batches = Array.isArray(d.batches) ? d.batches : [];
    batches.forEach((b, i) => {
      if (Number(b.qty || 0) <= 0 || !b.expDate) return;
      const batchLabel = batches.length > 1 ? ` (دفعة ${i + 1}: ${fmt(b.qty)} علبة)` : '';
      if (b.expDate <= td) {
        alerts.push(`🚫 منتهي الصلاحية: <b>${d.name}</b>${batchLabel} - انتهاء ${b.expDate}`);
      } else if (b.expDate <= soonDate) {
        alerts.push(`⏳ قارب على الانتهاء: <b>${d.name}</b>${batchLabel} - انتهاء ${b.expDate}`);
      }
    });
  });

  if (countEl) countEl.textContent = `${alerts.length} تنبيه`;
  el.innerHTML = alerts.length
    ? alerts.slice(0, 12).map(a => `<div style="padding:5px 0;border-bottom:1px dashed #fee2e2;">${a}</div>`).join('')
    : '<div style="color:#059669;">المخزون وصلاحيات جميع الدفعات في وضع ممتاز ✅</div>';
}

function renderDash() {
  const td = todayISO();
  const todaySales = state.sales.filter(s => s.date === td);
  const sum = todaySales.reduce((acc, s) => acc + Number(s.total || 0), 0);

  document.getElementById('dashTodaySales').textContent = `${fmt(sum)} ج`;
  document.getElementById('dashTodayCount').textContent = `${todaySales.length} سجل اليوم`;

  renderTopSales();
  renderMarketDemand();
  renderAlerts();
}

// ---------------- المخزون وإضافة الأدوية والدفعات ----------------
function autofillSerialFromCatalog() {
  const name = document.getElementById('dName').value;
  const serialInput = document.getElementById('dSerial');
  if (!name) return;

  // إذا كان الصنف موجوداً بالفعل في المخزون نُظهر تنبيهاً لطيفاً أو نربطه عند الحفظ
  const found = findCatalogBySerialOrName(name);
  if (found && found.serial && !serialInput.value.trim()) {
    serialInput.value = found.serial;
    if (!document.getElementById('dCategory').value && found.category) {
      document.getElementById('dCategory').value = found.category;
    }
    if (!document.getElementById('dCompany').value && found.company) {
      document.getElementById('dCompany').value = found.company;
    }
  }
}

function saveDrug() {
  const editId = document.getElementById('editDrugId').value;
  const name = document.getElementById('dName').value.trim();
  const serial = document.getElementById('dSerial').value.trim();
  const category = document.getElementById('dCategory').value.trim();
  const company = document.getElementById('dCompany').value.trim();
  const cost = Number(document.getElementById('dCost').value || 0);
  const price = Number(document.getElementById('dPrice').value || 0);
  const addQty = Number(document.getElementById('dQty').value || 0);
  const minQty = Number(document.getElementById('dMinQty').value || 5);
  const mfgDate = document.getElementById('dMfgDate').value;
  const expDate = document.getElementById('dExpDate').value;

  if (!name || price <= 0) {
    alert('يرجى إدخال اسم الدواء وسعر البيع.');
    return;
  }

  // البحث عن الصنف إما عبر وضع التعديل أو إذا كان نفس الدواء موجوداً مسبقاً (لإضافة دفعة جديدة بتاريخ مختلف لنفس الصنف)
  let existing = editId
    ? state.drugs.find(d => d.id === editId)
    : findDrugBySerialOrName(serial || name);

  if (existing) {
    existing.name = name;
    if (serial) existing.serial = serial;
    if (category) existing.category = category;
    if (company) existing.company = company;
    if (cost > 0) existing.cost = cost;
    existing.price = price;
    existing.minQty = minQty;

    if (!Array.isArray(existing.batches)) existing.batches = [];

    if (addQty > 0) {
      // إذا طابقت الدفعة الجديدة نفس تاريخ الإنتاج والانتهاء لدفعة قائمة ندمج الكمية، وإلا نضيفها كدفعة مستقلة بتواريخها
      const sameBatch = existing.batches.find(
        b => (b.mfgDate || '') === (mfgDate || '') && (b.expDate || '') === (expDate || '')
      );
      if (sameBatch) {
        sameBatch.qty = Number(sameBatch.qty || 0) + addQty;
      } else {
        existing.batches.push({
          id: 'B-' + Date.now(),
          qty: addQty,
          mfgDate: mfgDate || '',
          expDate: expDate || ''
        });
      }
    }
    normalizeDrugBatches(existing);
  } else {
    const newDrug = normalizeDrugBatches({
      id: 'D-' + Date.now(),
      name,
      serial,
      category,
      company,
      cost,
      price,
      qty: addQty,
      minQty,
      mfgDate: mfgDate || '',
      expDate: expDate || '',
      batches: addQty > 0 ? [{
        id: 'B-' + Date.now(),
        qty: addQty,
        mfgDate: mfgDate || '',
        expDate: expDate || ''
      }] : []
    });
    state.drugs.push(newDrug);
  }

  upsertCatalogEntry(name, serial, category, company);
  saveState();
  resetDrugForm();
  renderInventory();
  renderDash();
  alert('تم حفظ الدواء والدفعة بنجاح ✅');
}

function editDrug(id) {
  const d = state.drugs.find(x => x.id === id);
  if (!d) return;
  normalizeDrugBatches(d);
  document.getElementById('editDrugId').value = d.id;
  document.getElementById('dName').value = d.name || '';
  document.getElementById('dSerial').value = d.serial || '';
  document.getElementById('dCategory').value = d.category || '';
  document.getElementById('dCompany').value = d.company || '';
  document.getElementById('dCost').value = d.cost || '';
  document.getElementById('dPrice').value = d.price || '';
  // نترك حقل الكمية والتاريخ جاهزاً لإضافة دفعة جديدة لهذا الصنف دون مسح دفعاته السابقة
  document.getElementById('dQty').value = '';
  document.getElementById('dMfgDate').value = '';
  document.getElementById('dExpDate').value = '';
  document.getElementById('dMinQty').value = d.minQty ?? 5;

  renderEditBatchesBox(d);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderEditBatchesBox(drug) {
  const box = document.getElementById('editBatchesBox');
  const listEl = document.getElementById('editBatchesList');
  if (!drug || !Array.isArray(drug.batches) || !drug.batches.length) {
    box.style.display = 'none';
    return;
  }
  box.style.display = 'block';
  listEl.innerHTML = drug.batches.map((b, idx) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px dashed #cbd5e1;font-size:.82rem;">
      <span>
        <b>دفعة ${idx + 1}:</b> ${fmt(b.qty)} علبة
        ${b.mfgDate ? `| إنتاج: ${b.mfgDate}` : ''}
        ${b.expDate ? `| انتهاء: ${b.expDate}` : ''}
      </span>
      <button type="button" class="btn btn-danger btn-sm" onclick="deleteDrugBatch('${drug.id}', ${idx})">حذف</button>
    </div>
  `).join('');
}

function deleteDrugBatch(drugId, batchIdx) {
  const d = state.drugs.find(x => x.id === drugId);
  if (!d || !Array.isArray(d.batches)) return;
  d.batches.splice(batchIdx, 1);
  normalizeDrugBatches(d);
  saveState();
  renderEditBatchesBox(d);
  renderInventory();
  renderDash();
}

function resetDrugForm() {
  ['editDrugId', 'dName', 'dSerial', 'dCategory', 'dCompany', 'dCost', 'dPrice', 'dQty', 'dMfgDate', 'dExpDate']
    .forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('dMinQty').value = 5;
  document.getElementById('editBatchesBox').style.display = 'none';
}

function renderInventory() {
  const tbody = document.getElementById('invBody');
  if (!tbody) return;
  const q = normalizeKey(document.getElementById('invFilter').value);
  const rows = state.drugs.filter(d =>
    !q || normalizeKey(d.name).includes(q) || normalizeKey(d.serial).includes(q)
  );

  tbody.innerHTML = rows.length ? rows.map(d => {
    const activeBatches = (d.batches || []).filter(b => Number(b.qty || 0) > 0);
    const batchesHtml = activeBatches.length
      ? activeBatches.map((b, i) => `
          <span class="batch-tag">
            <b>(${fmt(b.qty)})</b>
            ${b.mfgDate ? `إنتاج: ${b.mfgDate}` : ''}
            ${b.expDate ? ` | انتهاء: <b>${b.expDate}</b>` : ''}
          </span>
        `).join('')
      : '<span style="color:#94a3b8;font-size:.78rem;">لا توجد دفعات نشطة</span>';

    return `
      <tr>
        <td><b>${d.name}</b><br><span style="font-size:.75rem;color:#64748b;">${d.category || ''}</span></td>
        <td>${d.serial || '<span style="color:#94a3b8;">غير مسجل</span>'}</td>
        <td><b>${fmt(d.qty)}</b></td>
        <td>${fmt(d.price)} ج</td>
        <td>${batchesHtml}</td>
        <td><button class="btn btn-outline btn-sm" onclick="editDrug('${d.id}')">+ دفعة / تعديل</button></td>
      </tr>
    `;
  }).join('') : '<tr><td colspan="6" style="text-align:center;color:#64748b;">لا توجد أصناف مطابقة</td></tr>';
}

// ---------------- نقطة البيع والطلبات غير المتوفرة ----------------
function renderPosSearch() {
  const box = document.getElementById('posSearchResults');
  const rawQ = document.getElementById('posSearch').value.trim();
  const q = normalizeKey(rawQ);
  if (!q) {
    box.innerHTML = '';
    return;
  }

  const matches = state.drugs.filter(d =>
    normalizeKey(d.name).includes(q) || normalizeKey(d.serial).includes(q)
  ).slice(0, 8);

  if (!matches.length) {
    const catMatch = findCatalogBySerialOrName(rawQ);
    const serialHint = catMatch && catMatch.serial ? ` (رقم الشركة المعروف: ${catMatch.serial})` : '';
    box.innerHTML = `
      <div style="padding:10px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span>الدواء غير موجود في المخزون${serialHint}</span>
        <button class="btn btn-warning btn-sm" onclick="openUnmetModal('${rawQ.replace(/'/g, '')}')">+ تسجيل كطلب غير متوفر</button>
      </div>
    `;
    return;
  }

  box.innerHTML = matches.map(d => {
    const activeBatches = (d.batches || []).filter(b => Number(b.qty || 0) > 0);
    const nearestExp = activeBatches.length && activeBatches[0].expDate ? ` | أقرب انتهاء: ${activeBatches[0].expDate}` : '';
    const batchCountHint = activeBatches.length > 1 ? ` (${activeBatches.length} دفعات)` : '';
    return `
      <div style="padding:8px;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <b>${d.name}</b> ${d.serial ? `<span style="font-size:.76rem;color:#64748b;">[${d.serial}]</span>` : ''}
          <div style="font-size:.8rem;color:#475569;">السعر: ${fmt(d.price)} ج | المتبقي: ${fmt(d.qty)}${batchCountHint}${nearestExp}</div>
        </div>
        ${Number(d.qty) > 0
          ? `<button class="btn btn-primary btn-sm" onclick="addToCart('${d.id}')">+ إضافة</button>`
          : `<button class="btn btn-warning btn-sm" onclick="openUnmetModal('${d.name.replace(/'/g, '')}', '${(d.serial || '').replace(/'/g, '')}')">نفد - سجل طلب</button>`
        }
      </div>
    `;
  }).join('');
}

function addToCart(drugId) {
  const d = state.drugs.find(x => x.id === drugId);
  if (!d || Number(d.qty) <= 0) return;
  const existing = cart.find(c => c.id === drugId);
  if (existing) {
    if (existing.qty + 1 > Number(d.qty)) {
      alert('الكمية المطلوبة أكبر من المتوفر في المخزون.');
      return;
    }
    existing.qty += 1;
  } else {
    cart.push({ id: d.id, name: d.name, serial: d.serial || '', qty: 1, price: Number(d.price) });
  }
  renderCart();
}

function removeFromCart(idx) {
  cart.splice(idx, 1);
  renderCart();
}

function renderCart() {
  const tbody = document.getElementById('cartBody');
  let total = 0;
  tbody.innerHTML = cart.map((item, idx) => {
    const sub = item.qty * item.price;
    total += sub;
    return `
      <tr>
        <td>${item.name}</td>
        <td>${item.qty}</td>
        <td>${fmt(item.price)}</td>
        <td>${fmt(sub)}</td>
        <td><button class="btn btn-danger btn-sm" onclick="removeFromCart(${idx})">✕</button></td>
      </tr>
    `;
  }).join('');
  document.getElementById('cartTotal').textContent = `${fmt(total)} ج`;
}

// خصم الكمية المباعة تلقائياً من الدفعات مرتبة بالأقرب انتهاءً (FEFO)
function deductFromDrugBatches(drug, soldQty) {
  normalizeDrugBatches(drug);
  let remainingToDeduct = Number(soldQty || 0);
  for (let i = 0; i < drug.batches.length && remainingToDeduct > 0; i++) {
    const b = drug.batches[i];
    const bQty = Number(b.qty || 0);
    if (bQty <= 0) continue;
    const take = Math.min(bQty, remainingToDeduct);
    b.qty = bQty - take;
    remainingToDeduct -= take;
  }
  // إزالة الدفعات المنتهية الكمية (0) مع الإبقاء على آخر دفعة كمرجع فارغ إذا نفد الصنف بالكامل
  drug.batches = drug.batches.filter(b => Number(b.qty || 0) > 0);
  normalizeDrugBatches(drug);
}

function checkout(shouldPrint) {
  if (!cart.length) {
    alert('الفاتورة فارغة.');
    return;
  }
  const method = document.getElementById('payMethod').value;
  const customer = document.getElementById('customerName').value.trim();
  const total = cart.reduce((s, it) => s + it.qty * it.price, 0);

  if (method === 'آجل / دين' && !customer) {
    alert('يرجى كتابة اسم العميل لتسجيل الدين.');
    return;
  }

  cart.forEach(item => {
    const d = state.drugs.find(x => x.id === item.id);
    if (d) deductFromDrugBatches(d, item.qty);
  });

  const saleRecord = {
    id: 'S-' + Date.now(),
    date: todayISO(),
    time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
    items: JSON.parse(JSON.stringify(cart)),
    total,
    method,
    customer
  };
  state.sales.push(saleRecord);

  if (method === 'آجل / دين') {
    state.debts.push({
      id: 'DB-' + Date.now(),
      date: saleRecord.date,
      customer,
      amount: total,
      paid: 0,
      note: 'فاتورة مبيعات'
    });
  }

  saveState();
  if (shouldPrint) printInvoice(saleRecord);

  cart = [];
  document.getElementById('customerName').value = '';
  document.getElementById('posSearch').value = '';
  renderCart();
  renderPosSearch();
  renderDash();
  alert('تمت عملية البيع والخصم من أقدم دفعة صلاحية وتحديث الإحصاءات ✅');
}

function printInvoice(sale) {
  const area = document.getElementById('printArea');
  area.innerHTML = `
    <div style="background:#eef6fb;padding:18px;border:1px solid #bae6fd;border-radius:12px;">
      <h2 style="margin:0 0 6px;color:#0369a1;">💊 صيدليتي - فاتورة مبيعات</h2>
      <div>التاريخ: ${sale.date} | الوقت: ${sale.time} | الدفع: ${sale.method}</div>
      ${sale.customer ? `<div>العميل: ${sale.customer}</div>` : ''}
      <hr style="border:none;border-top:1px solid #bae6fd;margin:10px 0;">
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead>
        <tbody>
          ${sale.items.map(i => `<tr><td>${i.name}</td><td>${i.qty}</td><td>${fmt(i.price)}</td><td>${fmt(i.qty * i.price)}</td></tr>`).join('')}
        </tbody>
      </table>
      <h3 style="margin-top:12px;">الإجمالي الكلي: ${fmt(sale.total)} ج</h3>
    </div>
  `;
  window.print();
}

// ---------------- الطلبات غير المتوفرة ----------------
function openUnmetModal(presetName = '', presetSerial = '') {
  const searchVal = document.getElementById('posSearch').value.trim();
  const name = presetName || searchVal;
  document.getElementById('uDrugName').value = name;
  document.getElementById('uSerial').value = presetSerial || '';
  document.getElementById('uQty').value = 1;
  if (name && !presetSerial) autofillUnmetSerial();
  document.getElementById('unmetModal').classList.add('open');
}

function closeUnmetModal() {
  document.getElementById('unmetModal').classList.remove('open');
}

function autofillUnmetSerial() {
  const name = document.getElementById('uDrugName').value.trim();
  const serialEl = document.getElementById('uSerial');
  if (!name || serialEl.value.trim()) return;
  const cat = findCatalogBySerialOrName(name);
  if (cat && cat.serial) serialEl.value = cat.serial;
}

function saveUnmetRequest() {
  const name = document.getElementById('uDrugName').value.trim();
  const serial = document.getElementById('uSerial').value.trim();
  const qty = Number(document.getElementById('uQty').value || 1);
  const reason = document.getElementById('uReason').value;

  if (!name) {
    alert('يرجى إدخال اسم الدواء المطلوب.');
    return;
  }

  state.unmetRequests.push({
    id: 'U-' + Date.now(),
    date: todayISO(),
    name,
    serial,
    qty,
    reason
  });

  upsertCatalogEntry(name, serial);
  saveState();
  closeUnmetModal();
  renderUnmetList();
  renderDash();
  alert('تم تسجيل الطلب غير المتوفر وإضافته لمؤشر طلب السوق ✅');
}

function renderUnmetList() {
  const el = document.getElementById('unmetList');
  if (!el) return;
  const recent = [...state.unmetRequests].reverse().slice(0, 10);
  el.innerHTML = recent.length ? recent.map(u => `
    <div style="padding:6px 0;border-bottom:1px dashed #e2e8f0;display:flex;justify-content:space-between;align-items:center;">
      <div>
        <b>${u.name}</b> ${u.serial ? `<span style="color:#64748b;font-size:.78rem;">[${u.serial}]</span>` : ''}
        <div style="font-size:.78rem;color:#64748b;">الكمية: ${u.qty} | ${u.reason} | ${u.date}</div>
      </div>
      <span class="badge badge-warn">طلب سوق</span>
    </div>
  `).join('') : '<div style="color:#64748b;">لا توجد طلبات غير متوفرة مسجلة بعد.</div>';
}

// ---------------- مسح الباركود / رقم الشركة بالكاميرا ----------------
async function openScanner(target) {
  scanTarget = target;
  document.getElementById('manualScanInput').value = '';
  document.getElementById('scannerModal').classList.add('open');

  const video = document.getElementById('camVideo');
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
    video.srcObject = mediaStream;

    if ('BarcodeDetector' in window) {
      const detector = new BarcodeDetector({
        formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code']
      });
      scanTimer = setInterval(async () => {
        if (video.readyState === video.HAVE_ENOUGH_DATA) {
          try {
            const barcodes = await detector.detect(video);
            if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
              applyScannedCode(barcodes[0].rawValue);
            }
          } catch (_) {}
        }
      }, 450);
    } else {
      document.getElementById('scanHint').textContent =
        'الكاميرا مفتوحة للمعاينة. إذا لم يدعم المتصفح القراءة التلقائية، اكتب الرقم الظاهر في الحقل أدناه.';
    }
  } catch (err) {
    document.getElementById('scanHint').textContent =
      'تعذر فتح الكاميرا (تأكد من منح إذن الكاميرا وتشغيل التطبيق عبر HTTPS). يمكنك إدخال الرقم يدوياً أدناه.';
  }
}

function closeScanner() {
  if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  document.getElementById('scannerModal').classList.remove('open');
}

function applyScannedCode(rawCode) {
  const code = String(rawCode || '').trim();
  if (!code) return;
  closeScanner();

  const existingDrug = findDrugBySerialOrName(code);
  const catEntry = findCatalogBySerialOrName(code);

  if (scanTarget === 'pos') {
    document.getElementById('posSearch').value = code;
    renderPosSearch();
    if (existingDrug && Number(existingDrug.qty) > 0) {
      addToCart(existingDrug.id);
    } else if (!existingDrug && catEntry) {
      openUnmetModal(catEntry.name, catEntry.serial);
    }
  } else if (scanTarget === 'addDrug') {
    document.getElementById('dSerial').value = code;
    if (existingDrug) {
      editDrug(existingDrug.id);
    } else if (catEntry) {
      if (!document.getElementById('dName').value) document.getElementById('dName').value = catEntry.name;
      if (!document.getElementById('dCategory').value) document.getElementById('dCategory').value = catEntry.category || '';
      if (!document.getElementById('dCompany').value) document.getElementById('dCompany').value = catEntry.company || '';
    }
  } else if (scanTarget === 'unmet') {
    document.getElementById('uSerial').value = code;
    if (existingDrug && !document.getElementById('uDrugName').value) {
      document.getElementById('uDrugName').value = existingDrug.name;
    } else if (catEntry && !document.getElementById('uDrugName').value) {
      document.getElementById('uDrugName').value = catEntry.name;
    }
  }
}

// ---------------- الديون والمزامنة السحابية ----------------
function renderSettings() {
  document.getElementById('pharmacyHash').value = state.settings.pharmacyHash || '';
  document.getElementById('gasUrl').value = state.settings.gasUrl || '';

  const debtsEl = document.getElementById('debtsList');
  debtsEl.innerHTML = state.debts.length ? state.debts.map((db, idx) => {
    const rem = Number(db.amount) - Number(db.paid || 0);
    return `
      <div style="padding:8px 0;border-bottom:1px dashed #e2e8f0;display:flex;justify-content:space-between;align-items:center;">
        <div>
          <b>${db.customer}</b> (${db.date})
          <div style="font-size:.82rem;color:#475569;">المتبقي: ${fmt(rem)} ج من ${fmt(db.amount)} ج</div>
        </div>
        ${rem > 0 ? `<button class="btn btn-success btn-sm" onclick="settleDebt(${idx})">سداد كامل</button>` : '<span class="badge badge-ok">مسدد</span>'}
      </div>
    `;
  }).join('') : '<div style="color:#64748b;">لا توجد ديون مسجلة.</div>';
}

function settleDebt(idx) {
  if (!state.debts[idx]) return;
  state.debts[idx].paid = state.debts[idx].amount;
  saveState();
  renderSettings();
}

function saveSettings() {
  state.settings.gasUrl = document.getElementById('gasUrl').value.trim();
  saveState();
  alert('تم حفظ إعدادات الربط السحابي ✅');
}

function buildMarketMovementsPayload() {
  const movements = [];
  state.sales.forEach(s => {
    (s.items || []).forEach(it => {
      movements.push({
        drug_name: it.name,
        serial: it.serial || '',
        qty: Number(it.qty || 1),
        movement_type: 'sale',
        date: s.date
      });
    });
  });
  state.unmetRequests.forEach(u => {
    movements.push({
      drug_name: u.name,
      serial: u.serial || '',
      qty: Number(u.qty || 1),
      movement_type: 'unmet_demand',
      date: u.date
    });
  });
  return movements;
}

async function syncWithCloud() {
  const statusEl = document.getElementById('syncStatus');
  const url = state.settings.gasUrl;
  if (!url) {
    if (statusEl) statusEl.textContent = '⚠️ أدخل رابط Google Apps Script في تبويب (ربط وديون) أولاً.';
    return;
  }

  if (statusEl) statusEl.textContent = '⏳ جاري المزامنة وتحديث إحصاءات السوق...';

  const payload = {
    action: 'sync_and_analyze',
    source_hash: state.settings.pharmacyHash,
    date: todayISO(),
    movements: buildMarketMovementsPayload(),
    backup: {
      drugs: state.drugs,
      catalog: state.catalog,
      sales: state.sales,
      unmetRequests: state.unmetRequests,
      debts: state.debts
    }
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data && data.ok) {
      if (Array.isArray(data.marketSummary)) {
        state.marketSummary = data.marketSummary;
      }
      if (data.catalog && typeof data.catalog === 'object') {
        Object.values(data.catalog).forEach(c => upsertCatalogEntry(c.name, c.serial, c.category, c.company));
      }
      saveState();
      renderDash();
      if (statusEl) statusEl.textContent = '✅ تمت المزامنة وحفظ النسخة وتحديث مؤشر السوق بنجاح.';
    } else {
      if (statusEl) statusEl.textContent = '⚠️ تم الاتصال ولكن استجابة السكربت غير مكتملة.';
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = '❌ تعذر الاتصال بالسحابة. البيانات محفوظة محلياً بأمان.';
  }
}

function exportBackupJSON() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `saydaliti_backup_${todayISO()}.json`;
  a.click();
}

function importBackupJSON(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const imported = JSON.parse(e.target.result);
      state = Object.assign(state, imported);
      state.drugs = (state.drugs || []).map(normalizeDrugBatches);
      saveState();
      renderDash();
      alert('تم استيراد البيانات بنجاح ✅');
    } catch (_) {
      alert('ملف JSON غير صالح.');
    }
  };
  reader.readAsText(file);
}

// تهيئة التطبيق عند الفتح
window.addEventListener('DOMContentLoaded', () => {
  loadState();
  updateClock();
  setInterval(updateClock, 1000);
  setTopPeriod('day');
  renderDash();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
});
