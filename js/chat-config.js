// 대화창 중계 설정 (ntfy.sh 공개 pub/sub). 토픽 이름이 곧 비밀번호 역할이므로 추측 불가능한 값 사용.
export const CHAT = {
  server: 'https://ntfy.sh',
  inTopic: 'staria-b12aa1dd0b55c72d400ca1c5d90c38af-in',
  outTopic: 'staria-1f22d1e8e06b2a97a186a354ed430ab4-out',
  maxLen: 2000,
};
