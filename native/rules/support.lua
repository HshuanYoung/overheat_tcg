-- Fixed action shapes, bounded values. The engine owns timing and validation.
local function cheer(key, first, second, colors)
  return {key, "Cheer", 500, 1, first, second,
          "每回合 1 次，弃 1 张手牌，本回合力量 +500、伤害 +1，同时具有" .. colors .. "。"}
end
return "support.1", {
  cheer("CHEER_WHITE", "BLUE", "GREEN", "蓝色和绿色"),
  cheer("CHEER_RED", "WHITE", "YELLOW", "白色和黄色"),
  cheer("CHEER_YELLOW", "RED", "BLUE", "红色和蓝色"),
  {"SPIKER", "MillOnEntry", 2, "WHITE", "YELLOW",
   "登场时，若己方有白色或黄色单位，将对手牌库顶 2 张送墓。同名每回合限 1 次。"},
  {"GUARD", "FactionAttack", "伊列宇王国", 500,
   "己方伊列宇王国单位攻击时，该单位本回合力量 +500。"},
  {"MINOTAUR", "CountName", "牛头人", 500,
   "需要 1 个蓝色单位。己方每有 1 个名字含「牛头人」的单位，本回合力量 +500。同名每回合限 1 次。"},
  {"MAID", "BlockDefense", 5, 7,
   "需要 1 个红色单位。己方侵蚀为 5 至 7 时单独攻击，对方场上的单位本回合不能防御。"}
}
