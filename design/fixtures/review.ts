export const task = {
  title: '项目导航与评论',
  summary: 'Atlas · 交互评审',
  items: [
    { id: 'selection', title: '项目选中状态', group: '导航', note: '对照选中前后的图标、背景和数量标注。' },
    { id: 'reply', title: '编辑回复', group: '画板评论', note: '输入文字后可以发送回复。' },
    { id: 'send', title: '弱网下发送', group: '画板评论', gap: '此样例仅展示本地界面，未连接评论服务。' },
  ],
} as const;
