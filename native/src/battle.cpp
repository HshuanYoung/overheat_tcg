#include "battle.hpp"
#include <algorithm>
#include <array>
#include <stdexcept>
#include <utility>

namespace overheat::core {
namespace {
using Op = overheat::Op;
constexpr auto chimera = "103000334";
constexpr auto celia = "102050090:SR:adjusted";
struct Print { const char* ref; const char* name; int power, damage; };
// The same green units as the legacy P0 fixture. IDs describe individual copies.
constexpr Print green[] = {
    {"103000080","林中魅影",500,0}, {"103000081","瑟诺布的猎鹰",1500,1},
    {"103000083","普尔氏·食人魔",1500,2}, {"103000137","双尾叶鼠",2000,2},
    {"103000138","苹果鹿",3500,3}, {"103000189","圣洁独角兽",3500,3},
    {"103000274","裁判猫娘",2000,1}, {"103000333","瑟族少女「萨拉拉」",1000,1},
    {"103000420","司雷福角斗士",3000,3}, {"103090074","乐器工匠",1000,1},
    {"103090253","风车的修补匠",2000,1}, {"103090076","瑟诺布的信使",2000,2}
};
bool contains(const Selection& ids, Id id) {
    return std::find(ids.begin(), ids.end(), id) != ids.end();
}
auto locate(Zone& zone, Id id) {
    return std::find_if(zone.begin(), zone.end(), [id](const Card& card){ return card.id == id; });
}
void move_card(Zone& from, Zone& to, Id id) {
    const auto pos = locate(from,id);
    if (pos == from.end()) throw std::invalid_argument("该卡的所在区域已改变");
    to.push_back(std::move(*pos));
    from.erase(pos);
}
void check(bool condition) {
    if (!condition) throw std::logic_error("当前状态不允许该操作");
}
void validate(const Selection& ids, int min, int max, const Zone& options) {
    if (ids.size() < static_cast<size_t>(min) || ids.size() > static_cast<size_t>(max))
        throw std::invalid_argument("所选数量不符合要求");
    for (Id id : ids) {
        if (!find(options,id) || std::count(ids.begin(), ids.end(), id) != 1)
            throw std::invalid_argument("请选择不同的有效卡牌实例");
    }
}
Prompt done() { return {{Op::Done,0,0},"done","本次演练已完成","重新开始",{}}; }
} // namespace

const Card* find(const Zone& zone, Id id) {
    for (const auto& card: zone) if (card.id == id) return &card;
    return nullptr;
}

Battle::Battle(const std::string& key, std::uint32_t initial_seed)
    : scenario(key), seed(initial_seed), rng(seed ? seed : 0x9e3779b9u) {
    auto fill = [&](Id n) {
        for (Id i=0; i<n; ++i) {
            const auto& print = green[i % std::size(green)];
            deck.push_back({i+1,print.ref,print.name,print.power,print.damage,true});
        }
    };
    if (key=="mulligan") {
        fill(48);
        deck.push_back({49,chimera,"白色异兽「奇美拉」",3500,3,true});
        deck.push_back({50,"103090329","山谷老鹰",2500,2,true});
        shuffle();
        for (int i=0; i<4; ++i) move_card(deck,hand,deck.back().id);
        events.emplace_back("起手 4 张，牌库剩余 46 张");
    } else if (key=="ambush" || key=="ambush-counter") {
        fill(46);
        stack.push_back({47,"203000096","白色异兽的急袭",0,0,true});
        hand.push_back({48,chimera,"白色异兽「奇美拉」",3500,3,true});
        grave.push_back({49,chimera,"白色异兽「奇美拉」",3500,3,true});
        grave.push_back({50,"103090329","山谷老鹰",2500,2,true});
        events.emplace_back("发动白色异兽的急袭，先声明目标");
    } else if (key=="celia") {
        fill(35);
        for (Id i=36; i<46; ++i) {
            const auto& p = green[i-36];
            Card card{i,p.ref,p.name,p.power,p.damage,true};
            (i<38 ? erosion : facedown).push_back(card);
        }
        hand.push_back({46,celia,"第二王女「赛利亚」",3500,2});
        for (Id id : {47u,48u}) deck.push_back({id,celia,"第二王女「赛利亚」",3500,2});
        units.push_back({49,"103090329","山谷老鹰",2500,2,true});
        opposing.push_back({50,"104030307","旋风狂斧「艾咪」",2500,1});
        events.emplace_back("侵蚀共 10 张，已进入女神化");
    } else if (key=="apprentice") {
        fill(45);
        units.push_back({46,"105110110","占卜术学徒",1000,1});
        units.push_back({47,"105000116","巨大化的实验体",1500,1});
        deck.push_back({48,"304020009","交易术天秤",0,0,false,true});
        deck.push_back({49,"103090329","山谷老鹰",2500,2,true});
        deck.push_back({50,"304030075","【龙翼冒险者协会】",0,0,false,true});
        events.emplace_back("两名黄色单位在场，已接受学徒入场诱发");
    } else {
        throw std::invalid_argument("未知演练场景");
    }
    verify();
}

void Battle::verify() const {
    std::array<bool,51> seen{};
    for (auto zone : {&hand,&deck,&grave,&units,&opposing,&erosion,&facedown,&stack,&exile}) {
        for (auto& card : *zone) {
            check(card.id && card.id < seen.size() && !seen[card.id]);
            seen[card.id] = true;
        }
    }
    check(std::count(seen.begin(),seen.end(),true)==50 && units.size()<=6);
}

void Battle::shuffle() {
    // xorshift32 and the high half of a 32x32 product match the TS test stream.
    for (std::size_t i=deck.size(); i>1; --i) {
        rng ^= rng << 13;
        rng ^= rng >> 17;
        rng ^= rng << 5;
        const auto j = (static_cast<std::uint64_t>(rng) * i) >> 32;
        std::swap(deck[i-1],deck[static_cast<std::size_t>(j)]);
    }
}

void Battle::swap_opening(const Selection& ids) {
    check(scenario=="mulligan" && step==0);
    validate(ids,0,static_cast<int>(std::min(deck.size(),hand.size())),hand);
    if (ids.empty()) return;
    const Zone initial = hand;
    for (auto& card : initial) if (contains(ids,card.id)) move_card(hand,deck,card.id);
    for (size_t i=0;i<ids.size();++i) move_card(deck,hand,deck.front().id);
    shuffle();
}

Prompt Battle::prompt(const Rules& rules) const {
    if (scenario=="mulligan") {
        if (step) return done();
        return {{Op::Done,0,4},"mulligan","选择要换掉的手牌，也可以全部保留","确认起手",hand};
    }
    const auto effect = scenario=="celia" ? Effect::Celia :
        scenario=="apprentice" ? Effect::Apprentice : Effect::Ambush;
    const auto intent=rules.next(effect,step,static_cast<int>(inspected.size()));
    Zone options;
    switch (intent.op) {
    case Op::PickChimera:
        for (auto& c: grave) if (c.ref==chimera && units.size()<6) options.push_back(c);
        return {intent,"target","在墓地选择 1 张奇美拉","锁定目标",options};
    case Op::DiscardGreen:
        for (auto& c: hand) if (c.green) options.push_back(c);
        return {intent,"discard","弃 1 张绿色手牌，已声明的实例保持不变","弃置手牌",options};
    case Op::PayFour: return {intent,"pay","将牌库顶 4 张卡正面放入侵蚀区","支付 4 点",{}};
    case Op::Counter: return {intent,"counter","已支付费用，等待放行对抗","放行对抗",{}};
    case Op::Revive: return {intent,"revive","重新检查原先声明的实例","结算急袭",{}};
    case Op::ChooseCelia:
        for (auto& c : hand) if (c.ref==celia) options.push_back(c);
        for (auto i=deck.rbegin();i!=deck.rend();++i) if (i->ref==celia) { options.push_back(*i); break; }
        return {intent,"source","选择手牌或从牌顶找到的第一张调整版赛利亚","选择来源",options};
    case Op::PayOne: return {intent,"erosion","选择 1 张正面侵蚀卡翻至背面","支付侵蚀",erosion};
    case Op::EnterCelia: return {intent,"enter","将已选赛利亚放入空单位区","进入战场",{}};
    case Op::BuffTargets:
        options=units;
        options.insert(options.end(),opposing.begin(),opposing.end());
        return {intent,"buff","最多选 2 个单位，本回合力量 +1000，伤害 +1","确认强化",options};
    case Op::RevealTop: return {intent,"inspect","仅自己检视牌库顶 3 张卡","检视牌顶",{}};
    case Op::PickItem:
    case Op::OrderTop:
        for (auto id : inspected) {
            const auto* c = find(deck,id);
            if (c && (intent.op==Op::OrderTop || c->item)) options.push_back(*c);
        }
        if (intent.op==Op::PickItem) return {intent,"item","可公开 1 张道具加入手牌，或跳过","确认选择",options};
        return {intent,"order","依次选择剩余卡牌，第一张将位于牌顶","放回牌顶",options};
    case Op::Done: return done();
    }
    throw std::logic_error("未知规则步骤");
}

void Battle::apply(const Rules& rules, const Selection& ids) {
    const auto p=prompt(rules);
    check(p.step!="done");
    validate(ids,p.intent.min,p.intent.max,p.options);
    const Id id=ids.empty()?0:ids.front();
    if (scenario=="mulligan") {
        swap_opening(ids);
        events.push_back(ids.empty() ? "保留全部起手牌" : "已换 "+std::to_string(ids.size())+" 张，补齐后洗牌");
    } else switch (p.intent.op) {
    case Op::PickChimera:
        check(!declared && paid==0);
        declared=id;
        events.push_back("已锁定墓地奇美拉 #"+std::to_string(id));
        break;
    case Op::DiscardGreen:
        check(declared && !paid);
        move_card(hand,grave,id);
        events.push_back("已弃绿色手牌 #"+std::to_string(id));
        break;
    case Op::PayFour:
        check(declared && !paid && deck.size()>=4 && hand.empty());
        for(int i=0;i<4;++i) move_card(deck,erosion,deck.back().id);
        paid=4;
        events.emplace_back("已支付 4 点费用");
        break;
    case Op::Counter:
        check(paid==4);
        if (scenario=="ambush-counter") {
            move_card(grave,exile,48); move_card(grave,exile,50);
            events.emplace_back("狮鹫之息已放逐弃牌与山谷老鹰");
        } else events.emplace_back("对手放行");
        break;
    case Op::Revive:
        check(paid==4 && !stack.empty());
        if (find(grave,declared) && units.size()<6) {
            move_card(grave,units,declared);
            events.push_back("原目标 #"+std::to_string(declared)+" 已入场");
        } else events.emplace_back("原目标失效，未改选同名卡");
        move_card(stack,grave,stack.back().id);
        break;
    case Op::ChooseCelia:
        check(erosion.size()+facedown.size()>=10 && !declared && units.size()<6);
        declared=id;
        events.emplace_back(find(hand,id) ? "已选手牌中的赛利亚" : "已选牌库中的赛利亚");
        break;
    case Op::PayOne:
        check(declared && !paid);
        move_card(erosion,facedown,id); paid=1;
        events.emplace_back("已将正面侵蚀翻至背面");
        break;
    case Op::EnterCelia:
        check(paid==1 && units.size()<6);
        move_card(find(hand,declared)?hand:deck,units,declared);
        events.emplace_back("赛利亚已进入战场");
        break;
    case Op::BuffTargets:
        check(find(units,declared));
        for (auto zone : {&units,&opposing}) for (auto& c:*zone)
            if (contains(ids,c.id)) { c.power+=1000; ++c.damage; }
        events.push_back("本回合强化 "+std::to_string(ids.size())+" 个单位");
        break;
    case Op::RevealTop:
        check(!deck.empty() && inspected.empty());
        for (auto i=deck.rbegin();i!=deck.rend() && inspected.size()<3;++i) inspected.push_back(i->id);
        events.emplace_back("已私下检视牌顶");
        break;
    case Op::PickItem:
        check(!inspected.empty());
        if (id) {
            move_card(deck,hand,id);
            inspected.erase(std::find(inspected.begin(),inspected.end(),id));
            events.push_back("公开并加入手牌 · "+hand.back().name);
        } else events.emplace_back("未取道具卡");
        break;
    case Op::OrderTop: {
        check(ids.size()==inspected.size());
        Zone reorder;
        for (auto i=ids.rbegin();i!=ids.rend();++i) move_card(deck,reorder,*i);
        deck.insert(deck.end(),reorder.begin(),reorder.end());
        inspected.clear();
        events.emplace_back("已按所选顺序放回牌顶");
        break;
    }
    case Op::Done: throw std::logic_error("演练已完成");
    }
    history.push_back(ids);
    ++step; ++revision;
    verify();
    (void)prompt(rules);
}
} // namespace overheat::core
