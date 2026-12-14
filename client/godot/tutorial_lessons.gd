extends RefCounted

# An action is a live rule-engine choice, not a fixed button index. Only
# explanations and inspection of a card can advance without a command.
const SURVIVOR := "103100132"
const MESSENGER := "103090076"
const EAGLE := "103090329"
const CASTER := "102060191"
const SOLDIER := "102050240"
const MASTER := "102050356"
const PART := "105110348"
const GUARD := "101130233"

const STEPS := {
	1: [
		{"kind":"inspect","ref":SURVIVOR,"text":"打开手牌「日蚀的幸存者」的详情。\n电脑上可右键查看，手机上可长按查看。"},
		{"kind":"detail","field":"name","text":"这张卡叫「日蚀的幸存者」。\n看卡名，就能认出效果中提到的牌。"},
		{"kind":"detail","field":"type","text":"这是一张绿色的单位卡。\n单位可以参加战斗，也能横置抵扣费用。"},
		{"kind":"detail","field":"color","text":"这张卡需要 1 个绿色。\n出牌前，先看己方单位区能否提供绿色。"},
		{"kind":"detail","field":"cost","text":"出牌费用为 2。\n满足颜色需求后，还要支付这 2 费。"},
		{"kind":"detail","field":"stats","text":"力量 2000，用来比较攻防双方的强弱。\n伤害 2，直接击中对手通常造成 2 点伤害。"},
		{"kind":"detail","field":"effect","text":"永续效果让这张卡不会被效果破坏。\n但它仍可能在战斗中被破坏。"},
	],
	2: [
		{"kind":"play","ref":MESSENGER,"text":"打出「瑟诺布的信使」需要 2 费。\n点击这张手牌，再选「出牌」。"},
		{"kind":"tap","ref":EAGLE,"text":"选择竖置的「山谷老鹰」。\n确认后它会横置，替信使抵扣 1 费。",
			"confirm":"还差 1 费。点高亮的勾号确认支付。\n牌库顶的 1 张牌会正面放入侵蚀区。"},
		{"kind":"explain","check":"paid","ref":MESSENGER,"text":"信使登场了！老鹰横置抵了 1 费。\n牌库减少 1 张，正面侵蚀增加 1 张。"},
	],
	3: [
		{"kind":"activate","ref":CASTER,"text":"点击「迅雷的符咒师」，选择「发动」。\n横置它，让己方一个单位在本回合\n获得 1000 点力量加成。"},
		{"kind":"target","ref":MESSENGER,"text":"选力量为 2000 的「瑟诺布的信使」。\n只有一个目标时，点选后会直接提交。"},
		{"kind":"explain","check":"boosted","ref":MESSENGER,"text":"符咒师已横置，信使的伤害仍是 2。\n本回合，信使的力量从 2000 变为 3000。"},
	],
	4: [
		{"kind":"battle","text":"先手的第一个回合不能攻击。\n现在是第 3 回合，点击「进入战斗」。"},
		{"kind":"attack","ref":SOLDIER,"text":"选择「晶钢铁兵」，点击「攻击」。\n留「兵器大师」竖置，准备下回合防御。"},
		{"kind":"pass","text":"自由时点可以使用符合条件的卡。\n这次不追加效果，点「继续战斗」。"},
		{"kind":"end","check":"attacked","text":"对手没有防御，受到了 1 点伤害。\n点「结束回合」，准备迎接对手的进攻。"},
		{"kind":"defend","ref":MASTER,"text":"对手用「钢兵零件」攻击。\n选「兵器大师」，点「防御」挡下它。"},
		{"kind":"pass","text":"比较力量，兵器大师有 3500，\n钢兵零件只有 1000。\n点「放行结算」，看看战斗结果。"},
		{"kind":"explain","check":"defended","ref":MASTER,"text":"钢兵零件的力量较低，因战斗被破坏。\n兵器大师留在场上，保护了你。"},
	],
	5: [
		{"kind":"battle","text":"对手有 9 张背面侵蚀。点击「进入战斗」。\n正背面侵蚀合计达到 10 张就会女神化。"},
		{"kind":"attack","ref":GUARD,"text":"用「坚定的新人卫士」单独攻击。\n这 1 点伤害会让对手增加 1 张正面侵蚀。"},
		{"kind":"explain","check":"goddess","anchor":"goddess","text":"9 张背面加 1 张正面，对手女神化了！\n这一击仍是 1 点伤害，下一击才会翻倍。"},
		{"kind":"battle","text":"再次点「进入战斗」。\n女神化让对手受到的战斗伤害翻倍，\n受伤时牌从牌库直接进入墓地。"},
		{"kind":"attack","ref":SOLDIER,"text":"用伤害为 1 的「晶钢铁兵」单独攻击。\n观察对手的牌库和墓地。"},
		{"kind":"explain","check":"double","anchor":"grave","text":"这次造成 2 点伤害，侵蚀数量不变。\n对手从牌库将 2 张牌直接送入墓地。"},
	],
	6: [
		{"kind":"confirm","text":"抽牌后、主要阶段前处理正面侵蚀。\n先不选牌，点高亮的双箭头全部送墓。"},
		{"kind":"explain","check":"buried","anchor":"own_grave","reload":true,"text":"2 张正面侵蚀送墓，背面侵蚀没有增加。\n回到刚才的局面，试试另一种选择。"},
		{"kind":"recover","ref":MESSENGER,"text":"这次选中「瑟诺布的信使」。\n你能取回 1 张正面侵蚀，其余的送墓。",
			"confirm":"点高亮的勾号确认取回。作为代价，\n牌库顶的 1 张牌会背面放入侵蚀区。"},
		{"kind":"explain","check":"recovered","ref":MESSENGER,"text":"信使回到手牌，老鹰进入墓地。\n比起全部送墓，你多了 1 张手牌，\n也多了 1 张背面侵蚀。"},
	],
	7: [
		{"kind":"explain","anchor":"deck","text":"对手的牌库只剩 1 张。\n抽牌时无牌可抽，或承受伤害时\n牌库里的牌不够，都会判负。"},
		{"kind":"battle","text":"对手没有能防御的单位。\n点「进入战斗」，准备直接攻击。"},
		{"kind":"attack","ref":MESSENGER,"text":"选择「瑟诺布的信使」攻击。\n它能造成 2 点伤害，超过对手的剩余牌数。"},
		{"kind":"explain","check":"won","anchor":"deck","text":"你获胜了！对手的牌库只剩 1 张，\n无法承受 2 点伤害。如果刚好有 2 张，\n就能承受这次伤害。"},
	],
}

static func find_card(cards: Array, ref: String) -> Dictionary:
	for card in cards:
		if card.get("ref") == ref:
			return card
	return {}

# Check the observed projection after the whole command (including bot
# actions). A local act may pass through several phases before returning.
static func reached(check: String, view: Dictionary, initial: Array) -> bool:
	var us: Dictionary = view.players[0]
	var foe: Dictionary = view.players[1]
	var before: Dictionary = initial[0]
	var other: Dictionary = initial[1]
	match check:
		"paid":
			return view.step == "main" and not find_card(us.units,MESSENGER).is_empty() \
				and find_card(us.units,EAGLE).get("exhausted",false) \
				and us.deck_count == before.deck_count-1 and us.front.size() == before.front.size()+1
		"boosted":
			var target := find_card(us.units,MESSENGER)
			return view.step == "main" and view.chain.is_empty() and find_card(us.units,CASTER).get("exhausted",false) \
				and target.get("power") == 3000 and target.get("damage") == 2
		"attacked":
			return foe.front.size() == other.front.size()+1 and find_card(us.units,SOLDIER).get("exhausted",false)
		"defended":
			return not find_card(foe.grave,PART).is_empty() and not find_card(us.units,MASTER).is_empty()
		"goddess":
			return foe.goddess and foe.back_count == 9 and foe.front.size() == 1 and foe.deck_count == other.deck_count-1
		"double":
			return foe.goddess and foe.back_count == 9 and foe.front.size() == 1 \
				and foe.grave_count == other.grave_count+2 and foe.deck_count == other.deck_count-3
		"buried":
			return us.front.is_empty() and us.grave_count == before.grave_count+2 \
				and us.back_count == before.back_count and us.hand_count == before.hand_count
		"recovered":
			return us.front.is_empty() and not find_card(us.hand,MESSENGER).is_empty() \
				and not find_card(us.grave,EAGLE).is_empty() and us.back_count == before.back_count+1 \
				and us.deck_count == before.deck_count-1
		"won":
			return view.done and view.winner == 0 and view.reason == "DECK_OUT_BATTLE_DAMAGE"
	return false
