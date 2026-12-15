/* 《神蚀创痕》（Overheat TCG）官网静态配置与规则数据 */
window.OVERHEAT_DATA = {
  icons: {
    issue: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></svg>',
    home: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    download: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    globe: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>',
    book: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/></svg>',
    windows: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M3 5.5 10.5 4.4v7.1H3V5.5zm8.6-1.3L21 2.8v8.7h-9.4V4.2zM3 12.6h7.5v7.1L3 18.6v-6zm8.6 0H21v8.7l-9.4-1.4v-7.3z"/></svg>',
    android: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0v6a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-6Z"/><path d="m8 4 1.5 2.2"/><path d="m16 4-1.5 2.2"/><path d="M2 11v4"/><path d="M22 11v4"/><path d="M9 17v3"/><path d="M15 17v3"/><circle cx="9.5" cy="9.5" r=".7" fill="currentColor"/><circle cx="14.5" cy="9.5" r=".7" fill="currentColor"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/></svg>',
    shield: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>',
    swords: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" y1="19" x2="19" y2="13"/><line x1="16" y1="16" x2="20" y2="20"/><line x1="19" y1="21" x2="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" y1="14" x2="9" y2="18"/><line x1="7" y1="17" x2="4" y2="20"/><line x1="3" y1="19" x2="5" y2="21"/></svg>',
    flame: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>',
    external: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>'
  },

  siteConfig: {
    downloads: [
      {
        id: 'windows',
        icon: 'windows',
        name: 'Windows 版',
        subtitle: 'Windows x64 桌面客户端',
        note: '解压后运行 overheat.exe 即可体验完整对战与构筑功能。',
        url: '/api/downloads/overheat-Windows.zip'
      },
      {
        id: 'android',
        icon: 'android',
        name: '安卓版',
        subtitle: 'Android 客户端安装包 (APK)',
        note: '下载并安装 APK，可与 Windows 玩家联机对战。',
        url: '/api/downloads/overheat-Android.apk'
      }
    ]
  },

  hero: {
    tagline: '在神蚀的创痕中，寻找最后的希望。',
    description:
      '《神蚀创痕》（OVERHEAT）是一款围绕「侵蚀区」展开的高博弈战术集换式卡牌对战游戏。通过正负 ACESS 费用灵活调度桌面资源，在承受伤害的防线压力下踏入「女神化」临界状态，唤醒卡牌潜藏的 OH 刻度力量逆转战局。',
    highlights: [
      { icon: 'flame', text: '侵蚀临界 · 女神化觉醒' },
      { icon: 'swords', text: '正负 ACESS 双向调度' },
      { icon: 'shield', text: 'Windows 与安卓实时对战' }
    ],
    cards: [
      {
        id: '105110115',
        name: '阿卡迪亚圣女「真理」',
        rarity: 'SR',
        rarityClass: 'is-sr',
        subtitle: '学院要塞 · 黄',
        image: '/showcase/media/zhenli_sr.jpg'
      },
      {
        id: '104010124',
        name: '歌月丽人武者「风花」',
        rarity: 'OHR',
        rarityClass: 'is-ohr',
        subtitle: '百濑之水城 · 蓝',
        image: '/showcase/media/104010124.webp'
      }
    ]
  },

  rulebook: {
    deckRules: [
      '卡组包含 50 张卡，不能少于 50 张。',
      '同名卡最多放入 4 张。',
      '具有「神蚀标记（♾）」的卡，卡组内限 10 张。'
    ],
    winConditions: [
      '对手受到伤害时，卡组剩余卡不足以承受。',
      '对手抽卡时，卡组剩余卡不足以抽卡。',
      '对手侵蚀区中的背面卡达到 10 张。'
    ],
    casting: {
      colorReq: '统计战场单位及侵蚀区正面卡的颜色，需满足卡牌左上角标记。',
      acessPos: '正值：从卡组顶将卡正面朝上放置到侵蚀区。横置单位可减少支付。',
      acessNeg: '负值：从侵蚀区将对应数量正面卡送入墓地。'
    },
    goddessMode: {
      intro: '若玩家侵蚀区的卡达到 10 张以上，即进入女神化状态。',
      effects: [
        '再次受到伤害时，伤害处理翻倍。',
        '触发卡牌上的 OH 刻度特别能力。',
        '这是通往胜利的捷径，也是败北的深渊。'
      ]
    },
    phases: [
      { title: 'Ⅰ 开始阶段', desc: '重置所有单位和道具。' },
      { title: 'Ⅱ 抽卡阶段', desc: '抽 1 张卡（先攻首回合除外）。' },
      { title: 'Ⅲ 侵蚀阶段', desc: '处理侵蚀区正面卡（送墓/保留/回手）。' },
      { title: 'Ⅳ 主要阶段', desc: '使用卡牌、发动能力、进入战斗。' },
      { title: 'Ⅴ 战斗阶段', desc: '攻击宣言、防御宣言、伤害判定。' },
      { title: 'Ⅵ 结束阶段', desc: '手牌上限检查（6 张）。' }
    ]
  }
};
