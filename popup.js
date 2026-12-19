// popup.js
document.addEventListener("DOMContentLoaded", () => {
  const versionBadge = document.getElementById("appVersion");
  if (versionBadge && chrome.runtime && chrome.runtime.getManifest) {
    versionBadge.textContent = `v${chrome.runtime.getManifest().version}`;
  }
  const app = document.getElementById("app");
  const scripts = [
    "scripts/login.js",
    "scripts/functionSelection.js",
    "scripts/export.js",
    "scripts/upload.js",
    "scripts/check.js",
    "scripts/checkgps.js",
  ];

  // Nạp optional config.local.js nếu có trên máy local (file này bị .gitignore)
  fetch(chrome.runtime.getURL("config.local.js"))
    .then((res) => {
      if (!res.ok) return;
      const cfgScript = document.createElement("script");
      cfgScript.src = chrome.runtime.getURL("config.local.js");
      document.head.appendChild(cfgScript);
    })
    .catch(() => {});

  scripts.forEach((scriptSrc) => {
    const script = document.createElement("script");
    script.src = chrome.runtime.getURL(scriptSrc);
    script.onload = () => console.log(`${scriptSrc} loaded`);
    script.onerror = () => console.error(`Failed to load ${scriptSrc}`);
    document.head.appendChild(script);
  });

  // Khởi tạo login sau khi tải script
  setTimeout(() => {
    // BYPASS LOGIN: vao thang man hinh chon chuc nang (Export / Kiem tra dinh vi dung token ESS)
    if (typeof initFunctionSelection === "function") {
      initFunctionSelection();
    } else {
      console.error("initLogin is not defined. Ensure login.js is loaded correctly.");
      app.innerHTML = `
        <div class="section">
          <h1>Error</h1>
          <p>Failed to load the extension. Please try again.</p>
        </div>
      `;
    }
  }, 100);

  // Xử lý thông báo từ background
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.tokenSaved) {
      if (typeof initFunctionSelection === "function") {
        initFunctionSelection();
      } else {
        console.error("initFunctionSelection is not defined.");
      }
    }
  });
});

// Định nghĩa hàm mặc định (nếu chưa có trong các file script)
window.initLogin = function () {
  console.error("initLogin should be defined in login.js");
};
window.initFunctionSelection = function () {
  console.error("initFunctionSelection should be defined in functionSelection.js");
};
window.initExport = function () {
  console.error("initExport should be defined in export.js");
};
window.initUpload = function () {
  console.error("initUpload should be defined in upload.js");
};
window.initCheck = function () {
  console.error("initCheck should be defined in check.js");
};

window.initCheckGPS = function () {
  console.error("initCheck should be defined in checkGPS.js");
};