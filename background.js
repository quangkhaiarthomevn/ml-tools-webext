chrome.runtime.onInstalled.addListener(() => {
  console.log("Excel Exporter Extension Installed.");
});

// ===== Tải ảnh thẳng xuống ổ đĩa bằng chrome.downloads (không đi qua RAM của tab) =====
const essOwnedIds = new Set(); // chỉ theo dõi các download do extension tạo
const essFinished = new Map(); // id -> { state, error } nếu xong trước khi có waiter
const essWaiters = new Map();  // id -> resolve

function finishDownload(id, result) {
  essOwnedIds.delete(id);
  const resolve = essWaiters.get(id);
  if (resolve) {
    essWaiters.delete(id);
    resolve(result);
  } else {
    essFinished.set(id, result);
  }
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!essOwnedIds.has(delta.id)) return;
  if (!delta.state || delta.state.current === "in_progress") return;

  const id = delta.id;
  const state = delta.state.current;
  const error = delta.error && delta.error.current;

  if (state !== "complete") {
    if (chrome.downloads && chrome.downloads.erase) {
      chrome.downloads.erase({ id }, () => void chrome.runtime.lastError);
    }
    finishDownload(id, { state, error: error || "INTERRUPTED" });
    return;
  }

  // Xác thực file tải xuống không bị rỗng (0 byte) hoặc bị server trả về trang lỗi HTML/JSON
  chrome.downloads.search({ id }, (items) => {
    const item = items && items[0];
    const mime = String((item && item.mime) || "").toLowerCase();
    const size = item && typeof item.fileSize === "number" ? item.fileSize : -1;
    const isInvalidMime = mime.startsWith("text/") || mime.includes("json") || mime.includes("xml");
    const isTooSmall = size >= 0 && size < 128; // ảnh thật luôn > 128 bytes

    if (isInvalidMime || isTooSmall) {
      // Xóa file rác khỏi ổ đĩa để không làm bẩn thư mục ảnh và báo lỗi để worker retry
      if (chrome.downloads.removeFile) {
        chrome.downloads.removeFile(id, () => {
          void chrome.runtime.lastError;
          chrome.downloads.erase({ id }, () => void chrome.runtime.lastError);
        });
      } else {
        chrome.downloads.erase({ id }, () => void chrome.runtime.lastError);
      }
      finishDownload(id, {
        state: "interrupted",
        error: isInvalidMime ? `INVALID_MIME_${mime}` : `EMPTY_FILE_${size}B`,
      });
      return;
    }

    // File hợp lệ: xóa entry khỏi lịch sử Download Chrome (KHÔNG xóa file trên đĩa)
    // giúp Chrome không bị lag/đơ UI khi tải hàng nghìn ảnh (2-3 GB) liên tiếp.
    if (chrome.downloads && chrome.downloads.erase) {
      chrome.downloads.erase({ id }, () => void chrome.runtime.lastError);
    }
    finishDownload(id, { state: "complete", error: null, fileSize: size });
  });
});

function essWaitDone(id) {
  if (essFinished.has(id)) {
    const r = essFinished.get(id);
    essFinished.delete(id);
    return Promise.resolve(r);
  }
  return new Promise((resolve) => {
    essWaiters.set(id, resolve);
    setTimeout(() => {
      if (essWaiters.delete(id)) {
        essOwnedIds.delete(id);
        chrome.downloads.cancel(id, () => void chrome.runtime.lastError);
        resolve({ state: "interrupted", error: "TIMEOUT" });
      }
    }, 90000);
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return;

  if (message.redirect === "export") {
    chrome.tabs.create({ url: "https://ess-unilever.com/" });
    return;
  }
  if (message.redirect === "login") {
    chrome.tabs.create({ url: "https://ppm.arthomeapps.link/" });
    return;
  }
  if (message.saveToken) {
    chrome.storage.local.set({ ppmAuthToken: message.token }, () => {
      chrome.runtime.sendMessage({ tokenSaved: true });
      sendResponse({ success: true });
    });
    return true;
  }

  if (message.type === "ESS_PING") {
    sendResponse({ ok: !!(chrome.downloads && chrome.downloads.download) });
    return;
  }

  if (message.type === "ESS_SET_DOWNLOAD_UI") {
    try {
      if (chrome.downloads && typeof chrome.downloads.setUiOptions === "function") {
        chrome.downloads.setUiOptions({ enabled: !!message.enabled }, () => {
          void chrome.runtime.lastError;
          sendResponse({ ok: true });
        });
        return true;
      }
    } catch (e) { /* ignore on older Chrome */ }
    sendResponse({ ok: false });
    return;
  }

  if (message.type === "ESS_CANCEL_DOWNLOADS") {
    for (const id of Array.from(essOwnedIds)) {
      chrome.downloads.cancel(id, () => void chrome.runtime.lastError);
    }
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "ESS_DOWNLOAD") {
    const options = {
      url: message.url,
      filename: message.filename,
      conflictAction: "overwrite",
      saveAs: false,
    };
    if (message.headers && message.headers.length) options.headers = message.headers;

    chrome.downloads.download(options, async (id) => {
      if (chrome.runtime.lastError || id === undefined) {
        sendResponse({
          ok: false,
          error: chrome.runtime.lastError && chrome.runtime.lastError.message,
        });
        return;
      }
      essOwnedIds.add(id);
      const r = await essWaitDone(id);
      sendResponse({ ok: r.state === "complete", error: r.error, fileSize: r.fileSize || 0 });
    });
    return true;
  }
});
