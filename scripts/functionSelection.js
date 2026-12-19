// scripts/functionSelection.js
function initFunctionSelection() {
  fetch(chrome.runtime.getURL("components/FunctionSelection.html"))
    .then((response) => response.text())
    .then((html) => {
      document.getElementById("app").innerHTML = html;
      document
        .getElementById("chooseExportBtn")
        .addEventListener("click", () => {
          if (typeof initExport === "function") {
            initExport();
          } else {
            console.error("initExport is not defined.");
          }
        });

      document
        .getElementById("chooseCheckGPSBtn")
        .addEventListener("click", () => {
          if (typeof initCheckGPS === "function") {
            initCheckGPS();
          } else {
            console.error("initCheckGPS is not defined.");
          }
        });
      document
        .getElementById("chooseUploadBtn")
        .addEventListener("click", () => {
          if (typeof initUpload === "function") {
            initUpload();
          } else {
            console.error("initUpload is not defined.");
          }
        });

      document
        .getElementById("chooseCheckBtn")
        .addEventListener("click", () => {
          fetch(chrome.runtime.getURL("components/CheckScreen.html"))
            .then((response) => response.text())
            .then((checkHtml) => {
              document.getElementById("app").innerHTML = checkHtml;
              if (typeof initCheck === "function") {
                initCheck(); // Gọi initCheck sau khi chèn HTML
              } else {
                console.error("initCheck is not defined.");
              }
            })
            .catch((error) => {
              console.error("Failed to load CheckScreen.html:", error);
              document.getElementById("app").innerHTML = `
                <div class="section">
                  <h1>Error</h1>
                  <p>Failed to load Check screen. Please try again.</p>
                </div>
              `;
            });
        });


      document.getElementById("logoutBtn").addEventListener("click", () => {
        chrome.storage.local.remove(["appAuthToken", "appRefreshToken", "appTokenExpires"], () => {
          console.log("Logged out, tokens removed");
          // Quay lại màn hình login
          if (typeof initLogin === "function") {
            initLogin();
          } else {
            console.error("initLogin is not defined");
            document.getElementById("app").innerHTML = `
                            <div class="section">
                                <h1>Error</h1>
                                <p>Failed to load login screen after logout. Please reload the extension.</p>
                            </div>
                        `;
          }
        });
      });




    })

    .catch((error) => {
      console.error("Failed to load FunctionSelection.html:", error);
      document.getElementById("app").innerHTML = `
        <div class="section">
          <h1>Error</h1>
          <p>Failed to load function selection. Please try again.</p>
        </div>
      `;
    });
}

window.initFunctionSelection = initFunctionSelection;