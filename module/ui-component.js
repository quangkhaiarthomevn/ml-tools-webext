// module/ui-component.js
(function () {
  globalThis.__essControl = { paused: false, cancelled: false };

  const uiContainer = document.getElementById("chrome-extension-ui");
  if (!uiContainer) {
    console.error("chrome-extension-ui container not found");
    return;
  }

  // Xóa panel cũ nếu có để tránh tạo chồng nhiều panel khi chạy lại
  uiContainer.innerHTML = "";

  const panel = document.createElement("div");
  panel.id = "custom-status-panel";
  Object.assign(panel.style, {
    position: "fixed",
    bottom: "20px",
    right: "20px",
    width: "360px",
    padding: "14px",
    borderRadius: "12px",
    background: "rgba(24, 28, 36, 0.95)",
    boxShadow: "0 8px 28px rgba(0, 0, 0, 0.32)",
    color: "#f3f4f6",
    fontSize: "13px",
    fontFamily: "Arial, sans-serif",
    zIndex: "10000",
  });

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
      <div style="display:flex;align-items:center;gap:8px;">
        <strong style="font-size:14px;">ESS Exporter <span style="font-size:11px;color:#94a3b8;font-weight:500;">v2.1.0</span></strong>
        <span id="status-pct-badge" style="padding:2px 7px;border-radius:10px;background:#2563eb;color:#fff;font-weight:bold;font-size:12px;">0%</span>
      </div>
      <div style="display:flex;gap:4px;">
        <button id="pause-status" title="Tạm dừng / Tiếp tục" style="padding:2px 8px;background:#f59e0b;color:#111;border:none;border-radius:6px;font-size:12px;cursor:pointer;">⏸</button>
        <button id="stop-status" title="Dừng hẳn" style="padding:2px 8px;background:#ef4444;color:#fff;border:none;border-radius:6px;font-size:12px;cursor:pointer;">⏹</button>
        <button id="minimize-status" title="Thu gọn" style="width:24px;height:24px;background:rgba(255,255,255,0.16);color:#fff;border:none;border-radius:50%;font-size:12px;cursor:pointer;">➖</button>
        <button id="close-status" title="Đóng" style="width:24px;height:24px;background:rgba(255,255,255,0.16);color:#fff;border:none;border-radius:50%;font-size:12px;cursor:pointer;">✖</button>
      </div>
    </div>
    <div style="margin:8px 0 6px;">
      <div id="status-progress-text" style="font-size:12px;color:#93c5fd;margin-bottom:4px;min-height:16px;">Đang khởi tạo...</div>
      <div style="width:100%;height:8px;background:rgba(255,255,255,0.15);border-radius:4px;overflow:hidden;">
        <div id="status-progress-bar" style="width:0%;height:100%;background:linear-gradient(90deg,#3b82f6,#22c55e);transition:width 0.2s ease;"></div>
      </div>
      <div id="status-metrics" style="font-size:11px;color:#cbd5e1;margin-top:5px;min-height:15px;"></div>
    </div>
    <div id="status-action-bar" style="display:none;flex-direction:column;gap:6px;margin:8px 0;padding:8px;border-radius:8px;background:rgba(59,130,246,0.14);border:1px solid rgba(59,130,246,0.35);"></div>
    <div id="status-content" style="max-height:220px;overflow-y:auto;font-size:12px;line-height:1.4;border-top:1px solid rgba(255,255,255,0.12);padding-top:6px;"></div>
  `;

  const restoreButton = document.createElement("button");
  restoreButton.id = "restore-status";
  restoreButton.textContent = "📌 0%";
  Object.assign(restoreButton.style, {
    position: "fixed",
    bottom: "20px",
    right: "20px",
    padding: "8px 12px",
    border: "none",
    borderRadius: "20px",
    background: "rgba(24, 28, 36, 0.92)",
    color: "#fff",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.28)",
    fontSize: "13px",
    fontWeight: "bold",
    cursor: "pointer",
    display: "none",
    zIndex: "10000",
  });

  uiContainer.appendChild(panel);
  uiContainer.appendChild(restoreButton);

  const pauseBtn = panel.querySelector("#pause-status");
  const stopBtn = panel.querySelector("#stop-status");

  pauseBtn.addEventListener("click", () => {
    globalThis.__essControl.paused = !globalThis.__essControl.paused;
    pauseBtn.textContent = globalThis.__essControl.paused ? "▶" : "⏸";
    const progressEl = document.getElementById("status-progress-text");
    if (progressEl && globalThis.__essControl.paused) {
      progressEl.textContent = "⏸ Đã tạm dừng — bấm ▶ để tiếp tục";
    }
  });

  stopBtn.addEventListener("click", () => {
    globalThis.__essControl.cancelled = true;
    globalThis.__essControl.paused = false;
    pauseBtn.disabled = true;
    stopBtn.disabled = true;
    const progressEl = document.getElementById("status-progress-text");
    if (progressEl) progressEl.textContent = "🛑 Đang dừng...";
  });

  panel.querySelector("#close-status").addEventListener("click", () => {
    panel.remove();
    restoreButton.remove();
  });

  panel.querySelector("#minimize-status").addEventListener("click", () => {
    panel.style.display = "none";
    restoreButton.style.display = "block";
  });

  restoreButton.addEventListener("click", () => {
    panel.style.display = "block";
    restoreButton.style.display = "none";
  });
})();
