// 跨页面的播放头会话状态（不落盘）：编排页与预演页共享同一时间
class PlayheadSession {
  time = 0;
  /** 编排页切到预演页时要求自动播放 */
  wantsPlay = false;
}

export const playhead = new PlayheadSession();
