// ppmContentScript.js
(function () {
  window.addEventListener("load", () => {
    const token = localStorage.getItem("token");
    if (token) {
      chrome.runtime.sendMessage(
        {
          saveToken: true,
          token: token,
        },
        (response) => {
          console.log("Token sent to background script:", token);
          window.close(); // Close the tab after saving token
        }
      );
    } else {
      console.error("No token found in localStorage on ppm.arthomeapps.link");
    }
  });
})();
