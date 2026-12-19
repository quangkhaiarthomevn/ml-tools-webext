chrome.runtime.onInstalled.addListener(() => {
  console.log("Excel Exporter Extension Installed.");
});

// ===== Tải ảnh thẳng xuống ổ đĩa bằng chrome.downloads (không đi qua RAM của tab) =====
const essOwnedIds = new Set(); // chỉ theo dõi các download do extension tạo
const essFinished = new Map(); // id -> { state, error } nếu xong trước khi có waiter
const essWaiters = new Map();  // id -> resolve

chrome.downloads.onChanged.addListener((delta) => {
  if (!essOwnedIds.has(delta.id)) return;
  if (!delta.state || delta.state.current === "in_progress") return;

  const result = {
    state: delta.state.current,
    error: delta.error && delta.error.current,
  };
  essOwnedIds.delete(delta.id);

  // Xóa entry khỏi lịch sử Download của Chrome (KHÔNG xóa file trên đĩa)
  // giúp tránh Chrome bị lag/đơ UI khi tải hàng nghìn ảnh liên tiếp.
  if (result.state === "complete" && chrome.downloads && chrome.downloads.erase) {
    chrome.downloads.erase({ id: delta.id }, () => {
      void chrome.runtime.lastError;
    });
  }

  const resolve = essWaiters.get(delta.id);
  if (resolve) {
    essWaiters.delete(delta.id);
    resolve(result);
  } else {
    essFinished.set(delta.id, result);
  }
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

  if (message.type === "ESS_CANCEL_DOWNLOADS") {
    for (const id of Array.from(essOwnedIds)) {
      chrome.downloads.cancel(id, () => {
        void chrome.runtime.lastError;
      });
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
      sendResponse({ ok: r.state === "complete", error: r.error });
    });
    return true;
  }
});
