// Copy this file to config.local.js (ignored by git) and fill in local values
// Only needed if you use the legacy Check / Upload S3 flows.
// For production, prefer backend-issued S3 pre-signed URLs instead of client AWS keys.
window.APP_CONFIG = {
  backendUrl: "http://127.0.0.1:5000",
  aws: {
    accessKeyId: "",
    secretAccessKey: "",
    region: "ap-southeast-1",
    bucket: "arthome-app-ml-tools-s3-bucket",
  },
};
