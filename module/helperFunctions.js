export async function readUserExcel(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: "array" });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json(sheet);

        console.log(json);

        // Chuẩn hoá: bỏ khoảng trắng thừa, ép về chuỗi, viết hoa (tìm cột "ESS CODE" không phân biệt khoảng trắng/hoa thường)
        const normKey = (k) => String(k).replace(/\s+/g, " ").trim().toUpperCase();
        // Lưu thêm tên nhân viên (cột HỌ VÀ TÊN) để khớp dự phòng khi ESS trả tên thay vì mã
        const normName = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").replace(/\s+/g, " ").trim().toLowerCase();
        const nameKey = (r) => Object.keys(r).find((k) => /^H[ỌO] V[ÀA] T[ÊE]N$/i.test(String(k).replace(/\s+/g, " ").trim()));
        globalThis.__essNames = new Set(
          json.map((r) => { const k = nameKey(r); return k ? normName(r[k]) : ""; }).filter(Boolean)
        );
        // Bảng tra nhân viên: theo mã đầy đủ và theo phần số cuối -> {code, name, position}
        const posKey = (r) => Object.keys(r).find((k) => String(k).replace(/\s+/g, " ").trim().toUpperCase() === "VỊ TRÍ");
        const codeKey = (r) => Object.keys(r).find((k) => String(k).replace(/\s+/g, " ").trim().toUpperCase() === "ESS CODE");
        const nmKey = (r) => Object.keys(r).find((k) => /^H[ỌO] V[ÀA] T[ÊE]N$/i.test(String(k).replace(/\s+/g, " ").trim()));
        const staff = new Map();
        for (const r of json) {
          const ck = codeKey(r);
          if (!ck || !r[ck]) continue;
          const code = String(r[ck]).trim().toUpperCase();
          const info = { code, name: nmKey(r) ? String(r[nmKey(r)] ?? "").trim() : "", position: posKey(r) ? String(r[posKey(r)] ?? "").trim() : "" };
          if (!staff.has(code)) staff.set(code, info);
          const m = code.match(/(\d+)$/);
          if (m) { const n = "#" + parseInt(m[1], 10); if (!staff.has(n)) staff.set(n, info); }
        }
        globalThis.__essStaff = staff;
        const essCodes = json
          .map((row) => {
            const key = Object.keys(row).find((k) => normKey(k) === "ESS CODE");
            return key ? String(row[key]).trim().toUpperCase() : "";
          })
          .filter(Boolean);
        resolve(essCodes);
      } catch (error) {
        reject(
          new Error(
            "Failed to read Excel file. Please make sure it's a valid Excel file."
          )
        );
      }
    };
    reader.onerror = (error) => reject(new Error("Error reading file"));
    reader.readAsArrayBuffer(file);
  });
}

export async function readExportedExcel(fileBlob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: "array" });
      // Quét mọi sheet, lấy sheet có dữ liệu (ưu tiên sheet có cột CREATEDUSERCODE)
      let json = [];
      for (const name of workbook.SheetNames) {
        const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name]);
        if (rows.length && "CREATEDUSERCODE" in rows[0]) { json = rows; break; }
        if (rows.length > json.length) json = rows;
      }
      resolve(json); // Trả về danh sách ảnh từ file Excel API
    };
    reader.onerror = (error) => reject(error);
    reader.readAsArrayBuffer(fileBlob);
  });
}
export async function exportValidExcel(validData, fileName = "Valid Images.xlsx", dirHandle = null) {
  // Làm sạch tên file an toàn cho Windows NTFS (bỏ ký tự cấm, ký tự điều khiển, dấu chấm/space cuối)
  fileName = String(fileName || "valid_images")
    .replace(/[\x00-\x1f\\/:*?"<>|]+/g, "_")
    .trim()
    .replace(/[. ]+$/, "");
  if (!fileName) fileName = "valid_images";
  if (!/\.xlsx$/i.test(fileName)) fileName += ".xlsx";
  // Cột và định dạng giống file mẫu (sheet Valid Images)
  const columns = [
    ["TYPEOFPHOTO", 13], ["NAMEOFPHOTO", 42], ["CREATEDUSERCODE", 17], ["CREATEDUSERNAME", 34],
    ["USERROLECODE", 14], ["CREATEDTIME", 21], ["LASTUPDATEDTIME", 21], ["STORECODE", 19],
    ["STORENAME", 60], ["position", 12],
  ];
  const wb = new ExcelJS.Workbook();
  wb.title = fileName.replace(/\.xlsx$/i, "");
  const ws = wb.addWorksheet("Valid Images", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map(([key, width]) => ({ header: key, key, width }));
  validData.forEach((row) => ws.addRow(columns.map(([key]) => row[key] ?? "")));
  const header = ws.getRow(1);
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, name: "Calibri", size: 11 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

  // Nếu đã chọn thư mục lưu trực tiếp, ghi luôn file Excel vào chung thư mục đó (không bật Chrome Downloads)
  if (dirHandle && typeof dirHandle.getFileHandle === "function") {
    try {
      const fh = await dirHandle.getFileHandle(fileName, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (e) {
      console.warn("Không ghi được Excel vào thư mục đã chọn, chuyển sang tải thường:", e);
    }
  }

  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export function base64ToFile(base64, filename, mimeType) {
  let arr = base64.split(",");
  let mime = mimeType || arr[0].match(/:(.*?);/)[1];
  let bstr = atob(arr[1]);
  let n = bstr.length;
  let u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new File([u8arr], filename, { type: mime });
}

let __statusScrollScheduled = false;

export function updateStatusPanel(message, opts = {}) {
  if (opts && opts.progress) {
    const progressText = document.getElementById("status-progress-text");
    if (progressText) progressText.textContent = String(message);
    if (typeof opts.pct === "number") {
      const pct = Math.max(0, Math.min(100, Math.round(opts.pct)));
      const bar = document.getElementById("status-progress-bar");
      if (bar) bar.style.width = `${pct}%`;
      const badge = document.getElementById("status-pct-badge");
      if (badge) {
        badge.textContent = `${pct}%`;
        if (pct >= 100) badge.style.background = "#16a34a";
      }
      const restoreBtn = document.getElementById("restore-status");
      if (restoreBtn) restoreBtn.textContent = pct >= 100 ? "✅ 100%" : `📌 ${pct}%`;
    }
    if (typeof opts.metrics === "string") {
      const metricsEl = document.getElementById("status-metrics");
      if (metricsEl) metricsEl.textContent = opts.metrics;
    }
    return;
  }

  const statusDiv = document.getElementById("status-content");
  if (!statusDiv) return;

  // Dùng createElement + textContent thay vì innerHTML += để tránh re-parse toàn bộ DOM (nguyên nhân gây đơ tab) và chống XSS
  // Set màu chữ inline rõ ràng để không bị CSS global của trang ESS (p { color: #212529 }) ghi đè thành chữ tối
  const p = document.createElement("p");
  p.style.margin = "3px 0";
  p.style.color = "#e2e8f0";
  p.style.fontSize = "12px";
  p.style.lineHeight = "1.45";
  p.textContent = String(message);
  statusDiv.appendChild(p);

  // Giữ tối đa 120 dòng log trong DOM để tránh phình bộ nhớ
  while (statusDiv.childElementCount > 120) {
    statusDiv.firstElementChild.remove();
  }

  if (!__statusScrollScheduled) {
    __statusScrollScheduled = true;
    requestAnimationFrame(() => {
      __statusScrollScheduled = false;
      statusDiv.scrollTop = statusDiv.scrollHeight;
    });
  }
}
function formatDateTime(dateTimeStr) {
  if (!dateTimeStr) return null; // Nếu null hoặc undefined, trả về null
  const date = new Date(dateTimeStr);
  const formatted = `${String(date.getSeconds()).padStart(2, '0')}:` +
                    `${String(date.getMinutes()).padStart(2, '0')}:` +
                    `${String(date.getHours()).padStart(2, '0')} ` +
                    `${String(date.getDate()).padStart(2, '0')}/` +
                    `${String(date.getMonth() + 1).padStart(2, '0')}/` +
                    `${date.getFullYear()}`;
  return formatted;
}
