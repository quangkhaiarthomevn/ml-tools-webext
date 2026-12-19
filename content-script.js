(function () {
  // Inject our UI component
  const uiContainer = document.createElement("div");
  uiContainer.id = "chrome-extension-ui";
  document.body.appendChild(uiContainer);

  // Load the UI component script
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("module/ui-component.js");
  document.head.appendChild(script);

  // Listen for messages from the background script
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "updateUI") {
      window.postMessage(
        { type: "CHROME_EXTENSION_UPDATE", data: message.data },
        "*"
      );
    }
  });

  // Error Handling for UI Component Loading
script.onerror = function (error) {
  console.error("Failed to load uiComponent.js:", {
    message: error.message || "Unknown error",
    type: error.type,
    src: script.src,
  });
  // Fallback: Inject a basic UI if the script fails
  uiContainer.innerHTML = `
        <div style="position: fixed; bottom: 10px; right: 10px; padding: 10px; background: red; color: white;">
            Error: Could not load UI component.
        </div>
    `;
};
})();
