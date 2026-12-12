-- Each row binds existing engine actions to a card effect. The Lua VM is
-- discarded before play. No card receives a mutable reference to the duel.
-- key, action, required allies (including self), on entry, erosion range,
-- rush, optional draw/discard, alliance damage, other AC, bonus, description.
return "resonance.1", {
  {"SINGER", "Exile", 0, "None", 0, 10, false, false, 0, 0, 0,
   "共鸣 · 己方主要阶段，放逐己方墓地 1 张牌。每个单位每回合限 1 次。"},
  {"ORGAN", "Exile", 0, "None", 0, 10, false, true, 0, 0, 0,
   "菲晶 · 共鸣每回合 1 次，放逐己方墓地 1 张牌。若为菲晶单位或「银乐器」，可抽 1 再弃 1，同名每回合限 1 次。"},
  {"HAWK", "MillBoth", 2, "None", 0, 10, false, false, 0, 0, 0,
   "己方有至少 2 个绿色单位时，双方各将牌库顶 1 张送墓。每个单位每回合限 1 次。"},
  {"CHARITY", "None", 2, "DrawBoth", 0, 10, false, false, 0, 0, 0,
   "登场时，若己方有至少 2 个蓝色单位，双方各抽 1 张。"},
  {"PROPHET", "HitBoth", 2, "HitSelf", 9, 9, false, false, 0, 0, 0,
   "登场时侵蚀为 9，自己受到 1 点伤害。己方有至少 2 个红色单位时，每回合可令双方各受 1 点伤害 1 次。"},
  {"CAVALRY", "None", 0, "HitOther", 5, 7, true, false, 0, 0, 0,
   "速攻 · 需要 1 个红色单位。登场时己方侵蚀为 5 至 7，对手受到 1 点伤害。"},
  {"PURSUIT", "None", 0, "None", 0, 10, true, false, 2, 0, 0,
   "速攻 · 需要 1 个红色单位。组成联军时，对手受到 2 点伤害。同名每回合限 1 次。"},
  {"MAMMOTH", "None", 0, "None", 0, 10, false, false, 0, 4, 2000,
   "伤害计算时，若其他参战单位中有费用至少 4 的单位，本回合力量增加 2000。"}
}
