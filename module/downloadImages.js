// ===== Tải thẳng xuống ổ đĩa bằng chrome.downloads (tối ưu cho 2-3 GB, hỗ trợ Resume + Retry Pass + Xác thực đủ ảnh) =====
const validYmd = (y, m, d) => +m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 && +y >= 2000 && +y <= 2100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHECKPOINT_PREFIX = "__ess_dl_done_v1_";
const CHECKPOINT_TTL_DAYS = 7;

// Định dạng dung lượng dễ đọc (MB / GB)
function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

// Định dạng thời gian còn lại (ETA) dễ đọc
function fmtEta(seconds) {
  if (!isFinite(seconds) || seconds < 0) return "--";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return `${m}p ${String(remS).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}g ${String(remM).padStart(2, "0")}p`;
}

const SPEED_PROFILES = {
  light: { concurrency: 2, paceMs: 120, label: "Nhẹ máy (2 luồng)" },
  balanced: { concurrency: 4, paceMs: 45, label: "Cân bằng (4 luồng)" },
  fast: { concurrency: 6, paceMs: 10, label: "Tối đa (6 luồng)" },
};

// Đọc lại access_token mới nhất từ sessionStorage (tránh lỗi hết token khi tải 2-3 GB kéo dài 30+ phút)
function getFreshToken(fallbackToken) {
  try {
    const raw = sessionStorage.getItem("web_authnResult");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.access_token) return parsed.access_token;
    }
  } catch (e) { /* giữ token cũ */ }
  return fallbackToken;
}

// Làm sạch tên file an toàn tuyệt đối cho cả Windows (NTFS, MAX_PATH 260 ký tự, tên cấm CON/NUL...) và Linux
const WIN_RESERVED_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
export function sanitizeWinFilename(rawName, maxLen = 120) {
  let s = String(rawName || "image")
    .replace(/[\x00-\x1f<>:"\\|?*\/]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, ""); // Windows cấm dấu chấm hoặc khoảng trắng ở cuối tên file
  if (!s) s = "image";
  if (WIN_RESERVED_RE.test(s)) s = "_" + s;
  if (s.length > maxLen) {
    // Giữ lại phần đầu + hash ngắn từ tên gốc để tránh trùng tên khi cắt ngắn cho Windows MAX_PATH
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    const suffix = "_" + h.toString(36);
    s = s.slice(0, maxLen - suffix.length).replace(/[. ]+$/, "") + suffix;
  }
  return s;
}

// Kiểm tra trạng thái Pause / Cancel từ nút điều khiển trên status panel
async function waitIfPaused() {
  const ctrl = globalThis.__essControl;
  while (ctrl && ctrl.paused && !ctrl.cancelled) {
    await sleep(250);
  }
  return !!(ctrl && ctrl.cancelled);
}

// Lấy ngày từ ImageUri: library\image\<ngày>/checkin/... (hỗ trợ yyyyMMdd, yyyy-MM-dd, ddMMyyyy, dd-MM-yyyy)
function dayOfUri(uriMap, name) {
  const segs = String(uriMap[name] || "").split(/[\\/]+/);
  for (const sg of segs) {
    let m = sg.match(/^(\d{4})[-_.]?(\d{2})[-_.]?(\d{2})$/);
    if (m && validYmd(m[1], m[2], m[3])) return `${m[1]}-${m[2]}-${m[3]}`;
    m = sg.match(/^(\d{2})[-_.]?(\d{2})[-_.]?(\d{4})$/);
    if (m && validYmd(m[3], m[2], m[1])) return `${m[3]}-${m[2]}-${m[1]}`;
  }
  return "KhongRoNgay";
}

// ===== Checkpoint / Resume theo ngày trong localStorage =====
function cleanupOldCheckpoints() {
  try {
    const now = Date.now();
    const maxAge = CHECKPOINT_TTL_DAYS * 86400 * 1000;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(CHECKPOINT_PREFIX)) continue;
      try {
        const obj = JSON.parse(localStorage.getItem(k) || "{}");
        if (!obj.ts || now - obj.ts > maxAge) localStorage.removeItem(k);
      } catch (e) {
        localStorage.removeItem(k);
      }
    }
  } catch (e) { /* ignore quota/storage errors */ }
}

function loadDoneSet(days) {
  const doneSet = new Set();
  try {
    for (const day of days) {
      const raw = localStorage.getItem(CHECKPOINT_PREFIX + day);
      if (!raw) continue;
      const obj = JSON.parse(raw);
      if (Array.isArray(obj.names)) {
        for (const n of obj.names) doneSet.add(n);
      }
    }
  } catch (e) { /* ignore */ }
  return doneSet;
}

function createCheckpointWriter() {
  const perDay = new Map(); // day -> Set(names)
  const dirtyDays = new Set();
  let pendingCount = 0;
  let lastFlushTs = Date.now();

  const ensureDay = (day) => {
    if (!perDay.has(day)) {
      const set = new Set();
      try {
        const raw = localStorage.getItem(CHECKPOINT_PREFIX + day);
        if (raw) {
          const obj = JSON.parse(raw);
          if (Array.isArray(obj.names)) obj.names.forEach((n) => set.add(n));
        }
      } catch (e) { /* ignore */ }
      perDay.set(day, set);
    }
    return perDay.get(day);
  };

  const flush = () => {
    if (dirtyDays.size === 0) return;
    for (const day of dirtyDays) {
      try {
        const names = Array.from(perDay.get(day) || []);
        localStorage.setItem(
          CHECKPOINT_PREFIX + day,
          JSON.stringify({ ts: Date.now(), names })
        );
      } catch (e) {
        cleanupOldCheckpoints();
      }
    }
    dirtyDays.clear();
    pendingCount = 0;
    lastFlushTs = Date.now();
  };

  return {
    mark(day, name) {
      ensureDay(day).add(name);
      dirtyDays.add(day);
      pendingCount++;
      // Flush theo lô lớn (100 ảnh hoặc 5 giây) để tránh localStorage.setItem đồng bộ gây khựng main thread
      if (pendingCount >= 100 || Date.now() - lastFlushTs >= 5000) flush();
    },
    flush,
  };
}

// Gửi message cho background; trả về undefined nếu background không phản hồi
function sendBg(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) resolve(undefined);
        else resolve(res);
      });
    } catch (e) {
      resolve(undefined);
    }
  });
}

// Lưu file báo cáo danh sách ảnh lỗi (.txt) về máy để đối chiếu đủ 100%
function downloadTextReport(fileName, content) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

async function isImageBlob(blob) {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const hex = Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  return (
    hex.startsWith("ffd8ff") || hex.startsWith("89504e47") ||
    hex.startsWith("47494638") || (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250")
  );
}

// Lưu ảnh vào Downloads/ESS_Images/<ngày>/<tên ảnh>.
// Tối ưu cho 2-3 GB: Checkpoint/Resume, xác thực file >128B & đúng MIME, Multi-pass Retry + Exponential Backoff.
async function downloadToDisk(imageList, initialToken, baseURL, updateStatusPanel, uriMap, speedMode = "balanced") {
  const profile = SPEED_PROFILES[speedMode] || SPEED_PROFILES.balanced;
  updateStatusPanel(`⚡ Chế độ tải: ${profile.label}`);
  const filesBase = baseURL.replace(/AlbumMngt\/?$/, "Files/");
  let token = getFreshToken(initialToken);
  let totalBytes = 0;
  let ok = 0;
  let skipped = 0;
  let learned = null; // dạng URL đã chạy được: { vi, withAuth }
  const failReasons = new Map(); // name -> last error

  cleanupOldCheckpoints();
  const days = Array.from(new Set(imageList.map((n) => dayOfUri(uriMap, n))));
  const alreadyDone = loadDoneSet(days);
  const checkpoint = createCheckpointWriter();

  const toDownload = [];
  for (const name of imageList) {
    if (alreadyDone.has(name)) {
      skipped++;
    } else {
      toDownload.push(name);
    }
  }

  if (skipped > 0) {
    updateStatusPanel(`⏭️ Bỏ qua ${skipped}/${imageList.length} ảnh đã tải thành công trước đó (còn ${toDownload.length} ảnh).`);
  }
  if (toDownload.length === 0) {
    return { ok: 0, skipped, leftover: [], failReasons, totalBytes: 0, cancelled: false };
  }

  const variantsOf = (name) => {
    const rel = uriMap[name];
    if (!rel) return [];
    const raw = String(rel).replace(/^[\\/]+/, "");
    const parts = raw.split(/[\\/]+/);
    const mixed = parts.slice(0, 3).join("\\") + "/" + parts.slice(3).join("/");
    return [mixed, raw, parts.join("/")];
  };
  const urlFor = (v) => `${filesBase}GetImageNoPrefix?img=${encodeURIComponent(v)}`;
  const extOf = (name) => {
    const raw = String(uriMap[name] || "");
    return (raw.match(/\.(png|jpe?g|gif|webp)$/i) || [".png"])[0].toLowerCase();
  };

  // Thử tải bằng fetch để biết dạng URL nào chạy được (chạy 1 lần đầu hoặc khi chuyển sang Retry Pass)
  const probe = async (name) => {
    token = getFreshToken(token);
    const vs = variantsOf(name);
    for (let vi = 0; vi < vs.length; vi++) {
      if (vs.indexOf(vs[vi]) !== vi) continue;
      for (const withAuth of [false, true]) {
        try {
          const r = await fetch(urlFor(vs[vi]), withAuth ? { headers: { Authorization: `Bearer ${token}` } } : {});
          if (!r.ok) continue;
          if (await isImageBlob(await r.blob())) return { vi, withAuth };
        } catch (e) { /* thử tiếp */ }
      }
    }
    return null;
  };

  const saveOnce = async (name, p) => {
    const v = variantsOf(name)[p.vi];
    if (!v) return { ok: false, error: "NO_URI" };
    const safe = sanitizeWinFilename(name, 120);
    const day = sanitizeWinFilename(dayOfUri(uriMap, name), 32);
    const res = await sendBg({
      type: "ESS_DOWNLOAD",
      url: urlFor(v),
      filename: `ESS_Images/${day}/${safe}${extOf(name)}`,
      headers: p.withAuth ? [{ name: "Authorization", value: `Bearer ${token}` }] : [],
    });
    if (!res) return { ok: false, error: "BG_NO_RESPONSE" };
    return res;
  };

  // Pre-probe 1 lần duy nhất trên tối đa 3 ảnh đầu
  for (let i = 0; i < Math.min(3, toDownload.length) && !learned; i++) {
    if (await waitIfPaused()) return { ok: 0, skipped, leftover: toDownload.slice(), failReasons, totalBytes: 0, cancelled: true };
    learned = await probe(toDownload[i]);
  }
  if (!learned) {
    return { ok: 0, skipped, leftover: toDownload.slice(), failReasons, totalBytes: 0, cancelled: false };
  }

  // Hàm chạy 1 lượt tải với số luồng & backoff tùy chỉnh
  const runPass = async (items, { label, concurrency, paceMs, backoffs }) => {
    const failedPass = [];
    let passDone = 0;
    let passOk = 0;
    let consecutiveFails = 0;
    let nextIdx = 0;
    let lastReport = 0;
    const passStartTs = Date.now();

    const worker = async () => {
      while (true) {
        if (await waitIfPaused()) return;
        const idx = nextIdx++;
        if (idx >= items.length) return;
        const name = items[idx];

        let res = await saveOnce(name, learned);
        // Retry với Exponential Backoff nếu lỗi tạm thời
        for (let attempt = 0; !res.ok && attempt < backoffs.length; attempt++) {
          await sleep(backoffs[attempt]);
          if (await waitIfPaused()) return;
          if (consecutiveFails >= 4) token = getFreshToken(token);
          res = await saveOnce(name, learned);
        }

        // Nếu có >= 5 lỗi liên tiếp: làm mới token & re-probe 1 lần
        if (!res.ok && consecutiveFails >= 5) {
          const p = await probe(name);
          if (p) {
            learned = p;
            res = await saveOnce(name, p);
          }
        }

        if (res.ok) {
          ok++;
          passOk++;
          totalBytes += res.fileSize || 0;
          consecutiveFails = 0;
          failReasons.delete(name);
          checkpoint.mark(dayOfUri(uriMap, name), name);
        } else {
          consecutiveFails++;
          failReasons.set(name, res.error || "UNKNOWN");
          failedPass.push(name);
        }

        passDone++;
        const now = Date.now();
        if (passDone === items.length || now - lastReport >= 400) {
          lastReport = now;
          const totalCompleted = skipped + ok;
          const pct = Math.round((totalCompleted / imageList.length) * 100);
          const elapsedSec = Math.max(0.5, (now - passStartTs) / 1000);
          const rate = passDone / elapsedSec;
          const remainSec = rate > 0 ? (items.length - passDone) / rate : -1;
          updateStatusPanel(
            `💾 [${label}] ${totalCompleted}/${imageList.length} ảnh (${pct}%) — Lỗi: ${failedPass.length}`,
            {
              progress: true,
              pct,
              metrics: `Dung lượng: ${fmtBytes(totalBytes)} | Tốc độ: ${rate.toFixed(1)} ảnh/s | Còn lại: ~${fmtEta(remainSec)}`,
            }
          );
        }

        if (paceMs > 0) await sleep(paceMs);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
    checkpoint.flush();
    return failedPass;
  };

  // Pass 1: chạy theo chế độ tốc độ người dùng chọn
  let leftover = await runPass(toDownload, {
    label: "Lượt 1",
    concurrency: profile.concurrency,
    paceMs: profile.paceMs,
    backoffs: [800, 2500],
  });

  // Pass 2 (Retry Pass): vét lại các ảnh bị rớt do mạng/server nghẽn tạm thời
  const cancelledAfterPass1 = !!(globalThis.__essControl && globalThis.__essControl.cancelled);
  if (!cancelledAfterPass1 && leftover.length > 0) {
    updateStatusPanel(`🔄 Vét lại ${leftover.length} ảnh lỗi (Lượt 2 - chế độ chậm chắc chắn)...`);
    await sleep(3000);
    token = getFreshToken(token);
    const reprobed = await probe(leftover[0]);
    if (reprobed) learned = reprobed;

    leftover = await runPass(leftover, {
      label: "Lượt 2 - Vét lỗi",
      concurrency: 2,
      paceMs: 120,
      backoffs: [1500, 4000],
    });
  }

  checkpoint.flush();
  const cancelled = !!(globalThis.__essControl && globalThis.__essControl.cancelled);
  return { ok, skipped, leftover, failReasons, totalBytes, cancelled };
}

// Hỏi người dùng chọn thư mục lưu trực tiếp bằng File System Access API (không đi qua Chrome Downloads -> 0 lag Chrome)
export function askSaveDirectory(updateStatusPanel) {
  if (typeof window === "undefined" || typeof window.showDirectoryPicker !== "function") {
    return Promise.resolve(null);
  }
  const bar = typeof document !== "undefined" ? document.getElementById("status-action-bar") : null;
  if (!bar) return Promise.resolve(null);

  return new Promise((resolve) => {
    bar.innerHTML = "";
    bar.style.display = "flex";

    const hint = document.createElement("div");
    hint.textContent = "Chọn 1 thư mục con (vd D:\\ESS_Images, tránh gốc ổ C:\\ D:\\) để lưu thẳng không cần copy:";
    hint.style.fontSize = "11.5px";
    hint.style.color = "#dbeafe";
    hint.style.lineHeight = "1.35";

    const pickBtn = document.createElement("button");
    pickBtn.textContent = "📁 Chọn thư mục lưu ảnh (Khuyên dùng)";
    Object.assign(pickBtn.style, {
      padding: "8px 10px",
      border: "none",
      borderRadius: "7px",
      background: "linear-gradient(135deg,#2563eb,#3b82f6)",
      color: "#fff",
      fontWeight: "600",
      fontSize: "12px",
      cursor: "pointer",
    });

    const fallbackBtn = document.createElement("button");
    fallbackBtn.textContent = "⬇️ Dùng Chrome Downloads (tự động vào Downloads/ESS_Images)";
    Object.assign(fallbackBtn.style, {
      padding: "6px 10px",
      border: "1px solid rgba(148,163,184,0.35)",
      borderRadius: "7px",
      background: "rgba(30,41,59,0.85)",
      color: "#cbd5e1",
      fontSize: "11.5px",
      cursor: "pointer",
    });

    const cleanup = () => {
      bar.style.display = "none";
      bar.innerHTML = "";
    };

    pickBtn.addEventListener("click", async () => {
      try {
        const handle = await window.showDirectoryPicker({ id: "ess-images", mode: "readwrite" });
        cleanup();
        resolve(handle);
      } catch (err) {
        if (err && err.name === "AbortError") {
          updateStatusPanel("ℹ️ Đã hủy chọn thư mục — bấm lại để chọn hoặc chọn Dùng Chrome Downloads.");
        } else {
          console.warn("showDirectoryPicker lỗi:", err);
          cleanup();
          resolve(null);
        }
      }
    });

    fallbackBtn.addEventListener("click", () => {
      cleanup();
      resolve(null);
    });

    bar.appendChild(hint);
    bar.appendChild(pickBtn);
    bar.appendChild(fallbackBtn);
    updateStatusPanel("📁 Vui lòng bấm 'Chọn thư mục lưu ảnh' trên bảng tiến độ để bắt đầu tải...", { progress: true });
  });
}

// Ghi trực tiếp từng ảnh vào thư mục người dùng chọn bằng File System Access API:
// - 0 đụng tới Chrome Downloads (không nháy icon/bong bóng, không khựng Chrome)
// - Resume thật 100% theo file đã có sẵn trên đĩa (>128 bytes)
// - Xác thực magic bytes ảnh thật trước khi ghi đĩa
export async function downloadToDirectory(
  dirHandle,
  imageList,
  initialToken,
  baseURL,
  updateStatusPanel,
  uriMap,
  speedMode = "balanced"
) {
  const profile = SPEED_PROFILES[speedMode] || SPEED_PROFILES.balanced;
  updateStatusPanel(`📁 Lưu thẳng vào thư mục "${dirHandle.name || "đã chọn"}" | Chế độ: ${profile.label}`);

  const filesBase = baseURL.replace(/AlbumMngt\/?$/, "Files/");
  let token = getFreshToken(initialToken);
  let totalBytes = 0;
  let ok = 0;
  let skipped = 0;
  let learned = null;
  const failReasons = new Map();
  const dayDirCache = new Map(); // day -> FileSystemDirectoryHandle

  const getDayDir = async (day) => {
    if (!dayDirCache.has(day)) {
      const sub = await dirHandle.getDirectoryHandle(day, { create: true });
      dayDirCache.set(day, sub);
    }
    return dayDirCache.get(day);
  };

  const variantsOf = (name) => {
    const rel = uriMap[name];
    if (!rel) return [];
    const raw = String(rel).replace(/^[\\/]+/, "");
    const parts = raw.split(/[\\/]+/);
    const mixed = parts.slice(0, 3).join("\\") + "/" + parts.slice(3).join("/");
    return [mixed, raw, parts.join("/")];
  };
  const urlFor = (v) => `${filesBase}GetImageNoPrefix?img=${encodeURIComponent(v)}`;
  const extOf = (name) => {
    const raw = String(uriMap[name] || "");
    return (raw.match(/\.(png|jpe?g|gif|webp)$/i) || [".png"])[0].toLowerCase();
  };

  const probe = async (name) => {
    token = getFreshToken(token);
    const vs = variantsOf(name);
    for (let vi = 0; vi < vs.length; vi++) {
      if (vs.indexOf(vs[vi]) !== vi) continue;
      for (const withAuth of [false, true]) {
        try {
          const r = await fetch(urlFor(vs[vi]), withAuth ? { headers: { Authorization: `Bearer ${token}` } } : {});
          if (!r.ok) continue;
          const b = await r.blob();
          if (b.size >= 128 && (await isImageBlob(b))) return { vi, withAuth };
        } catch (e) { /* thử tiếp */ }
      }
    }
    return null;
  };

  const existsValidOnDisk = async (dayDir, fileName) => {
    try {
      const fh = await dayDir.getFileHandle(fileName);
      const f = await fh.getFile();
      return f && f.size >= 128;
    } catch (e) {
      return false;
    }
  };

  const saveOnce = async (name, p) => {
    const v = variantsOf(name)[p.vi];
    if (!v) return { ok: false, error: "NO_URI" };
    const day = sanitizeWinFilename(dayOfUri(uriMap, name), 32);
    const fileName = `${sanitizeWinFilename(name, 120)}${extOf(name)}`;
    try {
      const dayDir = await getDayDir(day);
      if (await existsValidOnDisk(dayDir, fileName)) {
        return { ok: true, skipped: true, fileSize: 0 };
      }
      const r = await fetch(urlFor(v), p.withAuth ? { headers: { Authorization: `Bearer ${token}` } } : {});
      if (!r.ok) return { ok: false, error: `HTTP_${r.status}` };
      const blob = await r.blob();
      if (blob.size < 128 || !(await isImageBlob(blob))) {
        return { ok: false, error: `INVALID_IMAGE_${blob.size}B` };
      }
      const fh = await dayDir.getFileHandle(fileName, { create: true });
      const writable = await fh.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (writeErr) {
        try { await writable.abort(); } catch (e) { /* ignore */ }
        throw writeErr;
      }
      return { ok: true, skipped: false, fileSize: blob.size };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : "FS_ERROR" };
    }
  };

  // Pre-probe 1 lần duy nhất trên tối đa 3 ảnh đầu
  for (let i = 0; i < Math.min(3, imageList.length) && !learned; i++) {
    if (await waitIfPaused()) return { ok: 0, skipped: 0, leftover: imageList.slice(), failReasons, totalBytes: 0, cancelled: true };
    learned = await probe(imageList[i]);
  }
  if (!learned) {
    return { ok: 0, skipped: 0, leftover: imageList.slice(), failReasons, totalBytes: 0, cancelled: false };
  }

  const runPass = async (items, { label, concurrency, paceMs, backoffs }) => {
    const failedPass = [];
    let passDone = 0;
    let consecutiveFails = 0;
    let nextIdx = 0;
    let lastReport = 0;
    const passStartTs = Date.now();

    const worker = async () => {
      while (true) {
        if (await waitIfPaused()) return;
        const idx = nextIdx++;
        if (idx >= items.length) return;
        const name = items[idx];

        let res = await saveOnce(name, learned);
        for (let attempt = 0; !res.ok && attempt < backoffs.length; attempt++) {
          await sleep(backoffs[attempt]);
          if (await waitIfPaused()) return;
          if (consecutiveFails >= 4) token = getFreshToken(token);
          res = await saveOnce(name, learned);
        }

        if (!res.ok && consecutiveFails >= 5) {
          const p = await probe(name);
          if (p) {
            learned = p;
            res = await saveOnce(name, p);
          }
        }

        if (res.ok) {
          if (res.skipped) skipped++;
          else {
            ok++;
            totalBytes += res.fileSize || 0;
          }
          consecutiveFails = 0;
          failReasons.delete(name);
        } else {
          consecutiveFails++;
          failReasons.set(name, res.error || "UNKNOWN");
          failedPass.push(name);
        }

        passDone++;
        const now = Date.now();
        if (passDone === items.length || now - lastReport >= 400) {
          lastReport = now;
          const totalCompleted = skipped + ok;
          const pct = Math.round((totalCompleted / imageList.length) * 100);
          const elapsedSec = Math.max(0.5, (now - passStartTs) / 1000);
          const rate = passDone / elapsedSec;
          const remainSec = rate > 0 ? (items.length - passDone) / rate : -1;
          updateStatusPanel(
            `📁 [${label}] ${totalCompleted}/${imageList.length} ảnh (${pct}%) — Lỗi: ${failedPass.length}`,
            {
              progress: true,
              pct,
              metrics: `Dung lượng: ${fmtBytes(totalBytes)} | Tốc độ: ${rate.toFixed(1)} ảnh/s | Còn lại: ~${fmtEta(remainSec)}`,
            }
          );
        }

        if (paceMs > 0) await sleep(paceMs);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
    return failedPass;
  };

  let leftover = await runPass(imageList, {
    label: "Lượt 1",
    concurrency: profile.concurrency,
    paceMs: profile.paceMs,
    backoffs: [800, 2500],
  });

  const cancelledAfterPass1 = !!(globalThis.__essControl && globalThis.__essControl.cancelled);
  if (!cancelledAfterPass1 && leftover.length > 0) {
    updateStatusPanel(`🔄 Vét lại ${leftover.length} ảnh lỗi (Lượt 2 - chế độ chậm chắc chắn)...`);
    await sleep(3000);
    token = getFreshToken(token);
    const reprobed = await probe(leftover[0]);
    if (reprobed) learned = reprobed;

    leftover = await runPass(leftover, {
      label: "Lượt 2 - Vét lỗi",
      concurrency: 2,
      paceMs: 120,
      backoffs: [1500, 4000],
    });
  }

  // Nếu còn ảnh lỗi, ghi thẳng file báo cáo vào ngay thư mục đã chọn
  const cancelled = !!(globalThis.__essControl && globalThis.__essControl.cancelled);
  if (!cancelled && leftover.length > 0) {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const reportName = `Failed_Images_${stamp}.txt`;
      const fh = await dirHandle.getFileHandle(reportName, { create: true });
      const w = await fh.createWritable();
      await w.write(
        [
          `Tổng ảnh cần tải: ${imageList.length}`,
          `Thành công: ${ok + skipped} (mới: ${ok}, đã có sẵn: ${skipped})`,
          `Lỗi: ${leftover.length}`,
          "",
          "--- Danh sách ảnh lỗi ---",
          ...leftover.map((n) => `${n}\t${failReasons.get(n) || "FAILED"}\t${uriMap[n] || ""}`),
        ].join("\n")
      );
      await w.close();
      updateStatusPanel(`⚠️ Đã lưu danh sách ${leftover.length} ảnh lỗi vào ${reportName}`);
    } catch (e) { /* fallback report ở ngoài */ }
  }

  return { ok, skipped, leftover, failReasons, totalBytes, cancelled };
}

export async function downloadImages(
  imageList,
  token,
  baseURL,
  updateStatusPanel,
  uriMap = {},
  imageType = "",
  speedMode = "balanced",
  preselectedDirHandle = undefined
) {
  // Khử trùng tên ảnh để không tải lặp
  imageList = Array.from(new Set(imageList.filter(Boolean)));
  const totalRequested = imageList.length;
  if (totalRequested === 0) {
    updateStatusPanel("❌ Không có ảnh nào để tải.");
    return;
  }

  const chunkSize = 48;

  // Ưu tiên 1 (Khuyên dùng): Ghi thẳng vào thư mục người dùng chọn (File System Access API -> 0 lag Chrome)
  let diskOk = 0;
  let diskSkipped = 0;
  let diskBytes = 0;
  let skipDirect = false;
  let diskFailReasons = new Map();

  const dirHandle =
    preselectedDirHandle !== undefined
      ? preselectedDirHandle
      : await askSaveDirectory(updateStatusPanel);
  if (dirHandle) {
    const res = await downloadToDirectory(dirHandle, imageList, token, baseURL, updateStatusPanel, uriMap, speedMode);
    diskOk = res.ok;
    diskSkipped = res.skipped;
    diskBytes = res.totalBytes;
    diskFailReasons = res.failReasons || new Map();

    if (res.cancelled) {
      updateStatusPanel(
        `🛑 Đã dừng theo yêu cầu (đã có ${diskOk + diskSkipped}/${totalRequested} ảnh trong thư mục "${dirHandle.name}", ${fmtBytes(diskBytes)}). Chạy lại và chọn lại thư mục này sẽ tự bỏ qua ảnh đã tải.`
      );
      return;
    }

    imageList = res.leftover;
    skipDirect = true;

    if (imageList.length === 0) {
      updateStatusPanel(
        `✅ ĐỦ 100%: ${diskOk + diskSkipped}/${totalRequested} ảnh (mới: ${diskOk}, có sẵn: ${diskSkipped}, ${fmtBytes(diskBytes)})`,
        { progress: true, pct: 100 }
      );
      updateStatusPanel(`✅ Hoàn tất ĐỦ 100%: ${diskOk + diskSkipped}/${totalRequested} ảnh đã lưu vào thư mục "${dirHandle.name}"!`);
      return;
    }

    if (imageList.length > 500) {
      updateStatusPanel(
        `⚠️ Còn ${imageList.length}/${totalRequested} ảnh chưa tải được. Kiểm tra mạng/đăng nhập ESS rồi chạy lại — chọn lại đúng thư mục "${dirHandle.name}" để tự tải tiếp phần thiếu.`
      );
      return;
    }
    updateStatusPanel(`🔄 Còn ${imageList.length} ảnh lỗi, thử cách dự phòng (ZIP theo ngày)...`);
  }

  // Ưu tiên 2: Lưu thẳng xuống ổ đĩa bằng chrome.downloads (tự tắt bong bóng Download trong lúc tải)
  const ping = !skipDirect ? await sendBg({ type: "ESS_PING" }) : null;
  if (ping && ping.ok) {
    await sendBg({ type: "ESS_SET_DOWNLOAD_UI", enabled: false });
    let res;
    try {
      res = await downloadToDisk(imageList, token, baseURL, updateStatusPanel, uriMap, speedMode);
    } finally {
      await sendBg({ type: "ESS_SET_DOWNLOAD_UI", enabled: true });
    }
    diskOk = res.ok;
    diskSkipped = res.skipped;
    diskBytes = res.totalBytes;
    diskFailReasons = res.failReasons || new Map();

    if (res.cancelled) {
      await sendBg({ type: "ESS_CANCEL_DOWNLOADS" });
      updateStatusPanel(
        `🛑 Đã dừng theo yêu cầu. Tiến độ đã được lưu (OK: ${diskOk + diskSkipped}/${totalRequested}, ${fmtBytes(diskBytes)}) — chạy lại lần sau sẽ tự tải tiếp phần còn thiếu.`
      );
      return;
    }

    imageList = res.leftover;
    skipDirect = true;

    if (imageList.length === 0) {
      updateStatusPanel(
        `✅ ĐỦ 100%: ${diskOk + diskSkipped}/${totalRequested} ảnh (mới: ${diskOk}, có sẵn: ${diskSkipped}, ${fmtBytes(diskBytes)}) trong Downloads/ESS_Images/<ngày>/`,
        { progress: true, pct: 100 }
      );
      updateStatusPanel(`✅ Hoàn tất ĐỦ 100%: ${diskOk + diskSkipped}/${totalRequested} ảnh đã lưu vào Downloads/ESS_Images/<ngày>/`);
      return;
    }

    // Bảo vệ RAM: nếu quá nhiều ảnh lỗi (>500 ảnh, thường do rớt mạng hoặc token hết hạn hẳn),
    // KHÔNG đẩy hàng GB vào JSZip trong RAM mà xuất danh sách lỗi để user chạy lại (Resume tự skip ảnh đã tải).
    if (imageList.length > 500) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const reportLines = [
        `Tổng ảnh cần tải: ${totalRequested}`,
        `Đã lưu thành công: ${diskOk + diskSkipped} (mới: ${diskOk}, có sẵn: ${diskSkipped})`,
        `Chưa tải được: ${imageList.length}`,
        `Hướng dẫn: Kiểm tra mạng / đăng nhập lại ESS rồi chạy lại Export — tool sẽ tự động bỏ qua ${diskOk + diskSkipped} ảnh đã tải và chỉ tải nốt ${imageList.length} ảnh thiếu.`,
        "",
        "--- Danh sách ảnh chưa tải được ---",
        ...imageList.map((n) => `${n}\t${diskFailReasons.get(n) || "FAILED"}\t${uriMap[n] || ""}`),
      ];
      downloadTextReport(`Failed_Images_${stamp}.txt`, reportLines.join("\n"));
      updateStatusPanel(
        `⚠️ Còn ${imageList.length}/${totalRequested} ảnh chưa tải được (đã xuất Failed_Images_${stamp}.txt). Chạy lại để tự động tải tiếp phần thiếu.`
      );
      return;
    }

    updateStatusPanel(`🔄 ${imageList.length} ảnh chưa lưu trực tiếp được, thử cách dự phòng (ZIP theo ngày)`);
  } else if (!skipDirect) {
    updateStatusPanel("ℹ️ Không dùng được chrome.downloads (hãy reload extension), chuyển sang đóng gói ZIP theo ngày");
  }

  // Fallback ZIP an toàn RAM: giới hạn 80 MB / part để không bao giờ vỡ bộ nhớ tab
  const PART_LIMIT = 80 * 1024 * 1024;
  let currentDay = "";
  let zip = null;
  let folder = null;
  let partBytes = 0;
  let partCount = 0;
  let flushChain = Promise.resolve();

  const newZip = () => {
    zip = new JSZip();
    folder = zip.folder(currentDay);
    partBytes = 0;
  };

  const saveZip = async (z, fileName) => {
    const content = await z.generateAsync({ type: "blob", compression: "STORE", streamFiles: true });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(content);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    await sleep(1500);
    URL.revokeObjectURL(a.href);
  };

  const addImage = (fileName, blob) => {
    folder.file(fileName, blob);
    partBytes += blob.size;
    if (partBytes >= PART_LIMIT) {
      const full = zip;
      const name = `Downloaded_Images_${currentDay}_part${++partCount}.zip`;
      newZip();
      flushChain = flushChain.then(() => saveZip(full, name));
    }
  };

  const dayOf = (name) => dayOfUri(uriMap, name);
  const failed = [];
  const errors = [];
  let okCount = 0;

  async function checkImage(blob) {
    const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const hex = Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
    const ok =
      hex.startsWith("ffd8ff") || hex.startsWith("89504e47") ||
      hex.startsWith("47494638") || (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250");
    return { ok, info: `${blob.size} bytes, đầu=${hex}` };
  }

  const uri = (x) => uriMap[x] || x;
  const fwd = (x) => String(uri(x)).replace(/\\/g, "/");
  const shapes = [
    (n) => ({ imageType, imageNames: n, ids: n.map(() => null) }), // Dạng chính thức của web ESS
    (n) => ({ imageNames: n, imageType }),
    (n) => ({ imageNames: n.map((x) => x + ".png"), imageType }),
    (n) => ({ imageNames: n.map((x) => x + ".png") }),
    (n) => ({ imageNames: n.map(uri), imageType }),
    (n) => ({ imageNames: n.map(fwd), imageType }),
    (n) => ({ imageNames: n.map(fwd) }),
    (n) => ({ imageNames: n.map(uri) }),
    (n) => ({ imageNames: n.map((x) => x + ".jpg"), imageType }),
  ];
  let shapeIdx = null;
  let fatal = false;

  async function fetchGroup(names) {
    token = getFreshToken(token);
    const post = (body) =>
      fetch(`${baseURL}GetListImage`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });

    let response = null;
    if (shapeIdx === null) {
      for (let k = 0; k < shapes.length; k++) {
        if (await waitIfPaused()) return false;
        const r = await post(shapes[k](names));
        if (r.ok) { shapeIdx = k; response = r; break; }
        const body = await r.text().catch(() => "");
        if (errors.length < 8) errors.push(`dạng #${k} -> HTTP ${r.status}: ${body.slice(0, 600)}${k === 0 ? " | mẫu ImageUri: " + (uriMap[names[0]] || "(trống)") : ""}`);
        console.error(`GetListImage dạng #${k} lỗi`, r.status, body);
        if (r.status !== 400 && r.status !== 500) return false;
      }
      if (!response) { fatal = true; return false; }
    } else {
      response = await post(shapes[shapeIdx](names));
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      const msg = `HTTP ${response.status} (${names.length} ảnh, đầu: ${names[0]}) ${body.slice(0, 600)}`;
      if (errors.length < 8) errors.push(msg);
      console.error("GetListImage lỗi:", msg);
      return false;
    }
    const blob = await response.blob();
    const zipData = await JSZip.loadAsync(blob);
    for (const fileName of Object.keys(zipData.files)) {
      if (zipData.files[fileName].dir) continue;
      const fb = await zipData.files[fileName].async("blob");
      const chk = await checkImage(fb);
      if (!chk.ok) { failed.push(`${fileName} [file hỏng: ${chk.info}]`); continue; }
      addImage(fileName, fb);
      okCount++;
    }
    return true;
  }

  async function tryGroup(names) {
    if (await waitIfPaused()) return;
    try {
      if (await fetchGroup(names)) return;
    } catch (e) {
      if (errors.length < 8) errors.push(`${e.message} (đầu: ${names[0]})`);
    }
    if (fatal) { failed.push(...names); return; }
    if (names.length > 1) {
      const mid = Math.ceil(names.length / 2);
      await tryGroup(names.slice(0, mid));
      await tryGroup(names.slice(mid));
      return;
    }
    const name = names[0];
    const rel = uriMap[name];
    if (rel) {
      const p = String(rel).replace(/\\/g, "/").replace(/^\/+/, "");
      const candidates = [
        `${location.origin}/ess/${p}`,
        `${location.origin}/${p}`,
        `${location.origin}/ess/api/${p}`,
        `${baseURL}${p}`,
      ];
      for (const u of candidates) {
        try {
          const r = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
          if (!r.ok) continue;
          const fb = await r.blob();
          const chk = await checkImage(fb);
          if (chk.ok) {
            addImage(`${name}.png`, fb);
            okCount++;
            return;
          }
        } catch (e) { /* thử URL tiếp */ }
      }
      if (errors.length < 8) errors.push(`Tải trực tiếp ImageUri thất bại (${name}): ${rel}`);
    }
    failed.push(name);
  }

  async function directGet(name) {
    const rel = uriMap[name];
    if (!rel) return false;
    const raw = String(rel).replace(/^[\\/]+/, "");
    const parts = raw.split(/[\\/]+/);
    const mixed = parts.slice(0, 3).join("\\") + "/" + parts.slice(3).join("/");
    const variants = [...new Set([mixed, raw, parts.join("/")])];
    const ext = (raw.match(/\.(png|jpe?g|gif|webp)$/i) || [".png"])[0].toLowerCase();
    const filesBase = baseURL.replace(/AlbumMngt\/?$/, "Files/");
    for (const v of variants) {
      const u = `${filesBase}GetImageNoPrefix?img=${encodeURIComponent(v)}`;
      for (const withAuth of [false, true]) {
        try {
          const r = await fetch(u, withAuth ? { headers: { Authorization: `Bearer ${token}` } } : {});
          if (!r.ok) {
            if (errors.length < 8) errors.push(`GetImageNoPrefix HTTP ${r.status} (${name})`);
            continue;
          }
          const fb = await r.blob();
          const chk = await checkImage(fb);
          if (chk.ok) { addImage(name + ext, fb); okCount++; return true; }
          if (errors.length < 8) errors.push(`GetImageNoPrefix không trả ảnh (${name}): ${chk.info}, type=${fb.type}`);
        } catch (e) {
          if (errors.length < 8) errors.push(`GetImageNoPrefix lỗi mạng (${name}): ${e.message}`);
        }
      }
    }
    return false;
  }

  const groups = new Map();
  for (const name of imageList) {
    const d = dayOf(name);
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push(name);
  }
  const dayKeys = [...groups.keys()].sort();
  if (groups.has("KhongRoNgay")) {
    const sample = imageList.find((n) => dayOf(n) === "KhongRoNgay");
    errors.push(`Không đọc được ngày từ ImageUri, mẫu: ${uriMap[sample] || "(trống)"}`);
  }
  updateStatusPanel(`📅 Có ${dayKeys.length} ngày: ${dayKeys.join(", ")}`);

  let done = 0;
  let lastReport = 0;
  for (const day of dayKeys) {
    if (await waitIfPaused()) break;
    currentDay = day;
    partCount = 0;
    newZip();
    const dayNames = groups.get(day);
    const failedBefore = failed.length;
    const okBefore = okCount;

    const remaining = [];
    let qIdx = 0;
    const worker = async () => {
      while (true) {
        if (await waitIfPaused()) return;
        const idx = qIdx++;
        if (idx >= dayNames.length) return;
        const name = dayNames[idx];
        if (skipDirect || !(await directGet(name))) remaining.push(name);
        done++;
        const now = Date.now();
        if (done === imageList.length || now - lastReport >= 400) {
          lastReport = now;
          updateStatusPanel(
            `📥 [${day}] Đã xử lý ${done}/${imageList.length} (OK: ${okCount})`,
            { progress: true, pct: Math.round((done / imageList.length) * 100) }
          );
        }
        await sleep(30);
      }
    };
    await Promise.all(Array.from({ length: 3 }, worker));

    if (await waitIfPaused()) break;

    const total = Math.ceil(remaining.length / chunkSize);
    if (total > 0) updateStatusPanel(`🔄 [${day}] ${remaining.length} ảnh chưa tải được trực tiếp, thử GetListImage (${total} nhóm)`);
    for (let i = 0; i < total; i++) {
      if (await waitIfPaused()) break;
      if (fatal || (failed.length > 100 && okCount === 0)) {
        updateStatusPanel("⛔ Dừng sớm: server từ chối toàn bộ yêu cầu tải ảnh.");
        failed.push(...remaining.slice(i * chunkSize));
        break;
      }
      updateStatusPanel(
        `📥 [${day}] Đang tải nhóm ${i + 1}/${total} (OK: ${okCount}, lỗi: ${failed.length})`,
        { progress: true, pct: Math.round(((i + 1) / total) * 100) }
      );
      await tryGroup(remaining.slice(i * chunkSize, (i + 1) * chunkSize));
      await sleep(50);
    }

    const dayFailed = failed.slice(failedBefore);
    if (dayFailed.length > 0) {
      zip.file("Failed_Images.txt", dayFailed.join("\n") + "\n\n--- Lỗi mẫu ---\n" + errors.join("\n"));
    }
    if (okCount > okBefore || dayFailed.length > 0) {
      await flushChain;
      const fileName = partCount === 0
        ? `Downloaded_Images_${day}.zip`
        : `Downloaded_Images_${day}_part${partCount + 1}.zip`;
      updateStatusPanel(`💾 Đang tạo ${fileName}...`);
      await saveZip(zip, fileName);
      zip = null;
      folder = null;
    }
  }
  await flushChain;

  const totalOk = okCount + diskOk + diskSkipped;
  if (globalThis.__essControl && globalThis.__essControl.cancelled) {
    updateStatusPanel(`🛑 Đã dừng theo yêu cầu (tổng đã có ${totalOk}/${totalRequested} ảnh).`);
    return;
  }

  if (failed.length > 0) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    downloadTextReport(
      `Failed_Images_${stamp}.txt`,
      [
        `Tổng ảnh cần tải: ${totalRequested}`,
        `Thành công: ${totalOk} (ổ đĩa: ${diskOk + diskSkipped}, ZIP: ${okCount})`,
        `Lỗi: ${failed.length}`,
        "",
        "--- Danh sách ảnh lỗi ---",
        ...failed.map((n) => `${n}\t${diskFailReasons.get(n) || "FAILED"}\t${uriMap[n] || ""}`),
      ].join("\n")
    );
    updateStatusPanel(`⚠️ Thiếu ${failed.length}/${totalRequested} ảnh — đã xuất Failed_Images_${stamp}.txt`);
  }

  if (totalOk === 0) {
    updateStatusPanel(`❌ Không tải được ảnh nào. ${errors[0] || ""}`);
    return;
  }

  updateStatusPanel(
    `✅ Hoàn tất: ${totalOk}/${totalRequested} ảnh (ổ đĩa: ${diskOk + diskSkipped}, ZIP: ${okCount}, lỗi: ${failed.length})`
  );
}
