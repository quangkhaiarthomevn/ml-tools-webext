// scripts/login.js
function initLogin() {
  fetch(chrome.runtime.getURL("components/LoginScreen.html"))
    .then((response) => response.text())
    .then((html) => {
      document.getElementById("app").innerHTML = html;

      const loginForm = document.getElementById("loginForm");
      if (loginForm) {
        loginForm.addEventListener("submit", async (e) => {
          e.preventDefault();

          const email = document.getElementById("email").value;
          const password = document.getElementById("password").value;

          try {
            const response = await fetch("http://127.0.0.1:5000/auth/login", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                email: email,
                password: password
              })
            });

            if (!response.ok) {
              throw new Error(`Login failed with status: ${response.status}`);
            }

            // Lấy token từ headers
            const authToken = response.headers.get("Authorization");
            const refreshToken = response.headers.get("Refresh-Token");
            const tokenExpires = response.headers.get("Token-Expires");

            if (!authToken || !refreshToken || !tokenExpires) {
              throw new Error("Missing authentication headers");
            }

            // Lưu token với key riêng biệt
            chrome.storage.local.set({
              appAuthToken: authToken,
              appRefreshToken: refreshToken,
              appTokenExpires: tokenExpires
            }, () => {
              console.log("Token saved successfully"); // Debug: xác nhận lưu trữ
              // Gửi message tới background script
              chrome.runtime.sendMessage({
                tokenSaved: true,
                token: authToken
              }, (response) => {
                console.log("Background script response:", response); // Debug: kiểm tra phản hồi
              });
              // Chuyển sang màn hình chọn chức năng
              if (typeof initFunctionSelection === "function") {
                console.log("Calling initFunctionSelection"); // Debug
                initFunctionSelection();
              } else {
                console.error("initFunctionSelection is not defined");
                document.getElementById("app").innerHTML = `
                                    <div class="section">
                                        <h1>Error</h1>
                                        <p>Function selection not available. Please reload the extension.</p>
                                    </div>
                                `;
              }
            });

          } catch (error) {
            console.error("Login error:", error);
            document.getElementById("app").innerHTML += `
                            <div class="error-message" style="color: red; margin-top: 10px;">
                                Login failed: ${error.message}. Please try again.
                            </div>
                        `;
          }
        });
      }

      // Kiểm tra token hiện có
      chrome.storage.local.get("appAuthToken", (result) => {
        if (result.appAuthToken) {
          console.log("Existing token found, skipping to function selection"); // Debug
          if (typeof initFunctionSelection === "function") {
            initFunctionSelection();
          } else {
            console.error("initFunctionSelection is not defined on startup");
          }
        }
      });
    })
    .catch((error) => {
      console.error("Failed to load LoginScreen.html:", error);
      document.getElementById("app").innerHTML = `
                <div class="section">
                    <h1>Error</h1>
                    <p>Failed to load login screen. Please try again.</p>
                </div>
            `;
    });
}

window.initLogin = initLogin;