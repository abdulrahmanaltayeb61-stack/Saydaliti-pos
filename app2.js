function getStripPrice(it){ const spb = Number(it.stripsPerBox || 10); return spb <= 1 ? Number(it.s || 0) : Math.round(Number(it.s || 0) / spb); }

function renderSale(){
  const rawQ = (document.getElementById('search')?.value || '').trim(), q = rawQ.toLowerCase(), listEl = document.getElementById('saleList');
  if(!listEl) return;
  if(!q && !selectedCat){ listEl.innerHTML = '<div style="text-align:center;color:#0369a1;padding:12px;background:#f0f9ff;border-radius:10px">اختر نوعاً من الأعلى أو اكتب اسم الدواء / رقم الشركة</div>'; return; }
  const matches = items.filter(it => (!selectedCat || it.c === selectedCat) && (!q || it.n.toLowerCase().includes(q) || String(it.serial || '').toLowerCase().includes(q)));
  if(!matches.length){
    const catHit = findCatalogMatch(rawQ);
    listEl.innerHTML = `<div style="text-align:center;color:#92400e;padding:12px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px"><div>لا توجد أدوية مطابقة في المخزون</div><button type="button" class="btnW" style="margin-top:8px" onclick="openUnmetModal('${rawQ.replace(/'/g,'')}', '${catHit && catHit.serial ? catHit.serial.replace(/'/g,'') : ''}')">+ تسجيل كطلب غير متوفر</button></div>`;
    return;
  }
  listEl.innerHTML = matches.map(it => {
    const idx = items.indexOf(it), spb = Number(it.stripsPerBox || 10), stripPrice = getStripPrice(it);
    const activeB = (it.batches || []).filter(b => Number(b.qty || 0) > 0);
    const expHint = activeB.length && activeB[0].exp ? ` • انتهاء: ${activeB[0].exp}` : (it.exp ? ` • انتهاء: ${it.exp}` : '');
    return `<div class="item" style="flex-direction:column;align-items:stretch"><div style="display:flex;justify-content:space-between;align-items:center"><div><b>${it.n}</b> ${it.serial ? `<span class="cat">[${it.serial}]</span>` : ''}<br><span class="cat">${it.c}</span> • <span class="${it.q<=5?'low':''}">متوفر: ${it.q} علبة</span><small style="color:#475569">${expHint}</small></div><div style="text-align:left"><b>علبة: ${fmt(it.s)}</b><br>${spb > 1 ? `<small style="color:#0369a1">شريط: ${fmt(stripPrice)}</small>` : ''}</div></div><div class="unit-bar"><button type="button" class="btn2" onclick="addSaleItem(${idx},'box',1)">+ 1 علبة</button><button type="button" class="unit-btn" onclick="addSaleItem(${idx},'strip',1)">1 شريط</button><button type="button" class="unit-btn" onclick="addSaleItem(${idx},'strip',2)">2 شريط</button><button type="button" class="unit-btn" onclick="addSaleItem(${idx},'strip',3)">3 شريط</button><button type="button" class="unit-btn" onclick="addSaleItem(${idx},'strip',4)">4 شريط</button><button type="button" class="unit-btn" onclick="addSaleItem(${idx},'strip',5)">5 شريط</button></div></div>`;
  }).join('');
}
window.renderSale = renderSale;

function addSaleItem(idx, mode, count){
  const it = items[idx]; if(!it || Number(it.q) <= 0) return alert('الصنف غير متوفر في المخزون');
  const spb = Number(it.stripsPerBox || 10), qtyBoxes = mode === 'box' ? Number(count) : (spb > 1 ? Number(count)/spb : Number(count));
  const unitPrice = mode === 'box' ? Number(it.s) : getStripPrice(it), unitLabel = mode === 'box' ? 'علبة' : 'شريط';
  if(cart.filter(c => c.idx === idx).reduce((s,c) => s + c.qtyBoxes, 0) + qtyBoxes > Number(it.q) + 0.0001) return alert('الكمية أكبر من المتوفر');
  const existing = cart.find(c => c.idx === idx && c.mode === mode);
  if(existing){ existing.count += count; existing.qtyBoxes += qtyBoxes; existing.lineTotal = Math.round(existing.count * existing.unitPrice); }
  else cart.push({ idx, name: it.n, serial: it.serial || '', mode, unitLabel, count, unitPrice, qtyBoxes, lineTotal: Math.round(count * unitPrice) });
  renderCart();
}
window.addSaleItem = addSaleItem;

function renderCart(){
  const el = document.getElementById('cart');
  if(!cart.length){ el.innerHTML = '<div style="color:#64748b;padding:8px">السلة فارغة</div>'; document.getElementById('total').textContent = 'الإجمالي: 0 ج'; return; }
  el.innerHTML = cart.map((c,i) => `<div class="item"><div><b>${c.name}</b> <span class="cat">[${c.count} ${c.unitLabel}]</span><br><small>${fmt(c.unitPrice)} × ${c.count} = <b>${fmt(c.lineTotal)}</b></small></div><button type="button" class="btnD" onclick="rmCart(${i})">حذف</button></div>`).join('');
  document.getElementById('total').textContent = 'الإجمالي: ' + fmt(cart.reduce((s,c) => s + c.lineTotal, 0));
}
function rmCart(i){ cart.splice(i,1); renderCart(); }
function clearCart(){ cart = []; renderCart(); }

function deductFromBatches(it, qtyBoxes){
  if (!it) return;
  normalizeBatches(it);
  let rem = Number(qtyBoxes || 0);
  for(let i = 0; i < it.batches.length && rem > 0; i++){
    const bQty = Number(it.batches[i].qty || 0);
    if(bQty <= 0) continue;
    const take = Math.min(bQty, rem);
    it.batches[i].qty = Number((bQty - take).toFixed(3));
    rem = Number((rem - take).toFixed(3));
  }
  const newTotal = Number(it.batches.reduce((sum, b) => sum + Number(b.qty || 0), 0).toFixed(3));
  it.q = Math.max(0, newTotal);
  it.batches = it.batches.filter(b => Number(b.qty || 0) > 0);
  if (it.q <= 0) {
    it.q = 0;
    it.batches = [];
  } else {
    normalizeBatches(it);
  }
}

function checkout(){
  if(!cart.length) return alert('السلة فارغة');
  const pay = document.getElementById('payType').value, cust = (document.getElementById('custName').value || '').trim() || (pay === 'دين' ? 'زبون آجل' : 'زبون نقدي'), phone = (document.getElementById('custPhone').value || '').trim();
  const inv = { id: 'INV-' + String(sales.length + 101).padStart(4,'0'), date: todayISO(), time: new Date().toLocaleTimeString('ar-EG'), cust, phone, pay, total: cart.reduce((s,c) => s + c.lineTotal, 0), items: cart.map(c => ({ n: c.name, serial: c.serial || '', unit: c.unitLabel, qty: c.count, price: c.unitPrice, lineTotal: c.lineTotal, qtyBoxes: c.qtyBoxes })) };
  cart.forEach(c => {
    const targetItem = items[c.idx] && normKey(items[c.idx].n) === normKey(c.name)
      ? items[c.idx]
      : (findItemMatch(c.serial || c.name) || items[c.idx]);
    if(targetItem) deductFromBatches(targetItem, c.qtyBoxes);
  });
  sales.unshift(inv); cart = []; document.getElementById('custName').value = ''; document.getElementById('custPhone').value = '';
  save(); renderCart(); renderSale(); renderInv(document.getElementById('invSearch')?.value || ''); renderDash(); openSalesInvoice(0);
}


function renderInv(q){
  const totEl = document.getElementById('invTotalValue'); if(totEl) totEl.textContent = fmt(stockTotalValue());
  const bodyEl = document.getElementById('invBody'); if(!bodyEl) return;
  const term = (q || '').trim().toLowerCase();
  const list = items.filter(i => !term || i.n.toLowerCase().includes(term) || i.c.toLowerCase().includes(term) || String(i.serial || '').toLowerCase().includes(term));
  bodyEl.innerHTML = list.map(it => {
    const idx = items.indexOf(it), activeB = (it.batches || []).filter(b => Number(b.qty || 0) > 0);
    const batchesHtml = activeB.length ? activeB.map((b, bi) => `<span class="batch-chip"><b>دفعة ${bi+1} (${b.qty}):</b> ${b.mfg ? `إنتاج ${b.mfg}` : ''} ${b.exp ? `| انتهاء <b>${b.exp}</b>` : ''}</span>`).join('') : `<span style="color:#64748b;font-size:11px">انتهاء: ${it.exp || '-'}</span>`;
    return `<tr><td><b>${it.n}</b><br><span class="cat">${it.c}</span></td><td>${it.serial || '-'}</td><td>${fmt(it.s)}</td><td class="${Number(it.q)<=5?'low':''}">${it.q}</td><td>${batchesHtml}</td><td><button type="button" class="btn2" onclick="startEditDrug(${idx})">+ دفعة / تعديل</button> <button type="button" class="btnD" onclick="delItem(${idx})">حذف</button></td></tr>`;
  }).join('');
}

function renderEditBatchesList(it){
  const box = document.getElementById('editBatchesBox'); if(!box) return;
  const blist = it.batches || [];
  box.innerHTML = blist.length ? `<div style="font-size:12px;font-weight:700;color:#0369a1;margin-bottom:4px">الدفعات الحالية:</div>` + blist.map((b, bi) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px dashed #cbd5e1;font-size:12px"><span><b>دفعة ${bi+1}:</b> ${b.qty} علبة ${b.mfg ? `| إنتاج: ${b.mfg}` : ''} ${b.exp ? `| انتهاء: ${b.exp}` : ''}</span><button type="button" class="btnD" onclick="deleteBatchFromItem(${bi})">حذف</button></div>`).join('') : '<div style="font-size:12px;color:#64748b">لا توجد دفعات مسجلة حالياً</div>';
}

function deleteBatchFromItem(bIdx){ if(editingIdx === null || !items[editingIdx]) return; items[editingIdx].batches.splice(bIdx, 1); normalizeBatches(items[editingIdx]); save(); renderEditBatchesList(items[editingIdx]); renderInv(document.getElementById('invSearch')?.value || ''); renderDash(); }
function startEditDrug(idx){
  editingIdx = idx;
  const it = normalizeBatches(items[idx]);
  document.getElementById('editDrugName').textContent = it.n;
  const eName = document.getElementById('editName'), eSer = document.getElementById('editSerial');
  if(eName) eName.value = it.n;
  if(eSer) eSer.value = it.serial || lookupCompanyBarcodeByName(it.n) || '';
  document.getElementById('editPrice').value = it.s;
  document.getElementById('editAddQty').value = '';
  document.getElementById('editMfg').value = '';
  document.getElementById('editExp').value = '';
  renderEditBatchesList(it);
  document.getElementById('editBox').classList.remove('hidden');
  document.getElementById('editBox').scrollIntoView({behavior:'smooth'});
}

function removeFulfilledUnmetRequestsByNameOrSerial(name, serial){
  const nKey = normKey(name);
  const sKey = normKey(serial);
  if (!nKey && !sKey) return;
  unmetRequests = unmetRequests.filter(u => {
    const un = normKey(u.name);
    const us = normKey(u.serial);
    const sameName = nKey && un && (un === nKey || un.includes(nKey) || nKey.includes(un));
    const sameSerial = sKey && us && un === '' ? false : (sKey && us && us === sKey);
    return !(sameName || sameSerial);
  });
}

function cancelEditDrug(){
  editingIdx = null;
  const box = document.getElementById('editBox');
  if (box) box.classList.add('hidden');
}
window.cancelEditDrug = cancelEditDrug;

function saveEditDrug(){
  if(editingIdx === null || !items[editingIdx]) return;
  const it = items[editingIdx];
  const eNameEl = document.getElementById('editName'), eSerEl = document.getElementById('editSerial');
  const newName = (eNameEl ? eNameEl.value : it.n).trim() || it.n;
  const newSerial = eSerEl ? eSerEl.value.trim() : (it.serial || '');
  const newPrice = Number(document.getElementById('editPrice').value);
  const addQty = Number(document.getElementById('editAddQty').value || 0);
  const mfg = document.getElementById('editMfg').value, exp = document.getElementById('editExp').value;
  if(!(newPrice > 0)) return alert('أدخل سعراً صحيحاً');

  const oldKey = normKey(it.n);
  if(oldKey && catalog[oldKey] && normKey(newName) !== oldKey) delete catalog[oldKey];

  it.n = newName;
  it.serial = newSerial;
  it.s = newPrice;
  if(!Array.isArray(it.batches)) it.batches = [];
  if(addQty > 0){
    const matchBatch = it.batches.find(b => (b.mfg || '') === (mfg || '') && (b.exp || '') === (exp || ''));
    if(matchBatch) matchBatch.qty = Number((Number(matchBatch.qty || 0) + addQty).toFixed(3));
    else it.batches.push({ qty: addQty, mfg: mfg || '', exp: exp || '' });
  }
  normalizeBatches(it);
  saveCompanyBarcode(it.n, it.serial, it.c);
  if (Number(it.q || 0) > 0) {
    removeFulfilledUnmetRequestsByNameOrSerial(it.n, it.serial);
  }
  save();
  cancelEditDrug();
  renderInv(document.getElementById('invSearch')?.value || '');
  renderSale();
  renderUnmetList();
  renderDash();
  alert('تم حفظ الاسم والباركود والدفعة بنجاح ✅');
}

function addDrug(){
  const n = document.getElementById('nName').value.trim();
  const serEl = document.getElementById('nSerial');
  let serial = serEl.value.trim();
  const c = document.getElementById('nCat').value;
  const s = Number(document.getElementById('nSell').value);
  const stripsPerBox = Number(document.getElementById('nStrips').value) || 10;
  const q = Number(document.getElementById('nQty').value) || 0;
  const mfg = document.getElementById('nMfg').value || '', exp = document.getElementById('nExp').value || '';
  if(!n || !(s > 0)) return alert('أدخل اسم الدواء وسعر البيع');
  if(!serial) serial = lookupCompanyBarcodeByName(n);

  const existing = findItemMatch(serial || n);
  if(existing){
    existing.n = n;
    if(serial) existing.serial = serial;
    existing.s = s;
    if(q > 0){
      if(!Array.isArray(existing.batches)) existing.batches = [];
      const sameB = existing.batches.find(b => (b.mfg||'') === mfg && (b.exp||'') === exp);
      if(sameB) sameB.qty = Number((Number(sameB.qty||0) + q).toFixed(3));
      else existing.batches.push({ qty: q, mfg, exp });
    }
    normalizeBatches(existing);
  }else{
    items.unshift(normalizeBatches({ n, serial, c, s, stripsPerBox, q, mfg, exp, batches: q > 0 ? [{ qty: q, mfg, exp }] : [] }));
  }

  saveCompanyBarcode(n, serial, c);
  const savedItem = findItemMatch(serial || n);
  if (savedItem && Number(savedItem.q || 0) > 0) {
    removeFulfilledUnmetRequestsByNameOrSerial(n, serial);
  }
  save();
  ['nName','nSerial','nSell','nQty','nMfg','nExp'].forEach(id => { const el = document.getElementById(id); if(el) el.value = ''; });
  alert('تم حفظ الدواء وباركود الشركة في المخزون والقاعدة ✅');
  show('inv', document.querySelector('nav button[data-tab="inv"]'));
}


function delItem(i){ if(confirm('حذف ' + items[i].n + ' ؟')){ items.splice(i, 1); save(); renderInv(document.getElementById('invSearch')?.value || ''); renderDash(); } }
function autofillSerialFromCatalog(){ const nameVal = document.getElementById('nName').value.trim(), serEl = document.getElementById('nSerial'); if(!nameVal || serEl.value.trim()) return; const hit = findCatalogMatch(nameVal); if(hit && hit.serial) serEl.value = hit.serial; }

function openUnmetModal(presetName = '', presetSerial = ''){
  const name = presetName || (document.getElementById('search')?.value || '').trim();
  document.getElementById('uDrugName').value = name; document.getElementById('uSerial').value = presetSerial || ''; document.getElementById('uQty').value = 1;
  if(name && !presetSerial) autofillUnmetSerial();
  document.getElementById('unmetModal').classList.add('open');
}
window.openUnmetModal = openUnmetModal;
function closeUnmetModal(){ document.getElementById('unmetModal').classList.remove('open'); }
function autofillUnmetSerial(){ const name = document.getElementById('uDrugName').value.trim(), serEl = document.getElementById('uSerial'); if(!name || serEl.value.trim()) return; const hit = findCatalogMatch(name); if(hit && hit.serial) serEl.value = hit.serial; }
function saveUnmetRequest(){
  const name = document.getElementById('uDrugName').value.trim(), serial = document.getElementById('uSerial').value.trim(), qty = Number(document.getElementById('uQty').value || 1), reason = document.getElementById('uReason').value;
  if(!name) return alert('أدخل اسم الدواء المطلوب');
  unmetRequests.unshift({ id: 'UNM-' + String(unmetRequests.length + 101).padStart(4,'0'), date: todayISO(), name, serial, qty, reason });
  upsertCatalog(name, serial, ''); save(); closeUnmetModal(); renderUnmetList(); renderDash(); alert('تم تسجيل الطلب ✅');
}
function renderUnmetList(){
  const el = document.getElementById('unmetList'); if(!el) return;
  el.innerHTML = unmetRequests.length ? unmetRequests.slice(0,10).map(u => `<div class="item"><div><b>${u.name}</b> ${u.serial ? `<span class="cat">[${u.serial}]</span>` : ''}<br><small style="color:#475569">الكمية: ${u.qty} • ${u.reason} • ${u.date}</small></div><span class="cat">طلب سوق</span></div>`).join('') : '<div style="color:#64748b">لا توجد طلبات غير متوفرة مسجلة بعد</div>';
}

function addBankTx(){
  const sender = document.getElementById('bSender').value.trim() || 'عميل بنكك', phone = document.getElementById('bPhone').value.trim() || 'غير محدد', amount = Number(document.getElementById('bAmount').value), note = document.getElementById('bNote').value.trim() || 'تحويل بنكك';
  if(!(amount > 0)) return alert('أدخل مبلغ المعاملة');
  bankTx.unshift({ id: 'BNK-' + String(bankTx.length + 101).padStart(4,'0'), date: todayISO(), time: new Date().toLocaleTimeString('ar-EG'), sender, phone, amount, note, channel: 'بنكك' });
  save(); ['bSender','bPhone','bAmount','bNote'].forEach(id => document.getElementById(id).value = ''); openBankInvoice(0);
}

function renderDebts(){
  const grouped = {};
  sales.filter(s => s.pay === 'دين').forEach(d => {
    if(!grouped[d.cust]) grouped[d.cust] = {name: d.cust, phone: d.phone || '', total: 0, records: []};
    grouped[d.cust].total += Number(d.total || 0); if(d.phone && !grouped[d.cust].phone) grouped[d.cust].phone = d.phone; grouped[d.cust].records.push(d);
  });
  const list = Object.values(grouped);
  document.getElementById('debtList').innerHTML = list.length ? list.map(g => `<div class="item"><div><button type="button" class="link-btn" data-dname="${encodeURIComponent(g.name)}" onclick="showDebtDetails(decodeURIComponent(this.dataset.dname))">${g.name}</button><br><small style="color:#475569">هاتف: ${g.phone || 'غير مسجل'} • الفواتير: ${g.records.length}</small></div><div style="display:flex;align-items:center;gap:8px"><b>${fmt(g.total)}</b><button type="button" class="btnD" data-dname="${encodeURIComponent(g.name)}" onclick="delCustomerDebtAll(decodeURIComponent(this.dataset.dname))">حذف</button></div></div>`).join('') : 'لا توجد ديون مسجلة ✅';
}
function delCustomerDebtAll(name){ if(!confirm('حذف جميع ديون (' + name + ') ؟')) return; sales = sales.filter(s => !(s.pay === 'دين' && s.cust === name)); save(); renderDebts(); renderDash(); document.getElementById('debtDetailsCard').classList.add('hidden'); }
function delSingleDebtRecord(invId, custName){ if(!confirm('حذف السجل (' + invId + ') ؟')) return; sales = sales.filter(s => !(s.pay === 'دين' && s.id === invId)); save(); renderDebts(); renderDash(); const rem = sales.filter(s => s.pay === 'دين' && s.cust === custName); if(rem.length) showDebtDetails(custName); else document.getElementById('debtDetailsCard').classList.add('hidden'); }
function showDebtDetails(name){
  const records = sales.filter(s => s.pay === 'دين' && s.cust === name), total = records.reduce((a,r) => a + Number(r.total || 0), 0);
  document.getElementById('debtPersonTitle').textContent = `${name} (${fmt(total)})`;
  document.getElementById('debtPersonPhone').textContent = `رقم الهاتف: ${records.find(r => r.phone)?.phone || 'غير مسجل'}`;
  document.getElementById('debtPersonBody').innerHTML = records.map(r => `<div class="item" style="flex-direction:column;align-items:stretch"><div style="display:flex;justify-content:space-between;align-items:center"><b>${r.id||''} — ${r.date}</b><div><b>${fmt(r.total)}</b> <button type="button" class="btnD" data-invid="${encodeURIComponent(r.id||'')}" data-cname="${encodeURIComponent(name)}" onclick="delSingleDebtRecord(decodeURIComponent(this.dataset.invid), decodeURIComponent(this.dataset.cname))">حذف</button></div></div><div style="font-size:13px;color:#334155;margin-top:4px">${(r.items||[]).map(x => `${x.n} [${x.qty} ${x.unit||'علبة'}]`).join(' ، ')}</div></div>`).join('');
  document.getElementById('debtDetailsCard').classList.remove('hidden');
}

function calcCompanyRemaining(){ const rem = Math.max(0, Number(document.getElementById('cTotal')?.value || 0) - Number(document.getElementById('cPaid')?.value || 0)); const disp = document.getElementById('cAutoRemDisplay'); if(disp) disp.textContent = fmt(rem); return rem; }
function addCompanyDebt(){
  const company = (document.getElementById('cName').value || '').trim(), totalAmount = Number(document.getElementById('cTotal').value || 0), paid = Number(document.getElementById('cPaid').value || 0), date = document.getElementById('cDate').value || todayISO();
  if(!company || totalAmount <= 0 || paid < 0 || paid > totalAmount) return alert('تحقق من بيانات الشركة والمبالغ');
  compDebts.unshift({ id: 'CMP-' + String(compDebts.length + 101).padStart(4,'0'), company, totalAmount, paid, remaining: Math.max(0, totalAmount - paid), date });
  save(); ['cName','cTotal','cPaid'].forEach(id => document.getElementById(id).value = ''); calcCompanyRemaining(); renderCompDebts(); renderDash(); alert('تم الحفظ ✅');
}
function payCompanyDebt(idx){
  const rec = compDebts[idx]; if(!rec) return;
  const val = prompt(`المتبقي لشركة (${rec.company}): ${rec.remaining}\nأدخل مبلغ الدفعة:`); if(val === null) return;
  const payAmt = Number(val); if(!(payAmt > 0)) return alert('أدخل مبلغاً صحيحاً');
  const actualPay = Math.min(Number(rec.remaining || 0), payAmt); rec.paid = Number(rec.paid || 0) + actualPay; rec.remaining = Math.max(0, Number(rec.remaining || 0) - actualPay);
  save(); renderCompDebts(); renderDash(); if(!document.getElementById('compDetailsCard').classList.contains('hidden')) showCompanyDetails(rec.company);
}
function delCompanyDebt(idx){ if(confirm('حذف سجل الشركة؟')){ compDebts.splice(idx, 1); save(); renderCompDebts(); renderDash(); document.getElementById('compDetailsCard').classList.add('hidden'); } }
function renderCompDebts(){
  const totEl = document.getElementById('compTotalRem'); if(totEl) totEl.textContent = fmt(compDebts.reduce((a,c) => a + Number(c.remaining||0), 0));
  const body = document.getElementById('compDebtBody'); if(!body) return;
  body.innerHTML = compDebts.length ? compDebts.map((c,i) => `<tr><td><button type="button" class="link-btn" data-cname="${encodeURIComponent(c.company)}" onclick="showCompanyDetails(decodeURIComponent(this.dataset.cname))">${c.company}</button></td><td>${fmt(c.totalAmount ?? (Number(c.paid||0)+Number(c.remaining||0)))}</td><td>${fmt(c.paid)}</td><td class="${Number(c.remaining)>0?'low':''}">${fmt(c.remaining)}</td><td>${c.date}</td><td>${Number(c.remaining)>0 ? `<button type="button" class="btn2" onclick="payCompanyDebt(${i})">سداد</button>` : 'مسدد ✅'} <button type="button" class="btnD" onclick="delCompanyDebt(${i})">حذف</button></td></tr>`).join('') : '<tr><td colspan="6" style="text-align:center;color:#64748b">لا توجد مديونيات شركات</td></tr>';
}
function showCompanyDetails(companyName){
  const records = compDebts.filter(c => c.company === companyName), sumTot = records.reduce((a,c) => a + Number(c.totalAmount ?? (Number(c.paid||0)+Number(c.remaining||0))), 0), sumPaid = records.reduce((a,c) => a + Number(c.paid||0), 0), sumRem = records.reduce((a,c) => a + Number(c.remaining||0), 0);
  document.getElementById('compDetailTitle').textContent = companyName;
  document.getElementById('compDetailSummary').innerHTML = `الكلي: <b>${fmt(sumTot)}</b> • المدفوع: <b>${fmt(sumPaid)}</b> • المتبقي: <b class="${sumRem>0?'low':''}">${fmt(sumRem)}</b>`;
  document.getElementById('compDetailBody').innerHTML = records.map(r => `<div class="item"><div><b>${r.id || 'سجل'} — ${r.date}</b><br><small>الكلي: ${fmt(r.totalAmount ?? (Number(r.paid||0)+Number(r.remaining||0)))} • المدفوع: ${fmt(r.paid)}</small></div><b class="${Number(r.remaining)>0?'low':''}">المتبقي: ${fmt(r.remaining)}</b></div>`).join('');
  document.getElementById('compPdfBtn').onclick = () => openCompanyStatementPdf(companyName);
  document.getElementById('compDetailsCard').classList.remove('hidden');
}
function openCompanyStatementPdf(companyName){
  const records = compDebts.filter(c => c.company === companyName); if(!records.length) return;
  const sumTot = records.reduce((a,c) => a + Number(c.totalAmount ?? (Number(c.paid||0)+Number(c.remaining||0))), 0), sumPaid = records.reduce((a,c) => a + Number(c.paid||0), 0), sumRem = records.reduce((a,c) => a + Number(c.remaining||0), 0);
  const rowsHtml = records.map((r,i) => `<tr><td>${i+1}</td><td>${r.date}</td><td>${fmt(r.totalAmount ?? (Number(r.paid||0)+Number(r.remaining||0)))}</td><td>${fmt(r.paid)}</td><td><b>${fmt(r.remaining)}</b></td></tr>`).join('');
  document.getElementById('invPrintArea').innerHTML = `<div class="inv-sheet"><div class="inv-top"><h2>${settings.name || 'صيدليتي'} — كشف مديونية شركة</h2><div class="inv-aya">${settings.aya || ''}</div></div><div class="inv-meta"><div><div><b>الشركة:</b> ${companyName}</div><div><b>الإجمالي:</b> ${fmt(sumTot)}</div></div><div style="text-align:left"><div><b>التاريخ:</b> ${todayISO()}</div><div><b>المدفوع:</b> ${fmt(sumPaid)}</div></div></div><table class="inv-table"><thead><tr><th>م</th><th>التاريخ</th><th>الكلي</th><th>المدفوع</th><th>المتبقي</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="inv-sum-row"><div><b>المتبقي للشركة</b></div><div class="inv-total-badge">${fmt(sumRem)}</div></div><div class="inv-foot-grid"><div class="inv-sig">${signatureLine()}</div><div class="inv-contact"><div>${settings.address || ''}</div><div>${settings.phone || ''}</div></div></div></div>`;
  document.getElementById('invModal').classList.add('open');
}

function renderRep(){
  document.getElementById('salesInvList').innerHTML = sales.length ? sales.slice(0,50).map((s,idx) => `<div class="item"><div><b>${s.id||'فاتورة'} — ${s.cust}</b> (${s.pay})<br><small>${s.date} ${s.time}</small></div><div style="text-align:left"><b>${fmt(s.total)}</b><br><button type="button" class="btn2" onclick="openSalesInvoice(${idx})">عرض الفاتورة</button></div></div>`).join('') : 'لا توجد فواتير مبيعات';
  document.getElementById('bankInvList').innerHTML = bankTx.length ? bankTx.slice(0,50).map((b,idx) => `<div class="item"><div><b>${b.id} — ${b.sender}</b> (بنكك)<br><small>${b.date} • ${b.note}</small></div><div style="text-align:left"><b>${fmt(b.amount)}</b><br><button type="button" class="btn2" onclick="openBankInvoice(${idx})">عرض الإيصال</button></div></div>`).join('') : 'لا توجد معاملات بنكك';
  document.getElementById('lastAutoBackup').textContent = lastAutoBackupDate || 'لم يتم بعد';
  document.getElementById('lastDriveSync').textContent = lastDriveSyncDate || 'لم يتم بعد';
}
function openSalesInvoice(idx){
  const inv = sales[idx]; if(!inv) return;
  const rowsHtml = (inv.items||[]).map((it,i) => `<tr><td>${i+1}</td><td style="text-align:right"><b>${it.n}</b> <small>(${it.unit||'علبة'})</small></td><td>${fmt(it.price)}</td><td>${it.qty}</td><td><b>${fmt(it.lineTotal ?? (it.price * it.qty))}</b></td></tr>`).join('');
  document.getElementById('invPrintArea').innerHTML = `<div class="inv-sheet"><div class="inv-top"><h2>${settings.name || 'صيدليتي'}</h2><div class="inv-aya">${settings.aya || ''}</div></div><div class="inv-meta"><div><div><b>رقم الفاتورة:</b> ${inv.id || '-'}</div><div><b>العميل:</b> ${inv.cust}</div><div><b>الهاتف:</b> ${inv.phone || '-'}</div></div><div style="text-align:left"><div><b>التاريخ:</b> ${inv.date}</div><div><b>الوقت:</b> ${inv.time}</div><div><b>الدفع:</b> ${inv.pay}</div></div></div><table class="inv-table"><thead><tr><th>م</th><th>الصنف</th><th>السعر</th><th>الكمية</th><th>المجموع</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="inv-sum-row"><div><b>المجموع</b></div><div class="inv-total-badge">${fmt(inv.total)}</div></div><div class="inv-foot-grid"><div class="inv-sig">${signatureLine()}</div><div class="inv-contact"><div>${settings.address || ''}</div><div>${settings.phone || ''}</div></div></div></div>`;
  document.getElementById('invModal').classList.add('open');
}
function openBankInvoice(idx){
  const b = bankTx[idx]; if(!b) return;
  document.getElementById('invPrintArea').innerHTML = `<div class="inv-sheet"><div class="inv-top"><h2>${settings.name || 'صيدليتي'} — إيصال بنكك</h2><div class="inv-aya">${settings.aya || ''}</div></div><div class="inv-meta"><div><div><b>رقم الإيصال:</b> ${b.id}</div><div><b>المرسل:</b> ${b.sender}</div><div><b>الهاتف:</b> ${b.phone}</div></div><div style="text-align:left"><div><b>التاريخ:</b> ${b.date}</div><div><b>الوقت:</b> ${b.time}</div></div></div><table class="inv-table"><thead><tr><th>م</th><th>البيان</th><th>المبلغ</th></tr></thead><tbody><tr><td>1</td><td><b>${b.note}</b></td><td><b>${fmt(b.amount)}</b></td></tr></tbody></table><div class="inv-sum-row"><div><b>الإجمالي</b></div><div class="inv-total-badge">${fmt(b.amount)}</div></div><div class="inv-foot-grid"><div class="inv-sig">${signatureLine()}</div><div class="inv-contact"><div>${settings.address || ''}</div><div>${settings.phone || ''}</div></div></div></div>`;
  document.getElementById('invModal').classList.add('open');
}
function closeInvModal(){ document.getElementById('invModal').classList.remove('open'); }

function buildReportHtml(td){
  const esc = str => String(str||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>تقرير - ' + td + '</title><style>body{font-family:Tahoma;padding:20px}table{width:100%;border-collapse:collapse;margin:10px 0}th,td{border:1px solid #bae6fd;padding:6px;font-size:12px;text-align:right}th{background:#0284c7;color:#fff}</style></head><body><h2>تقرير ' + esc(settings.name||'صيدليتي') + ' (' + td + ')</h2><p>قيمة المخزون: ' + fmt(stockTotalValue()) + ' | المبيعات: ' + sales.length + ' | بنكك: ' + bankTx.length + '</p><h3>المخزون</h3><table><thead><tr><th>الدواء</th><th>الرقم</th><th>السعر</th><th>الكمية</th><th>الانتهاء</th></tr></thead><tbody>' + items.map(i => `<tr><td>${esc(i.n)}</td><td>${esc(i.serial||'-')}</td><td>${fmt(i.s)}</td><td>${i.q}</td><td>${esc(i.exp||'-')}</td></tr>`).join('') + '</tbody></table><p>' + esc(signatureLine()) + '</p></body></html>';
}
function runDailyPdfBackup(manual){
  const td = todayISO(); if(!manual && lastAutoBackupDate === td) return;
  const blob = new Blob([buildReportHtml(td)], {type:'application/pdf'}), url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = 'saydaliti-report-' + td + '.pdf'; document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(url), 1500);
  lastAutoBackupDate = td; localStorage.setItem('ph_last_pdf_date', td);
  const lbl = document.getElementById('lastAutoBackup'); if(lbl) lbl.textContent = td;
  triggerLocalNotification('النسخة اليومية جاهزة', `تم حفظ تقرير يوم ${td}`);
}
async function syncReportToDrive(manual){
  const td = todayISO(), url = (settings.gasUrl || '').trim();
  if(!url){ if(manual) alert('أدخل رابط Google Apps Script في الإعدادات أولاً.'); return; }
  if(!manual && lastDriveSyncDate === td) return;
  try{
    await fetch(url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ date: td, pharmacy: settings.name || 'صيدليتي', htmlContent: buildReportHtml(td), backup: { items, catalog, sales, bankTx, compDebts, unmetRequests } }) });
    lastDriveSyncDate = td; localStorage.setItem('ph_last_drive_date', td);
    const lbl = document.getElementById('lastDriveSync'); if(lbl) lbl.textContent = td;
    if(manual) alert('تم الإرسال إلى Google Drive ✅');
  }catch(e){ if(manual) alert('تعذر الإرسال إلى Drive'); }
}

function saveSet(){
  const n = document.getElementById('sName').value.trim(); if(n) settings.name = n;
  settings.phone = document.getElementById('sPhone').value.trim(); settings.alertPhone = document.getElementById('sAlertPhone').value.trim(); settings.address = document.getElementById('sAddress').value.trim();
  const ay = document.getElementById('sAya').value.trim(); if(ay) settings.aya = ay;
  settings.signature = document.getElementById('sSignature').value.trim(); settings.gasUrl = document.getElementById('sGasUrl').value.trim();
  save(); renderDash(); alert('تم حفظ الإعدادات ✅');
}
function exportBackup(){
  const blob = new Blob([JSON.stringify({app:"saydaliti-pos",exportedAt:new Date().toISOString(),items,catalog,sales,bankTx,compDebts,unmetRequests,settings},null,2)], {type:"application/json"});
  const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = "saydaliti-backup-" + todayISO() + ".json"; a.click(); URL.revokeObjectURL(url);
}
function importBackup(ev){
  const file = ev.target.files[0]; if(!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try{
      const data = JSON.parse(reader.result); if(!Array.isArray(data.items)) return alert("ملف غير صالح");
      items = data.items.map(normalizeBatches); window.items = items; catalog = data.catalog || catalog; sales = data.sales || []; bankTx = data.bankTx || []; compDebts = data.compDebts || []; unmetRequests = data.unmetRequests || []; settings = Object.assign(settings, data.settings || {});
      save(); fillCategoriesUI(); renderSale(); renderInv(''); renderDebts(); renderCompDebts(); renderRep(); renderUnmetList(); populateSettingsInputs(); renderDash(); alert("تمت الاستعادة ✅");
    }catch(e){ alert("تعذر قراءة الملف"); }
    ev.target.value = "";
  };
  reader.readAsText(file);
}
function resetAll(){ if(confirm('مسح كل البيانات والعودة للمخزون الأصلي؟')){ localStorage.clear(); location.reload(); } }
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; document.getElementById("installBtn").classList.remove("hidden"); });
async function installPWA(){ if(!deferredPrompt) return; deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; document.getElementById("installBtn").classList.add("hidden"); }
if("serviceWorker" in navigator){ window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {})); }

(function initApp(){
  const tEl = document.getElementById('today'); if(tEl) tEl.textContent = new Date().toLocaleDateString('ar-EG');
  const cDateEl = document.getElementById('cDate'); if(cDateEl && !cDateEl.value) cDateEl.value = todayISO();
  populateSettingsInputs();
  setInterval(() => { const cEl = document.getElementById('clock'); if(cEl) cEl.textContent = new Date().toLocaleTimeString('ar-EG'); }, 1000);
  fillCategoriesUI(); renderSale(); renderUnmetList(); renderDash(); renderInv(''); renderCompDebts(); checkExpiryAlerts(false);
  setInterval(() => { checkExpiryAlerts(false); const h = new Date().getHours(); if(h >= 0 && h < 2){ runDailyPdfBackup(false); syncReportToDrive(false); } }, 60000);
})();

// === نظام المزامنة الفورية مع Google Sheets (SaydalitiCloud) ===
const CLOUD_SYNC_QUEUE_KEY = 'ph_cloud_sync_queue_v1';
const CLOUD_DEVICE_ID_KEY = 'ph_cloud_device_id_v1';

function getCloudDeviceId_() {
  let id = localStorage.getItem(CLOUD_DEVICE_ID_KEY);
  if (!id) {
    id = 'dev_' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(CLOUD_DEVICE_ID_KEY, id);
  }
  return id;
}

function getSyncQueue_() {
  const q = safeLoad(CLOUD_SYNC_QUEUE_KEY, []);
  return Array.isArray(q) ? q : [];
}

function setSyncQueue_(q) {
  try {
    localStorage.setItem(CLOUD_SYNC_QUEUE_KEY, JSON.stringify(q || []));
  } catch (_) {}
}

function enqueueCloudOperation(type, payload) {
  if (!type) return;
  const op = {
    opId: 'op_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    type: type,
    deviceId: getCloudDeviceId_(),
    createdAt: new Date().toISOString(),
    payload: payload || {}
  };
  const queue = getSyncQueue_();
  queue.push(op);
  setSyncQueue_(queue);
  flushCloudSyncQueue();
}

async function flushCloudSyncQueue() {
  const url = (settings && settings.gasUrl) ? settings.gasUrl : CLOUD_REPORT_URL;
  if (!url || !navigator.onLine) return;

  const queue = getSyncQueue_();
  if (!queue.length) return;

  const remaining = [];
  for (let i = 0; i < queue.length; i++) {
    const op = queue[i];
    try {
      await fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'sync_op',
          operation: op
        })
      });
    } catch (_) {
      remaining.push(op);
      remaining.push.apply(remaining, queue.slice(i + 1));
      break;
    }
  }
  setSyncQueue_(remaining);
}

// جلب المبيعات والأصناف من الشيت لتحديث الأجهزة الأخرى
async function pullCloudState() {
  const url = (settings && settings.gasUrl) ? settings.gasUrl : CLOUD_REPORT_URL;
  if (!url || !navigator.onLine) return;
  // لا تسحب فوق بيانات لم تُرسل بعد من هذا الجهاز
  if (getSyncQueue_().length > 0) {
    await flushCloudSyncQueue();
    return;
  }

  try {
    const res = await fetch(url + '?action=pull&_t=' + Date.now());
    const data = await res.json();
    if (!data || !data.ok) return;

    let changed = false;

    if (Array.isArray(data.items) && data.items.length > 0) {
      items = data.items.map(normalizeBatches);
      window.items = items;
      changed = true;
    }

    if (Array.isArray(data.sales) && data.sales.length > 0) {
      const localMap = new Map(sales.map(s => [String(s.id), s]));
      data.sales.forEach(s => {
        if (s && s.id && !localMap.has(String(s.id))) {
          localMap.set(String(s.id), s);
          changed = true;
        }
      });
      if (changed) {
        sales = Array.from(localMap.values()).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      }
    }

    if (changed) {
      save(true);
      if (typeof renderDash === 'function') renderDash();
      if (typeof renderSale === 'function') renderSale();
      if (typeof renderInv === 'function') renderInv(document.getElementById('invSearch')?.value || '');
    }
  } catch (_) {}
}

// ربط دالة checkout وتحديثات المخزون بالمزامنة الفورية
(function bindPharmacyCloudSync() {
  if (typeof window.checkout === 'function' && !window.checkout._cloudBound) {
    const _origCheckout = window.checkout;
    window.checkout = function() {
      const prevLen = Array.isArray(sales) ? sales.length : 0;
      const res = _origCheckout.apply(this, arguments);
      if (Array.isArray(sales) && sales.length > prevLen) {
        const latestInv = sales[0]; // لأن checkout تستخدم sales.unshift(inv)
        enqueueCloudOperation('sale_invoice', {
          invoice: latestInv,
          itemsSnapshot: items
        });
      }
      return res;
    };
    window.checkout._cloudBound = true;
  }

  // مزامنة تعديلات المخزون (إضافة دواء / تعديل دفعة / حذف / تصفية)
  ['addDrug', 'saveEditDrug', 'delItem', 'deleteBatchFromItem'].forEach(fnName => {
    if (typeof window[fnName] === 'function' && !window[fnName]._cloudBound) {
      const _origFn = window[fnName];
      window[fnName] = function() {
        const res = _origFn.apply(this, arguments);
        enqueueCloudOperation('inventory_update', {
          itemsSnapshot: items
        });
        return res;
      };
      window[fnName]._cloudBound = true;
    }
  });
})();

window.addEventListener('online', () => {
  flushCloudSyncQueue().then(pullCloudState);
});

window.addEventListener('load', () => {
  setTimeout(() => {
    flushCloudSyncQueue().then(pullCloudState);
  }, 1500);
});

function escHtml_(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CLOUD_SYNC_QUEUE_KEY = 'ph_cloud_sync_queue_v1';
const CLOUD_DEVICE_ID_KEY = 'ph_cloud_device_id_v1';

function getCloudDeviceId_() {
  let id = localStorage.getItem(CLOUD_DEVICE_ID_KEY);
  if (!id) {
    id = 'dev_' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(CLOUD_DEVICE_ID_KEY, id);
  }
  return id;
}

function getSyncQueue_() {
  const q = safeLoad(CLOUD_SYNC_QUEUE_KEY, []);
  return Array.isArray(q) ? q : [];
}

function setSyncQueue_(q) {
  try {
    localStorage.setItem(CLOUD_SYNC_QUEUE_KEY, JSON.stringify(q || []));
  } catch (_) {}
}

function enqueueCloudOperation(type, payload) {
  if (!type) return;
  const op = {
    opId: 'op_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    type: type,
    deviceId: getCloudDeviceId_(),
    createdAt: new Date().toISOString(),
    payload: payload || {}
  };
  const queue = getSyncQueue_();
  queue.push(op);
  setSyncQueue_(queue);
  flushCloudSyncQueue();
}

async function flushCloudSyncQueue() {
  const url = (settings && settings.gasUrl) ? settings.gasUrl : CLOUD_REPORT_URL;
  if (!url || !navigator.onLine) return;

  const queue = getSyncQueue_();
  if (!queue.length) return;

  const remaining = [];
  for (let i = 0; i < queue.length; i++) {
    const op = queue[i];
    try {
      await fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'sync_op',
          operation: op
        })
      });
    } catch (_) {
      remaining.push(op);
      remaining.push.apply(remaining, queue.slice(i + 1));
      break;
    }
  }
  setSyncQueue_(remaining);
}

async function pullCloudState() {
  const url = (settings && settings.gasUrl) ? settings.gasUrl : CLOUD_REPORT_URL;
  if (!url || !navigator.onLine) return;
  if (getSyncQueue_().length > 0) {
    await flushCloudSyncQueue();
    return;
  }

  try {
    const res = await fetch(url + '?action=pull&_t=' + Date.now());
    const data = await res.json();
    if (!data || !data.ok) return;

    let changed = false;

    if (Array.isArray(data.items) && data.items.length > 0) {
      items = data.items.map(normalizeBatches);
      window.items = items;
      changed = true;
    }

    if (Array.isArray(data.sales) && data.sales.length > 0) {
      const localMap = new Map(sales.map(s => [String(s.id), s]));
      data.sales.forEach(s => {
        if (s && s.id && !localMap.has(String(s.id))) {
          localMap.set(String(s.id), s);
          changed = true;
        }
      });
      if (changed) {
        sales = Array.from(localMap.values()).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      }
    }

    if (changed) {
      save(true);
      if (typeof renderDash === 'function') renderDash();
      if (typeof renderSale === 'function') renderSale();
      if (typeof renderInv === 'function') renderInv(document.getElementById('invSearch')?.value || '');
    }
  } catch (_) {}
}

(function bindPharmacyCloudSync() {
  if (typeof window.checkout === 'function' && !window.checkout._cloudBound) {
    const _origCheckout = window.checkout;
    window.checkout = function() {
      const prevLen = Array.isArray(sales) ? sales.length : 0;
      const res = _origCheckout.apply(this, arguments);
      if (Array.isArray(sales) && sales.length > prevLen) {
        const latestInv = sales[0];
        enqueueCloudOperation('sale_invoice', {
          invoice: latestInv,
          itemsSnapshot: items
        });
      }
      return res;
    };
    window.checkout._cloudBound = true;
  }

  ['addDrug', 'saveEditDrug', 'delItem', 'deleteBatchFromItem'].forEach(fnName => {
    if (typeof window[fnName] === 'function' && !window[fnName]._cloudBound) {
      const _origFn = window[fnName];
      window[fnName] = function() {
        const res = _origFn.apply(this, arguments);
        enqueueCloudOperation('inventory_update', {
          itemsSnapshot: items
        });
        return res;
      };
      window[fnName]._cloudBound = true;
    }
  });
})();

const PH_USERS_KEY = 'ph_users_v1';
const PH_SESSION_KEY = 'ph_active_user_v1';

const DEFAULT_PH_USERS = [
  { id: 'usr_admin_1', name: 'المدير', pin: '1234', role: 'admin', canAddStock: true, active: true }
];

let phUsers = safeLoad(PH_USERS_KEY, null);
if (!Array.isArray(phUsers) || !phUsers.length) {
  phUsers = JSON.parse(JSON.stringify(DEFAULT_PH_USERS));
}

let activeUser = safeLoad(PH_SESSION_KEY, null);

function savePhUsers(syncCloud = true) {
  try {
    localStorage.setItem(PH_USERS_KEY, JSON.stringify(phUsers));
  } catch (_) {}
  if (syncCloud) {
    const url = (settings && settings.gasUrl) ? settings.gasUrl : CLOUD_REPORT_URL;
    if (url && navigator.onLine) {
      fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'sync_users', users: phUsers })
      }).catch(() => {});
    }
  }
}

function setActiveSession(user) {
  activeUser = user ? {
    id: user.id,
    name: user.name,
    role: user.role === 'admin' ? 'admin' : 'cashier',
    canAddStock: user.role === 'admin' ? true : Boolean(user.canAddStock)
  } : null;
  try {
    if (activeUser) localStorage.setItem(PH_SESSION_KEY, JSON.stringify(activeUser));
    else localStorage.removeItem(PH_SESSION_KEY);
  } catch (_) {}
  applyRolePermissions();
  renderUserBadge();
}

function isAdminUser() {
  return activeUser && activeUser.role === 'admin';
}

function canUserAddStock() {
  if (!activeUser) return false;
  if (activeUser.role === 'admin') return true;
  return Boolean(activeUser.canAddStock);
}

function applyRolePermissions() {
  const admin = isAdminUser();
  const allowStockAdd = canUserAddStock();

  document.querySelectorAll('nav button[data-tab]').forEach(btn => {
    const tab = btn.getAttribute('data-tab');
    if (tab === 'rep' || tab === 'set') {
      btn.style.display = admin ? '' : 'none';
    } else if (tab === 'add') {
      btn.style.display = allowStockAdd ? '' : 'none';
    } else {
      btn.style.display = '';
    }
  });

  document.querySelectorAll('#invBody button.btn2, #invBody button.btnD').forEach(b => {
    b.style.display = admin ? '' : 'none';
  });

  const clearBtn = document.getElementById('runClearanceActionBtn');
  if (clearBtn) clearBtn.style.display = admin ? '' : 'none';

  const activeSec = Array.from(document.querySelectorAll('.page-section')).find(s => !s.classList.contains('hidden'));
  if (activeSec) {
    if ((activeSec.id === 'rep' || activeSec.id === 'set') && !admin) {
      show('sale', document.querySelector('nav button[data-tab="sale"]'));
    } else if (activeSec.id === 'add' && !allowStockAdd) {
      show('sale', document.querySelector('nav button[data-tab="sale"]'));
    }
  }
}

function renderUserBadge() {
  let badge = document.getElementById('phActiveUserBar');
  if (!badge) {
    badge = document.createElement('div');
    badge.id = 'phActiveUserBar';
    badge.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;background:#f8fafc;border:1px solid #cbd5e1;padding:8px 12px;border-radius:10px;margin:8px 0;font-size:13px;';
    const header = document.querySelector('header') || document.body.firstElementChild;
    if (header && header.parentNode) header.parentNode.insertBefore(badge, header.nextSibling);
  }
  if (!activeUser) {
    badge.innerHTML = '<span>غير مسجل دخول</span><button type="button" class="btn2" onclick="openPinLoginModal()">تسجيل الدخول</button>';
    return;
  }
  const roleText = activeUser.role === 'admin' ? 'مدير النظام' : 'كاشير';
  badge.innerHTML = `
    <div>
      👤 <b>${escHtml_(activeUser.name)}</b>
      <span class="cat" style="margin-right:6px;">${roleText}</span>
    </div>
    <div style="display:flex;gap:6px;">
      ${isAdminUser() ? '<button type="button" class="btn2" onclick="openUsersManagerModal()">إدارة الموظفين</button>' : ''}
      <button type="button" class="btnW" onclick="logoutPhUser()">تبديل / خروج</button>
    </div>
  `;
}

function openPinLoginModal() {
  const existing = document.getElementById('phPinLoginModal');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'phPinLoginModal';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.65);display:flex;align-items:center;justify-content:center;z-index:999999;padding:16px;';

  const activeList = phUsers.filter(u => u.active !== false);
  const optionsHtml = activeList.map(u => `<option value="${escHtml_(u.name)}">${escHtml_(u.name)} (${u.role === 'admin' ? 'مدير' : 'كاشير'})</option>`).join('');

  overlay.innerHTML = `
    <div style="background:#fff;border-radius:14px;max-width:360px;width:100%;padding:20px;box-shadow:0 16px 38px rgba(0,0,0,0.28);text-align:right;">
      <h3 style="margin:0 0 6px;color:#0f172a;">🔐 تسجيل الدخول — صيدليتي</h3>
      <p style="margin:0 0 14px;color:#475569;font-size:13px;">اختر الاسم وأدخل رمز PIN المكوّن من 4 أرقام</p>
      <label style="display:block;font-size:12px;font-weight:700;margin-bottom:4px;">الاسم</label>
      <select id="loginUserSelect" style="width:100%;padding:9px;border-radius:8px;border:1px solid #cbd5e1;margin-bottom:12px;font-size:14px;">
        ${optionsHtml}
      </select>
      <label style="display:block;font-size:12px;font-weight:700;margin-bottom:4px;">رمز PIN (4 أرقام)</label>
      <input id="loginPinInput" type="password" inputmode="numeric" maxlength="4" placeholder="••••" style="width:100%;padding:10px;border-radius:8px;border:1px solid #cbd5e1;margin-bottom:14px;font-size:18px;letter-spacing:8px;text-align:center;" />
      <button type="button" id="submitPinLoginBtn" style="width:100%;padding:10px;border-radius:8px;border:none;background:#0284c7;color:#fff;font-weight:700;font-size:15px;cursor:pointer;">دخول</button>
      <div style="margin-top:10px;font-size:11px;color:#64748b;text-align:center;">المدير الافتراضي: المدير — الرمز: 1234</div>
    </div>
  `;

  document.body.appendChild(overlay);
  const pinInput = document.getElementById('loginPinInput');
  setTimeout(() => pinInput && pinInput.focus(), 80);

  const doLogin = () => {
    const chosenName = document.getElementById('loginUserSelect').value;
    const pinVal = (pinInput.value || '').trim();
    const found = activeList.find(u => u.name === chosenName && String(u.pin) === pinVal);
    if (!found) {
      alert('الاسم أو رمز PIN غير صحيح');
      pinInput.value = '';
      pinInput.focus();
      return;
    }
    setActiveSession(found);
    overlay.remove();
    show('sale', document.querySelector('nav button[data-tab="sale"]'));
  };

  document.getElementById('submitPinLoginBtn').onclick = doLogin;
  pinInput.addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
}

function logoutPhUser() {
  setActiveSession(null);
  openPinLoginModal();
}

function openUsersManagerModal() {
  if (!isAdminUser()) return alert('هذه الشاشة متاحة للمدير فقط');
  const existing = document.getElementById('phUsersModal');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'phUsersModal';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;z-index:99999;padding:14px;';

  const rowsHtml = phUsers.map((u, idx) => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px;border-bottom:1px solid #e2e8f0;font-size:13px;">
      <div>
        <b>${escHtml_(u.name)}</b> <span class="cat">(${u.role === 'admin' ? 'مدير' : 'كاشير'})</span>
        <div style="font-size:11px;color:#475569;">PIN: ${escHtml_(u.pin)}</div>
        ${u.role !== 'admin' ? `
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:11px;margin-top:4px;cursor:pointer;">
            <input type="checkbox" ${u.canAddStock ? 'checked' : ''} onchange="toggleCashierStockPerm(${idx}, this.checked)" />
            <span>السماح بإضافة أدوية للمخزون</span>
          </label>
        ` : ''}
      </div>
      ${u.role !== 'admin' ? `<button type="button" class="btnD" onclick="deletePhUser(${idx})">حذف</button>` : ''}
    </div>
  `).join('');

  overlay.innerHTML = `
    <div style="background:#fff;border-radius:14px;max-width:440px;width:100%;max-height:85vh;display:flex;flex-direction:column;overflow:hidden;text-align:right;">
      <div style="padding:12px 16px;background:#0f172a;color:#fff;display:flex;justify-content:space-between;align-items:center;">
        <b>👥 إدارة المستخدمين والصلاحيات</b>
        <button type="button" onclick="document.getElementById('phUsersModal').remove()" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">✕</button>
      </div>
      <div style="padding:12px;overflow:auto;flex:1;">
        <div style="background:#f8fafc;padding:10px;border-radius:8px;margin-bottom:12px;">
          <div style="font-weight:700;font-size:13px;margin-bottom:6px;">إضافة مستخدم جديد</div>
          <input id="newUserName" type="text" placeholder="الاسم (مثال: أحمد)" style="width:100%;padding:7px;border-radius:6px;border:1px solid #cbd5e1;margin-bottom:6px;" />
          <input id="newUserPin" type="text" inputmode="numeric" maxlength="4" placeholder="رمز PIN من 4 أرقام" style="width:100%;padding:7px;border-radius:6px;border:1px solid #cbd5e1;margin-bottom:6px;" />
          <select id="newUserRole" style="width:100%;padding:7px;border-radius:6px;border:1px solid #cbd5e1;margin-bottom:8px;">
            <option value="cashier">كاشير</option>
            <option value="admin">مدير</option>
          </select>
          <button type="button" class="btn2" style="width:100%;" onclick="addPhUserFromModal()">+ إضافة المستخدم</button>
        </div>
        ${rowsHtml}
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
}

function addPhUserFromModal() {
  const name = (document.getElementById('newUserName')?.value || '').trim();
  const pin = (document.getElementById('newUserPin')?.value || '').trim();
  const role = document.getElementById('newUserRole')?.value || 'cashier';
  if (!name) return alert('أدخل اسم المستخدم');
  if (!/^\d{4}$/.test(pin)) return alert('رمز PIN يجب أن يتكون من 4 أرقام بالضبط');
  if (phUsers.some(u => u.active !== false && normKey(u.name) === normKey(name))) {
    return alert('هذا الاسم مسجل مسبقاً');
  }
  phUsers.push({
    id: 'usr_' + Date.now(),
    name,
    pin,
    role: role === 'admin' ? 'admin' : 'cashier',
    canAddStock: role === 'admin',
    active: true
  });
  savePhUsers(true);
  openUsersManagerModal();
}

function toggleCashierStockPerm(idx, checked) {
  if (!phUsers[idx]) return;
  phUsers[idx].canAddStock = Boolean(checked);
  savePhUsers(true);
  if (activeUser && activeUser.id === phUsers[idx].id) {
    setActiveSession(phUsers[idx]);
  }
}

function deletePhUser(idx) {
  if (!phUsers[idx] || phUsers[idx].role === 'admin') return;
  if (!confirm('حذف المستخدم (' + phUsers[idx].name + ') ؟')) return;
  phUsers.splice(idx, 1);
  savePhUsers(true);
  openUsersManagerModal();
}

(function bindAuthAndSalesCashier() {
  if (typeof window.checkout === 'function' && !window.checkout._authBound) {
    const _origCheckout = window.checkout;
    window.checkout = function() {
      if (!activeUser) {
        openPinLoginModal();
        return;
      }
      const prevLen = Array.isArray(sales) ? sales.length : 0;
      const res = _origCheckout.apply(this, arguments);
      if (Array.isArray(sales) && sales.length > prevLen && sales[0]) {
        sales[0].cashierName = activeUser.name;
        sales[0].cashierRole = activeUser.role;
        save(true);
        enqueueCloudOperation('sale_invoice', {
          invoice: sales[0],
          itemsSnapshot: items
        });
      }
      return res;
    };
    window.checkout._authBound = true;
  }

  if (typeof window.addDrug === 'function' && !window.addDrug._authBound) {
    const _origAddDrug = window.addDrug;
    window.addDrug = function() {
      if (!canUserAddStock()) {
        return alert('لا تملك صلاحية إضافة أدوية للمخزون');
      }
      return _origAddDrug.apply(this, arguments);
    };
    window.addDrug._authBound = true;
  }

  if (typeof window.pullCloudState === 'function' && !window.pullCloudState._usersBound) {
    const _origPull = window.pullCloudState;
    window.pullCloudState = async function() {
      const url = (settings && settings.gasUrl) ? settings.gasUrl : CLOUD_REPORT_URL;
      if (url && navigator.onLine && (!getSyncQueue_ || !getSyncQueue_().length)) {
        try {
          const r = await fetch(url + '?action=pull&_u=1&_t=' + Date.now());
          const d = await r.json();
          if (d && d.ok && Array.isArray(d.users) && d.users.length) {
            phUsers = d.users;
            savePhUsers(false);
          }
        } catch (_) {}
      }
      return _origPull.apply(this, arguments);
    };
    window.pullCloudState._usersBound = true;
  }
})();

window.addEventListener('DOMContentLoaded', () => {
  renderUserBadge();
  applyRolePermissions();
  if (!activeUser) {
    openPinLoginModal();
  }
});

window.addEventListener('online', () => {
  flushCloudSyncQueue().then(pullCloudState);
});

window.addEventListener('load', () => {
  setTimeout(() => {
    flushCloudSyncQueue().then(pullCloudState);
  }, 1500);
});
