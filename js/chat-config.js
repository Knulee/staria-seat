// 대화창 중계 설정 (ntfy.sh 공개 pub/sub). 토픽 이름이 곧 비밀번호 역할이므로 추측 불가능한 값 사용.
export const CHAT = {
  server: 'https://ntfy.sh',   // (호환) 첫 번째 서버
  servers: ['https://ntfy.sh', 'https://ntfy.envs.net'],   // 한도(429)·장애 시 다음 서버로 자동 전환, 웹·브리지가 모두 구독
  inTopic: 'staria-b12aa1dd0b55c72d400ca1c5d90c38af-in',
  outTopic: 'staria-1f22d1e8e06b2a97a186a354ed430ab4-out',
  maxLen: 2000,
};
