// ===== Tải thẳng xuống ổ đĩa bằng chrome.downloads (không giữ ảnh trong RAM của tab) =====
const validYmd = (y, m, d) => +m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 && +y >= 2000 && +y <= 2100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function isImageBlob(blob) {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const hex = Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  return (
    hex.startsWith("ffd8ff") || hex.startsWith("89504e47") ||
    hex.startsWith("47494638") || (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250")
  );
}

// Lưu ảnh vào Downloads/ESS_Images/<ngày>/<tên ảnh>.
// Tối ưu: pre-probe 1 lần duy nhất, concurrency vừa phải (3 luồng) + pacing nhẹ để không đơ máy.
async function downloadToDisk(imageList, token, baseURL, updateStatusPanel, uriMap) {
  const filesBase = baseURL.replace(/AlbumMngt\/?$/, "Files/");
  const leftover = [];
  let ok = 0;
  let done = 0;
  let consecutiveFails = 0;
  let learned = null; // dạng URL đã chạy được: { vi, withAuth }

  const CONCURRENCY = 3; // 3 luồng: đủ nhanh mà không bão I/O ổ đĩa & UI Chrome
  const PACE_MS = 60;    // nghỉ nhẹ giữa các ảnh để OS/app khác luôn mượt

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

  // Thử tải bằng fetch để biết dạng URL nào chạy được (chỉ chạy 1 lần đầu hoặc khi nhiều lỗi liên tiếp)
  const probe = async (name) => {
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

  const save = async (name, p) => {
    const v = variantsOf(name)[p.vi];
    if (!v) return false;
    const safe = String(name).replace(/[<>:"\\|?*\/]/g, "_");
    const res = await sendBg({
      type: "ESS_DOWNLOAD",
      url: urlFor(v),
      filename: `ESS_Images/${dayOfUri(uriMap, name)}/${safe}${extOf(name)}`,
      headers: p.withAuth ? [{ name: "Authorization", value: `Bearer ${token}` }] : [],
    });
    return !!(res && res.ok);
  };

  // Pre-probe 1 lần duy nhất trên tối đa 3 ảnh đầu để tránh tất cả worker cùng probe song song
  for (let i = 0; i < Math.min(3, imageList.length) && !learned; i++) {
    if (await waitIfPaused()) return { ok, leftover: imageList.slice(), cancelled: true };
    learned = await probe(imageList[i]);
  }
  if (!learned) {
    // Không probe được dạng URL nào -> nhường ngay cho fallback
    return { ok: 0, leftover: imageList.slice(), cancelled: false };
  }

  let nextIdx = 0;
  let lastReport = 0;

  const worker = async () => {
    while (true) {
      if (await waitIfPaused()) return;
      const idx = nextIdx++;
      if (idx >= imageList.length) return;
      const name = imageList[idx];

      let success = await save(name, learned);
      if (!success) {
        // Retry 1 lần nhẹ trước khi bỏ qua (tránh re-probe 6 request cho mỗi ảnh 404)
        await sleep(300);
        if (await waitIfPaused()) return;
        success = await save(name, learned);
      }

      if (!success && consecutiveFails >= 5) {
        // Chỉ probe lại khi có nhiều lỗi liên tiếp (dấu hiệu URL/auth đổi)
        const p = await probe(name);
        if (p) {
          learned = p;
          success = await save(name, p);
        }
      }

      if (success) {
        ok++;
        consecutiveFails = 0;
      } else {
        consecutiveFails++;
        leftover.push(name);
      }
      done++;

      const now = Date.now();
      if (done === imageList.length || now - lastReport >= 400) {
        lastReport = now;
        updateStatusPanel(
          `💾 Đang lưu xuống ổ đĩa: ${done}/${imageList.length} (OK: ${ok}, lỗi: ${leftover.length})`,
          { progress: true, pct: Math.round((done / imageList.length) * 100) }
        );
      }

      await sleep(PACE_MS);
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, imageList.length) }, worker));
  const cancelled = !!(globalThis.__essControl && globalThis.__essControl.cancelled);
  return { ok, leftover, cancelled };
}

export async function downloadImages(
  imageList,
  token,
  baseURL,
  updateStatusPanel,
  uriMap = {},
  imageType = ""
) {
  // Khử trùng tên ảnh để không tải lặp
  imageList = Array.from(new Set(imageList.filter(Boolean)));
  if (imageList.length === 0) {
    updateStatusPanel("❌ Không có ảnh nào để tải.");
    return;
  }

  const chunkSize = 48;

  // Ưu tiên lưu thẳng xuống ổ đĩa bằng chrome.downloads (không tốn RAM của tab).
  // Ảnh nào không lưu được thì rơi xuống cách dự phòng: đóng gói ZIP theo ngày.
  let diskOk = 0;
  let skipDirect = false;
  const ping = await sendBg({ type: "ESS_PING" });
  if (ping && ping.ok) {
    const res = await downloadToDisk(imageList, token, baseURL, updateStatusPanel, uriMap);
    diskOk = res.ok;
    if (res.cancelled) {
      await sendBg({ type: "ESS_CANCEL_DOWNLOADS" });
      updateStatusPanel(`🛑 Đã dừng tải theo yêu cầu (đã lưu ${diskOk} ảnh vào Downloads/ESS_Images/).`);
      return;
    }
    imageList = res.leftover;
    skipDirect = true;
    if (imageList.length === 0) {
      updateStatusPanel(`✅ Hoàn tất: ${diskOk} ảnh đã lưu vào Downloads/ESS_Images/<ngày>/`);
      return;
    }
    updateStatusPanel(`🔄 ${imageList.length} ảnh chưa lưu được trực tiếp, thử cách dự phòng (ZIP theo ngày)`);
  } else {
    updateStatusPanel("ℹ️ Không dùng được chrome.downloads (hãy reload extension), chuyển sang đóng gói ZIP theo ngày");
  }

  // Giảm PART_LIMIT xuống 100 MB để giảm đỉnh RAM và tránh đơ tab khi tạo Blob ZIP
  const PART_LIMIT = 100 * 1024 * 1024;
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
    (n) => ({ imageNames: n.map((x) => x + ".png"), imageType }),
    (n) => ({ imageNames: n.map((x) => x + ".png") }),
    (n) => ({ imageNames: n.map(uri), imageType }),
    (n) => ({ imageNames: n.map(fwd), imageType }),
    (n) => ({ imageNames: n.map(fwd) }),
    (n) => ({ imageNames: n.map(uri) }),
    (n) => ({ imageNames: n, imageType }),
    (n) => ({ imageNames: n.map((x) => x + ".jpg"), imageType }),
  ];
  let shapeIdx = null;
  let fatal = false;

  async function fetchGroup(names) {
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
    }
  }
  await flushChain;

  if (globalThis.__essControl && globalThis.__essControl.cancelled) {
    updateStatusPanel(`🛑 Đã dừng theo yêu cầu (tổng đã tải ${okCount + diskOk} ảnh).`);
    return;
  }

  if (failed.length > 0) updateStatusPanel(`⚠️ ${failed.length} ảnh không tải được (xem Failed_Images.txt trong ZIP của ngày tương ứng)`);

  if (okCount + diskOk === 0) {
    updateStatusPanel(`❌ Không tải được ảnh nào. ${errors[0] || ""}`);
    return;
  }

  updateStatusPanel(`✅ Hoàn tất: ${okCount + diskOk} ảnh (${diskOk} lưu thẳng vào Downloads/ESS_Images, ${okCount} trong ZIP), lỗi ${failed.length}`);
}
