// app.json 을 그대로 쓰고, 휴대폰 알림용 Firebase 설정 파일만 빌드할 때 넣는다.
// google-services.json 은 공개 저장소에 올리지 않고 EAS 환경 변수(파일) GOOGLE_SERVICES_JSON 으로 받는다.
module.exports = ({ config }) => {
  const file = process.env.GOOGLE_SERVICES_JSON;
  if (!file) return config;
  return { ...config, android: { ...config.android, googleServicesFile: file } };
};
