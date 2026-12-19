function initCheck() {
  const imageFolderNameSpan = document.getElementById('images-folder-name');
  const excelCicoNameSpan = document.getElementById('excel-cico-name');
  const excelInfoNameSpan = document.getElementById('excel-info-name');
  const selectFolderBtn = document.getElementById('selectFolderBtn');
  const selectExcelCiCoBtn = document.getElementById('selectExcelCiCoBtn');
  const selectExcelInfoBtn = document.getElementById('selectExcelInfoBtn');
  const submitCheckBtn = document.getElementById('submitCheckBtn');
  const backBtn = document.getElementById('backToFunctionsFromCheck');
  const checkResultDiv = document.getElementById('checkResult');
  const folderInput = document.getElementById('Folder');
  const excelCiCoInput = document.getElementById('uploadCiCoExcel');
  const excelInfoInput = document.getElementById('uploadInfoExcel');

  if (!imageFolderNameSpan || !excelCicoNameSpan || !excelInfoNameSpan || !selectFolderBtn ||
    !selectExcelCiCoBtn || !selectExcelInfoBtn || !submitCheckBtn || !backBtn ||
    !checkResultDiv || !folderInput || !excelCiCoInput || !excelInfoInput) {
    console.error('One or more DOM elements are null. Check HTML structure.');
    return;
  }

  let imageFiles = [];
  let excelFileOld = null;
  let excelFileNew = null;

  selectFolderBtn.addEventListener('click', () => folderInput.click());
  folderInput.addEventListener('change', () => {
    const files = Array.from(folderInput.files).filter(file => file.type.startsWith('image/'));
    imageFiles = files;
    imageFolderNameSpan.textContent = `📁 ${files.length ? files[0].webkitRelativePath.split('/')[0] : 'No folder selected'}`;
  });

  selectExcelCiCoBtn.addEventListener('click', () => excelCiCoInput.click());
  excelCiCoInput.addEventListener('change', () => {
    excelFileOld = excelCiCoInput.files[0];
    excelCicoNameSpan.textContent = `📂 ${excelFileOld ? excelFileOld.name : 'No file selected'}`;
  });

  selectExcelInfoBtn.addEventListener('click', () => excelInfoInput.click());
  excelInfoInput.addEventListener('change', () => {
    excelFileNew = excelInfoInput.files[0];
    excelInfoNameSpan.textContent = `📂 ${excelFileNew ? excelFileNew.name : 'No file selected'}`;
  });

  backBtn.addEventListener('click', () => {
    document.getElementById('checkSection').style.display = 'none';
    fetch(chrome.runtime.getURL('components/FunctionSelection.html'))
      .then(response => response.text())
      .then(html => {
        document.getElementById('app').innerHTML = html;
        if (typeof initFunctionSelection === 'function') initFunctionSelection();
      })
      .catch(error => console.error('Failed to load FunctionSelection.html:', error));
  });

  submitCheckBtn.addEventListener('click', async () => {
    if (!imageFiles.length || !excelFileOld || !excelFileNew) {
      checkResultDiv.innerText = 'Please select image folder, old Excel file (CICO), and new Excel file (Info).';
      return;
    }

    chrome.storage.local.get("appAuthToken", async (result) => {
      const token = result.appAuthToken;
      const backendUrl = (window.APP_CONFIG && window.APP_CONFIG.backendUrl) || 'http://127.0.0.1:5000';

      if (!token) {
        checkResultDiv.innerText = 'Please log in first.';
        chrome.runtime.sendMessage({
          redirect: 'login'
        });
        return;
      }

      submitCheckBtn.disabled = true;
      submitCheckBtn.textContent = 'Checking process...';

      try {
        const checkProcessResponse = await fetch(`${backendUrl}/process_routes/check-process`, {
          method: 'GET',
          headers: {
            'Authorization': `${token}`,
            'Content-Type': 'application/json'
          },
        });
        if (!checkProcessResponse.ok) throw new Error('Failed to check process status');
        const checkResult = await checkProcessResponse.json();
        if (checkResult.is_locked) {
          alert('A process is currently running. Please try again later.');
          submitCheckBtn.disabled = false;
          submitCheckBtn.textContent = 'Check';
          return;
        }

        submitCheckBtn.textContent = 'Requesting UUIDs...';

        const uuidResponse = await fetch(`${backendUrl}/upload_routes/request-uuids`, {
          method: 'POST',
          headers: {
            'Authorization': `${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            file_count: imageFiles.length
          }),
        });
        if (!uuidResponse.ok) throw new Error('Failed to request UUIDs');
        const {
          process_id,
          uuids
        } = await uuidResponse.json();
        console.log('Received UUIDs:', uuids);

        submitCheckBtn.textContent = 'Uploading files...';

        // Upload Excel files
        const excelOldS3Keys = await uploadToS3([excelFileOld], 'excel/old');
        const excelNewS3Keys = await uploadToS3([excelFileNew], 'excel/new');
        const excelOldS3Key = excelOldS3Keys[0] || '';
        const excelNewS3Key = excelNewS3Keys[0] || '';
        if (!excelOldS3Key || !excelNewS3Key) throw new Error('Failed to upload Excel files to S3');
        console.log('Excel Old S3 Key:', excelOldS3Key);
        console.log('Excel New S3 Key:', excelNewS3Key);

        // Upload image files with batching
        const imageS3Keys = [];
        const originalFilenames = [];
        const batchSize = 50; // Upload 50 files mỗi lần
        for (let i = 0; i < imageFiles.length; i += batchSize) {
          const batch = imageFiles.slice(i, i + batchSize);
          const batchPromises = batch.map(async (file, index) => {
            const uuid = uuids[i + index];
            const originalFilename = file.name;
            const fileExt = originalFilename.split('.').pop();
            const s3Key = `check/images/process_${uuid}.${fileExt}`;
            await uploadToS3([file], null, s3Key);
            imageS3Keys.push(s3Key);
            originalFilenames.push(originalFilename);
          });
          await Promise.all(batchPromises);
          submitCheckBtn.textContent = `Uploading files (${i + batchSize}/${imageFiles.length})...`;
        }
        if (!imageS3Keys.length) throw new Error('No image S3 keys generated');
        console.log('Image S3 Keys:', imageS3Keys);
        console.log('Original Filenames:', originalFilenames);

        submitCheckBtn.textContent = 'Checking images...';

        const formData = new FormData();
        formData.append('image_s3_keys', JSON.stringify(imageS3Keys));
        formData.append('uuids', JSON.stringify(uuids));
        formData.append('original_filenames', JSON.stringify(originalFilenames));
        formData.append('excel_old_s3_key', excelOldS3Key);
        formData.append('excel_new_s3_key', excelNewS3Key);

        const checkResponse = await fetch(`${backendUrl}/upload_routes/check`, {
          method: 'POST',
          headers: {
            'Authorization': `${token}`
          },
          body: formData,
          timeout: 600000, // Tăng timeout lên 10 phút
        });

        if (!checkResponse.ok) throw new Error('Failed to check images');
        const checkResult1 = await checkResponse.json();

        const validationResults = checkResult1.validation_results;
        let validReport = 'Valid Images:\n';
        let invalidReport = 'Invalid Images:\n';
        for (const [s3_key, result] of Object.entries(validationResults.valid)) {
          validReport += `${s3_key}: ${result || 'Valid'}\n`;
        }
        for (const [s3_key, result] of Object.entries(validationResults.invalid)) {
          invalidReport += `${s3_key}: ${result || 'Invalid'}\n`;
        }
        checkResultDiv.innerText = `Check completed successfully!\n\n${validReport}\n${invalidReport}`;
      } catch (error) {
        console.error('Check error:', error);
        checkResultDiv.innerText = `Check failed: ${error.message}`;
      } finally {
        submitCheckBtn.disabled = false;
        submitCheckBtn.textContent = 'Check';
      }
    });
  });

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

  async function uploadToS3(files, folder, specificKey = null) {
    const AWS = window.AWS;
    const awsCfg = await getAwsConfig();

    // Đảm bảo cấu hình AWS được áp dụng trước khi tạo S3 instance
    AWS.config.update({
      accessKeyId: awsCfg.accessKeyId,
      secretAccessKey: awsCfg.secretAccessKey,
      region: awsCfg.region,
    });

    const s3 = new AWS.S3({
      region: awsCfg.region,
    });

    const s3Keys = [];
    for (const file of files) {
      const key = specificKey || `${folder}/process_${Date.now()}_${file.name}`; // Thêm timestamp để tránh trùng key
      const params = {
        Bucket: awsCfg.bucket,
        Key: key,
        Body: file,
        ContentType: file.type,
        ACL: 'bucket-owner-full-control',
      };

      let retries = 3;
      while (retries > 0) {
        try {
          await s3.upload(params).promise();
          s3Keys.push(key);
          console.log(`Uploaded ${file.name} to S3 with key: ${key}`);
          break; // Thoát vòng lặp nếu upload thành công
        } catch (error) {
          retries--;
          console.error(`Failed to upload ${file.name} (attempt ${4 - retries}/3): ${error.message}`);
          if (retries === 0) throw error; // Nếu hết lần retry thì throw lỗi
          await new Promise(resolve => setTimeout(resolve, 1000)); // Chờ 1 giây trước khi retry
        }
      }
    }
    return s3Keys;
  }
}

window.initCheck = initCheck;