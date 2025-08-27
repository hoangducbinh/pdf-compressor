
    const $ = (s, p=document) => p.querySelector(s);
    const $$ = (s, p=document) => Array.from(p.querySelectorAll(s));

    const dropzone = $('#dropzone');
    const fileInput = $('#fileInput');
    const compressBtn = $('#compressBtn');
    const downloadBtn = $('#downloadBtn');
    const progressEl = $('#progress');
    const statusEl = $('#status');
    const presetEl = $('#preset');
    const customOpts = $('#customOpts');
    const dpiRange = $('#dpi');
    const dpiVal = $('#dpiVal');
    const qualityRange = $('#quality');
    const qualityVal = $('#qualityVal');
    const grayscaleEl = $('#grayscale');
    const fastModeEl = $('#fastMode');

    let loadedFile = null; // File object
    let outBlobUrl = null; // URL.createObjectURL

    function humanBytes(b) {
    if (!Number.isFinite(b)) return '-';
    const u = ['B','KB','MB','GB']; let i = 0;
    while (b >= 1024 && i < u.length-1) { b/=1024; i++; }
    return `${b.toFixed(b<10&&i>0?2:1)} ${u[i]}`;
    }

    function setProgress(pct, label) {
    progressEl.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (label) statusEl.innerHTML = label;
    }

    // --- Uploader interactions ---
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
    e.preventDefault(); dropzone.classList.remove('dragover');
    const f = e.dataTransfer.files?.[0]; if (f) handleFile(f);
    });
    fileInput.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) handleFile(f); });

    function handleFile(f) {
    if (outBlobUrl) { URL.revokeObjectURL(outBlobUrl); outBlobUrl = null; }
    if (!f || f.type !== 'application/pdf') { alert('Vui lòng chọn file PDF (.pdf).'); return; }
    loadedFile = f;
    compressBtn.disabled = false;
    downloadBtn.style.display = 'none';
    setProgress(0, `<div>Đã chọn: <strong>${f.name}</strong> · ${humanBytes(f.size)}</div>`);
    }

    // --- Preset / custom controls ---
    function currentSettings() {
    const p = presetEl.value;
    if (p === 'light') return { dpi: 110, quality: 0.7 };
    if (p === 'balanced') return { dpi: 150, quality: 0.6 };
    if (p === 'strong') return { dpi: 96, quality: 0.5 };
    return { dpi: parseInt(dpiRange.value,10), quality: parseFloat(qualityRange.value) };
    }
    presetEl.addEventListener('change', () => {
    customOpts.style.display = presetEl.value === 'custom' ? 'block' : 'none';
    });
    dpiRange.addEventListener('input', () => { dpiVal.textContent = dpiRange.value; });
    qualityRange.addEventListener('input', () => { qualityVal.textContent = parseFloat(qualityRange.value).toFixed(2); });

    // --- Main compression flow ---
    compressBtn.addEventListener('click', async () => {
    if (!loadedFile) return;
    compressBtn.disabled = true; downloadBtn.style.display = 'none';
    const { dpi, quality } = currentSettings();

    try {
        const arrBuf = await loadedFile.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: arrBuf });
        const pdf = await loadingTask.promise;

        const total = pdf.numPages;
        setProgress(2, `Phân tích PDF… ${total} trang`);

        const { jsPDF } = window.jspdf;
        let doc = null;
        let processed = 0;

        // Helper: render and add page
        async function processPage(n) {
        const page = await pdf.getPage(n);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = dpi / 72; // PDF user space (pt) is 72 DPI
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        canvas.width = Math.max(2, Math.floor(viewport.width));
        canvas.height = Math.max(2, Math.floor(viewport.height));

        // Render page to canvas
        await page.render({ canvasContext: ctx, viewport, intent: 'print' }).promise;

        if (grayscaleEl.checked) {
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const d = img.data;
            for (let i = 0; i < d.length; i += 4) {
            const y = (d[i] * 0.2126) + (d[i+1] * 0.7152) + (d[i+2] * 0.0722);
            d[i] = d[i+1] = d[i+2] = y;
            }
            ctx.putImageData(img, 0, 0);
        }

        const jpegUrl = canvas.toDataURL('image/jpeg', quality);

        // Page size in points from page.view (unchanged by scale)
        const pageWpt = baseViewport.width; // equals page width in pt at scale=1
        const pageHpt = baseViewport.height;
        const orientation = pageWpt >= pageHpt ? 'landscape' : 'portrait';

        if (!doc) {
            doc = new jsPDF({ orientation, unit: 'pt', format: [pageWpt, pageHpt], putOnlyUsedFonts: true });
        } else {
            doc.addPage([pageWpt, pageHpt], orientation);
        }
        doc.addImage(jpegUrl, 'JPEG', 0, 0, pageWpt, pageHpt, undefined, 'FAST');

        processed++;
        const pct = Math.round((processed / total) * 100);
        setProgress(5 + pct * 0.9, `Đang nén… Trang ${n}/${total}`);

        // Memory: release
        if (fastModeEl.checked) {
            canvas.width = canvas.height = 0;
        }
        }

        // Sequential loop to avoid huge RAM usage on big PDFs
        for (let i = 1; i <= total; i++) {
        /* eslint-disable no-await-in-loop */
        await processPage(i);
        }

        // Output blob & link
        const outBlob = doc.output('blob');
        if (outBlobUrl) URL.revokeObjectURL(outBlobUrl);
        outBlobUrl = URL.createObjectURL(outBlob);

        const ratio = outBlob.size && loadedFile.size ? (outBlob.size / loadedFile.size) : NaN;
        const pctStr = Number.isFinite(ratio) ? `${(ratio * 100).toFixed(1)}%` : '-';
        setProgress(100, `<span class="nowrap">Xong! Kích thước: <strong>${humanBytes(outBlob.size)}</strong> (so với gốc ${humanBytes(loadedFile.size)} = <strong>${pctStr}</strong>)</span>`);

        downloadBtn.style.display = 'block';
        downloadBtn.onclick = () => {
        const a = document.createElement('a');
        a.href = outBlobUrl;
        const name = loadedFile.name.replace(/\.pdf$/i, '') + '.compressed.pdf';
        a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        };
    } catch (err) {
        console.error(err);
        const msg = (err && err.message) ? err.message : String(err);
        setProgress(0, `<span style="color: var(--danger)">Lỗi: ${msg.replace(/</g,'&lt;')}</span>`);
    } finally {
        compressBtn.disabled = !loadedFile;
    }
    });