(function () {
  let scanTarget = 'sale';
  let mediaStream = null;
  let scanTimer = null;
  let zxingReader = null;

  function loadZXingLibrary() {
    return new Promise((resolve) => {
      if (window.ZXing && window.ZXing.BrowserMultiFormatReader) {
        return resolve(window.ZXing.BrowserMultiFormatReader);
      }
      if (!navigator.onLine) return resolve(null);
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js';
      script.async = true;
      script.onload = () =>
        resolve(
          window.ZXing && window.ZXing.BrowserMultiFormatReader
            ? window.ZXing.BrowserMultiFormatReader
            : null
        );
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }

  window.openScanner = async function (target) {
    scanTarget = target || 'sale';
    const manualInput = document.getElementById('manualScanInput');
    const badge = document.getElementById('scannerEngineBadge');
    const hint = document.getElementById('scanHint');
    const video = document.getElementById('camVideo');
    const modal = document.getElementById('scannerModal');

    if (manualInput) manualInput.value = '';
    if (modal) modal.classList.add('open');
    if (badge) badge.textContent = 'جاري تجهيز محرك القراءة...';
    if (hint) hint.textContent = 'وجّه الكاميرا نحو الباركود أو رقم الشركة على علبة الدواء...';

    try {
      const constraints = {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          focusMode: 'continuous'
        },
        audio: false
      };
      mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      if (video) {
        video.srcObject = mediaStream;
        await video.play().catch(() => {});
      }

      if ('BarcodeDetector' in window && video) {
        let formats = [
          'ean_13',
          'ean_8',
          'code_128',
          'code_39',
          'code_93',
          'upc_a',
          'upc_e',
          'qr_code',
          'data_matrix',
          'itf'
        ];
        if (typeof BarcodeDetector.getSupportedFormats === 'function') {
          try {
            const sup = await BarcodeDetector.getSupportedFormats();
            if (Array.isArray(sup) && sup.length) formats = sup;
          } catch (_) {}
        }
        if (badge) badge.textContent = 'المحرك النشط: BarcodeDetector';
        const detector = new BarcodeDetector({ formats });
        scanTimer = setInterval(async () => {
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            try {
              const codes = await detector.detect(video);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                window.applyScannedCode(codes[0].rawValue);
              }
            } catch (_) {}
          }
        }, 280);
        return;
      }

      const ZXReader = await loadZXingLibrary();
      if (ZXReader && video) {
        if (badge) badge.textContent = 'المحرك النشط: ZXing Multi-Format';
        zxingReader = new ZXReader();
        zxingReader
          .decodeFromVideoElement(video, (result) => {
            if (result && typeof result.getText === 'function') {
              window.applyScannedCode(result.getText());
            }
          })
          .catch(() => {});
        return;
      }

      if (badge) badge.textContent = 'معاينة الكاميرا والإدخال اليدوي';
      if (hint) hint.textContent = 'الكاميرا تعمل. أدخل الرقم الظاهر يدوياً في الحقل أدناه إذا لم يظهر تلقائياً.';
    } catch (_) {
      if (badge) badge.textContent = 'تعذر تشغيل الكاميرا مباشرة';
      if (hint) hint.textContent = 'تأكد من السماح للكاميرا وتشغيل الموقع عبر HTTPS، أو اكتب الرقم يدوياً.';
    }
  };

  window.closeScanner = function () {
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (zxingReader) {
      try {
        zxingReader.reset();
      } catch (_) {}
      zxingReader = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    const modal = document.getElementById('scannerModal');
    if (modal) modal.classList.remove('open');
  };

  window.applyScannedCode = function (rawCode) {
    const code = String(rawCode || '').trim();
    if (!code) return;
    window.closeScanner();

    const hitItem = typeof window.findItemMatch === 'function' ? window.findItemMatch(code) : null;
    const hitCat = typeof window.findCatalogMatch === 'function' ? window.findCatalogMatch(code) : null;

    if (scanTarget === 'sale') {
      const searchEl = document.getElementById('search');
      if (searchEl) searchEl.value = code;
      if (typeof window.renderSale === 'function') window.renderSale();
      const idx = hitItem && Array.isArray(window.items) ? window.items.indexOf(hitItem) : -1;
      if (idx >= 0 && Number(window.items[idx].q) > 0 && typeof window.addSaleItem === 'function') {
        window.addSaleItem(idx, 'box', 1);
      } else if (!hitItem && hitCat && typeof window.openUnmetModal === 'function') {
        window.openUnmetModal(hitCat.name, hitCat.serial);
      }
    } else if (scanTarget === 'add') {
      const serEl = document.getElementById('nSerial');
      const nameEl = document.getElementById('nName');
      const sellEl = document.getElementById('nSell');
      if (serEl) serEl.value = code;
      if (hitItem && nameEl && !nameEl.value) {
        nameEl.value = hitItem.n;
        if (sellEl && !sellEl.value) sellEl.value = hitItem.s;
      } else if (hitCat && nameEl && !nameEl.value) {
        nameEl.value = hitCat.name;
      }
    } else if (scanTarget === 'unmet') {
      const uSerEl = document.getElementById('uSerial');
      const uNameEl = document.getElementById('uDrugName');
      if (uSerEl) uSerEl.value = code;
      if (hitItem && uNameEl && !uNameEl.value) {
        uNameEl.value = hitItem.n;
      } else if (hitCat && uNameEl && !uNameEl.value) {
        uNameEl.value = hitCat.name;
      }
    }
  };
})();
  };
})();me')
