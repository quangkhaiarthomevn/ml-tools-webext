function initUpload() {
  fetch(chrome.runtime.getURL("components/UploadScreen.html"))
    .then((response) => {
      if (!response.ok)
        throw new Error(
          `Failed to fetch UploadScreen.html: ${response.status}`
        );
      return response.text();
    })
    .then((html) => {
      document.getElementById("app").innerHTML = html;

      const validFolderInput = document.getElementById("validFolder");
      const validFolderName = document.getElementById("valid-folder-name");
      const selectValidFolderBtn = document.getElementById(
        "selectValidFolderBtn"
      );
      const invalidFolderInput = document.getElementById("invalidFolder");
      const invalidFolderName = document.getElementById("invalid-folder-name");
      const selectInvalidFolderBtn = document.getElementById(
        "selectInvalidFolderBtn"
      );
      const uploadExcelInput = document.getElementById("uploadExcel");
      const excelName = document.getElementById("excel-name");
      const selectExcelBtn = document.getElementById("selectExcelBtn");
      const submitUploadBtn = document.getElementById("submitUploadBtn");
      const backButton = document.getElementById("backToFunctionsFromUpload");

      if (
        !validFolderInput ||
        !validFolderName ||
        !selectValidFolderBtn ||
        !invalidFolderInput ||
        !invalidFolderName ||
        !selectInvalidFolderBtn ||
        !uploadExcelInput ||
        !excelName ||
        !selectExcelBtn ||
        !submitUploadBtn ||
        !backButton
      ) {
        console.error("One or more elements not found");
        document.getElementById("app").innerHTML = `
          <div class="section">
            <h1>Error</h1>
            <p>Failed to load upload interface.</p>
          </div>`;
        return;
      }

      let validFiles = [];
      let invalidFiles = [];
      let excelFile = null;

      selectValidFolderBtn.addEventListener("click", () =>
        validFolderInput.click()
      );
      validFolderInput.addEventListener("change", (event) => {
        validFiles = Array.from(event.target.files);
        validFolderName.textContent =
          validFiles.length > 0 ?
          `${validFiles.length} valid files selected` :
          "📁 No folder selected";
      });

      selectInvalidFolderBtn.addEventListener("click", () =>
        invalidFolderInput.click()
      );
      invalidFolderInput.addEventListener("change", (event) => {
        invalidFiles = Array.from(event.target.files);
        invalidFolderName.textContent =
          invalidFiles.length > 0 ?
          `${invalidFiles.length} invalid files selected` :
          "📁 No folder selected";
      });

      selectExcelBtn.addEventListener("click", () => uploadExcelInput.click());
      uploadExcelInput.addEventListener("change", (event) => {
        if (event.target.files.length > 0) {
          excelFile = event.target.files[0];
          excelName.textContent = excelFile.name;
        } else {
          excelName.textContent = "📂 No file selected";
        }
      });

      submitUploadBtn.addEventListener("click", async () => {
        if (!validFiles.length && !invalidFiles.length && !excelFile) {
          alert("Please select at least one folder or Excel file.");
          return;
        }

        if (!excelFile) {
          alert("Please select an Excel file for mapping.");
          return;
        }

        chrome.storage.local.get(["ppmAuthToken", "appAuthToken"], async (result) => {
          const token = result.ppmAuthToken || result.appAuthToken;
          const backendUrl = (window.APP_CONFIG && window.APP_CONFIG.backendUrl) || "http://127.0.0.1:5000";
          if (!token) {
            alert("Please log in first.");
            chrome.runtime.sendMessage({
              redirect: "login"
            });
            return;
          }

          submitUploadBtn.disabled = true;
          submitUploadBtn.textContent = "Checking process...";

          try {
            // Kiểm tra có tiến trình nào đang chạy không
            const checkProcessResponse = await fetch(
              `${backendUrl}/api/upload/check-process`, {
                method: "GET",
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              }
            );

            if (!checkProcessResponse.ok)
              throw new Error("Failed to check process status");
            const checkResult = await checkProcessResponse.json();

            if (checkResult.is_locked) {
              alert("A process is currently running. Please try again later.");
              submitUploadBtn.disabled = false;
              submitUploadBtn.textContent = "Upload";
              return;
            }

            submitUploadBtn.textContent = "Processing...";

            // Bước 1: Trích xuất và mapping dữ liệu từ Excel với ảnh
            const excelData = await readExcel(excelFile);
            const mappedData = mapDataToImages(
              excelData,
              validFiles,
              invalidFiles
            );

            // Bước 2: Upload tất cả file lên S3
            const validS3Keys = await uploadToS3(validFiles, "valid");
            const invalidS3Keys = await uploadToS3(invalidFiles, "invalid");
            const excelS3Key = (await uploadToS3([excelFile], "excel"))[0];

            // Bước 3: Yêu cầu UUID từ BE
            const uuidResponse = await fetch(
              `${backendUrl}/api/upload/request-uuids`, {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  valid_count: validFiles.length,
                  invalid_count: invalidFiles.length,
                }),
              }
            );

            if (!uuidResponse.ok) throw new Error("Failed to request UUIDs");
            const {
              process_id,
              valid_uuids,
              invalid_uuids
            } =
            await uuidResponse.json();

            // Bước 4: Gán UUID và đổi tên ảnh (metadata), sử dụng S3 keys
            const renamedValidFiles = renameFilesWithMetadata(
              validFiles,
              valid_uuids,
              mappedData.valid,
              validS3Keys
            );
            const renamedInvalidFiles = renameFilesWithMetadata(
              invalidFiles,
              invalid_uuids,
              mappedData.invalid,
              invalidS3Keys
            );

            // Bước 5: Gửi thông tin UUID và S3 keys về BE
            const formData = new FormData();
            formData.append("process_id", process_id);
            formData.append("valid_uuids", valid_uuids.join(","));
            formData.append("invalid_uuids", invalid_uuids.join(","));
            formData.append(
              "valid_s3_keys",
              JSON.stringify(renamedValidFiles.map((f) => f.s3_key))
            );
            formData.append(
              "invalid_s3_keys",
              JSON.stringify(renamedInvalidFiles.map((f) => f.s3_key))
            );
            formData.append(
              "valid_metadata",
              JSON.stringify(renamedValidFiles.map((f) => f.metadata))
            );
            formData.append(
              "invalid_metadata",
              JSON.stringify(renamedInvalidFiles.map((f) => f.metadata))
            );

            const uploadResponse = await fetch(
              `${backendUrl}/api/upload/files`, {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${token}`
                },
                body: formData,
              }
            );

            if (!uploadResponse.ok) throw new Error("Failed to upload files");
            const uploadResult = await uploadResponse.json();

            // Hiển thị kết quả kiểm tra từ BE
            const validationResults = uploadResult.validation_results;
            let validReport = "Valid Images:\n";
            let invalidReport = "Invalid Images:\n";
            for (const [s3_key, result] of Object.entries(
                validationResults.valid
              )) {
              validReport += `${s3_key}: ${result || "Valid"}\n`;
            }
            for (const [s3_key, result] of Object.entries(
                validationResults.invalid
              )) {
              invalidReport += `${s3_key}: ${result || "Invalid"}\n`;
            }
            alert(
              `Upload completed successfully!\n\n${validReport}\n${invalidReport}`
            );

            console.log("Upload result:", uploadResult);
          } catch (error) {
            console.error("Upload error:", error);
            alert(`Upload failed: ${error.message}`);
          } finally {
            submitUploadBtn.disabled = false;
            submitUploadBtn.textContent = "Upload";
          }
        });
      });

      backButton.addEventListener("click", initFunctionSelection);

      // Hàm đọc file Excel
      function readExcel(file) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, {
              type: "array"
            });
            const sheet = workbook.Sheets[workbook.SheetNames[0]];
            const jsonData = XLSX.utils.sheet_to_json(sheet, {
              header: 1
            });
            resolve(jsonData);
          };
          reader.onerror = reject;
          reader.readAsArrayBuffer(file);
        });
      }

      // Hàm mapping dữ liệu Excel với ảnh
      function mapDataToImages(excelData, validFiles, invalidFiles) {
        const headers = excelData[0]; // Dòng đầu tiên là header
        const data = excelData.slice(1); // Dữ liệu thực tế
        const nameIndex = headers.indexOf("NAMEOFPHOTO");

        if (nameIndex === -1) {
          throw new Error("Column NAMEOFPHOTO not found in Excel");
        }

        const mappedData = {
          valid: [],
          invalid: [],
        };

        // Mapping valid images
        validFiles.forEach((file) => {
          const photoName = file.name.split(".").slice(0, -1).join("."); // Tên ảnh không có phần mở rộng
          const row = data.find((row) => row[nameIndex] === photoName);
          if (row) {
            mappedData.valid.push({
              photo_name: file.name,
              type: row[headers.indexOf("TYPEOFPHOTO")] || "CheckIn",
              employee_number: row[headers.indexOf("CREATEDUSERCODE")] || "",
              created_username: row[headers.indexOf("CREATEDUSERNAME")] || "",
              user_role_code: row[headers.indexOf("USERROLECODE")] || "",
              created_time: row[headers.indexOf("CREATEDTIME")] || null,
              last_updated_time: row[headers.indexOf("LASTUPDATEDTIME")] || null,
              ess_store: row[headers.indexOf("STORECODE")] || "",
              store_name: row[headers.indexOf("STORENAME")] || "",
            });
          }
        });

        // Mapping invalid images
        invalidFiles.forEach((file) => {
          const photoName = file.name.split(".").slice(0, -1).join(".");
          const row = data.find((row) => row[nameIndex] === photoName);
          if (row) {
            mappedData.invalid.push({
              photo_name: file.name,
              type: row[headers.indexOf("TYPEOFPHOTO")] || "CheckIn",
              employee_number: row[headers.indexOf("CREATEDUSERCODE")] || "",
              created_username: row[headers.indexOf("CREATEDUSERNAME")] || "",
              user_role_code: row[headers.indexOf("USERROLECODE")] || "",
              created_time: row[headers.indexOf("CREATEDTIME")] || null,
              last_updated_time: row[headers.indexOf("LASTUPDATEDTIME")] || null,
              ess_store: row[headers.indexOf("STORECODE")] || "",
              store_name: row[headers.indexOf("STORENAME")] || "",
            });
          }
        });

        return mappedData;
      }

      async function getAwsConfig() {
        const stored = await new Promise((resolve) =>
          chrome.storage.local.get("awsConfig", (res) => resolve(res.awsConfig))
        );
        const cfg = stored || (window.APP_CONFIG && window.APP_CONFIG.aws) || {};
        if (!cfg.accessKeyId || !cfg.secretAccessKey) {
          throw new Error(
            "Thiếu cấu hình AWS S3. Hãy cấu hình awsConfig trong chrome.storage.local hoặc tạo config.local.js (xem config.example.js)."
          );
        }
        return {
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
          region: cfg.region || "ap-southeast-1",
          bucket: cfg.bucket || "arthome-app-ml-tools-s3-bucket",
        };
      }

      // Hàm upload file lên S3
      async function uploadToS3(files, folder) {
        const AWS = window.AWS;
        const awsCfg = await getAwsConfig();
        AWS.config.update({
          accessKeyId: awsCfg.accessKeyId,
          secretAccessKey: awsCfg.secretAccessKey,
          region: awsCfg.region,
        });

        const s3 = new AWS.S3({ region: awsCfg.region });
        const s3Keys = [];
        for (const file of files) {
          const key = `${folder}/process_${file.name}`;
          const params = {
            Bucket: awsCfg.bucket,
            Key: key,
            Body: file,
            ContentType: file.type,
          };
          await s3.upload(params).promise();
          s3Keys.push(key);
          console.log(`Uploaded ${file.name} to S3 with key: ${key}`);
        }
        return s3Keys;
      }

      // Hàm đổi tên file với UUID, lưu tên cũ trong metadata, và sử dụng S3 key
      function renameFilesWithMetadata(files, uuids, mappingData, s3Keys) {
        return files.map((file, index) => {
          const extension = file.name.split(".").pop();
          const originalName = file.name;
          const newName = `${uuids[index]}.${extension}`;
          const metadata = {
            original_name: originalName,
            s3_key: s3Keys[index], // Lưu key S3 của file
            ...mappingData[index], // Thêm thông tin mapping từ Excel
          };
          return {
            file: new File([file], newName, {
              type: file.type
            }),
            metadata: metadata,
            s3_key: s3Keys[index], // Trả về key S3
          };
        });
      }
    })
    .catch((error) => {
      console.error("Error loading UploadScreen:", error);
      document.getElementById("app").innerHTML = `
        <div class="section">
          <h1>Error</h1>
          <p>Failed to load upload screen: ${error.message}</p>
        </div>`;
    });
}

window.initUpload = initUpload;